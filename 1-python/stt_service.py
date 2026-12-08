"""Speech-to-Text service powered by faster-whisper with CUDA/CPU fallback."""

from __future__ import annotations

import logging
import tempfile
import threading
from pathlib import Path
from typing import Any

import torch
from faster_whisper import WhisperModel

logger = logging.getLogger(__name__)

ALLOWED_MODELS = {"tiny", "base", "small", "medium"}
ALLOWED_LANGUAGES = {"auto", "vi", "en"}
ALLOWED_SPLIT_MODES = {"sentence", "words"}
ALLOWED_AUDIO_EXTENSIONS = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".webm", ".aac", ".mp4"}
SENTENCE_ENDINGS = (".", "!", "?", "…")

_MODEL_LOCK = threading.Lock()
_MODEL_CACHE: dict[tuple[str, str, str], WhisperModel] = {}


def _get_whisper_model(model_size: str, force_cpu: bool = False) -> tuple[WhisperModel, str]:
    """Return a cached WhisperModel and the active device ('cuda' or 'cpu')."""
    use_cuda = (not force_cpu) and torch.cuda.is_available()
    device = "cuda" if use_cuda else "cpu"
    compute_type = "float16" if use_cuda else "int8"

    with _MODEL_LOCK:
        cache_key = (model_size, device, compute_type)
        if cache_key in _MODEL_CACHE:
            return _MODEL_CACHE[cache_key], device

        try:
            model = WhisperModel(model_size, device=device, compute_type=compute_type)
            _MODEL_CACHE[cache_key] = model
            return model, device
        except Exception as exc:
            if not use_cuda:
                raise
            logger.warning("CUDA WhisperModel init failed (%s); falling back to CPU.", exc)
            cpu_key = (model_size, "cpu", "int8")
            if cpu_key not in _MODEL_CACHE:
                _MODEL_CACHE[cpu_key] = WhisperModel(model_size, device="cpu", compute_type="int8")
            return _MODEL_CACHE[cpu_key], "cpu"


def _format_srt_timestamp(seconds: float) -> str:
    """Format seconds as SRT timestamp HH:MM:SS,mmm."""
    total_ms = max(0, int(round(seconds * 1000)))
    hours, rem = divmod(total_ms, 3_600_000)
    minutes, rem = divmod(rem, 60_000)
    secs, ms = divmod(rem, 1000)
    return f"{hours:02d}:{minutes:02d}:{secs:02d},{ms:03d}"


def _build_srt(segments: list[dict[str, Any]]) -> str:
    """Build standard .srt subtitle text from indexed segments."""
    blocks = []
    for seg in segments:
        start_ts = _format_srt_timestamp(seg["start"])
        end_ts = _format_srt_timestamp(seg["end"])
        blocks.append(f"{seg['index']}\n{start_ts} --> {end_ts}\n{seg['text']}")
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def _join_words(words: list[Any]) -> str:
    """Join faster-whisper word tokens cleanly."""
    return " ".join(w.word.strip() for w in words if getattr(w, "word", "").strip()).strip()


def _split_segments(
    raw_segments: list[Any],
    split_mode: str,
    max_words: int,
) -> list[dict[str, Any]]:
    """Convert raw Whisper segments into subtitle segments by sentence or word limit."""
    items: list[tuple[float, float, str]] = []

    for seg in raw_segments:
        words = list(getattr(seg, "words", None) or [])
        if not words:
            text = (getattr(seg, "text", "") or "").strip()
            if text:
                items.append((float(seg.start), float(seg.end), text))
            continue

        if split_mode == "words":
            chunk: list[Any] = []
            for word in words:
                token = (word.word or "").strip()
                if not token:
                    continue
                chunk.append(word)
                if len(chunk) >= max_words or token.endswith(SENTENCE_ENDINGS):
                    text = _join_words(chunk)
                    if text:
                        items.append((float(chunk[0].start), float(chunk[-1].end), text))
                    chunk = []
            if chunk:
                text = _join_words(chunk)
                if text:
                    items.append((float(chunk[0].start), float(chunk[-1].end), text))
        else:
            # Sentence mode: split at sentence-ending punctuation when word timestamps exist
            chunk = []
            for word in words:
                token = (word.word or "").strip()
                if not token:
                    continue
                chunk.append(word)
                if token.endswith(SENTENCE_ENDINGS):
                    text = _join_words(chunk)
                    if text:
                        items.append((float(chunk[0].start), float(chunk[-1].end), text))
                    chunk = []
            if chunk:
                text = _join_words(chunk)
                if text:
                    items.append((float(chunk[0].start), float(chunk[-1].end), text))

    return [
        {
            "index": idx,
            "start": round(start, 2),
            "end": round(end, 2),
            "text": text,
        }
        for idx, (start, end, text) in enumerate(items, start=1)
    ]


def _run_transcribe(
    audio_path: Path,
    model_size: str,
    language: str | None,
    force_cpu: bool = False,
) -> tuple[list[Any], Any, str]:
    """Run faster-whisper transcription and materialize segments."""
    model, active_device = _get_whisper_model(model_size, force_cpu=force_cpu)
    segments_iter, info = model.transcribe(
        str(audio_path),
        language=language,
        beam_size=5,
        vad_filter=True,
        word_timestamps=True,
    )
    return list(segments_iter), info, active_device


def transcribe_audio_bytes(
    audio_bytes: bytes,
    filename: str,
    language: str = "auto",
    model_size: str = "small",
    split_mode: str = "sentence",
    max_words: int = 8,
) -> dict[str, Any]:
    """Transcribe uploaded audio bytes into timestamped segments and SRT content."""
    if not audio_bytes:
        raise ValueError("Audio file is empty.")

    suffix = Path(filename or "audio.wav").suffix.lower() or ".wav"
    if suffix not in ALLOWED_AUDIO_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_AUDIO_EXTENSIONS))
        raise ValueError(f"Unsupported audio format '{suffix}'. Allowed: {allowed}")

    if model_size not in ALLOWED_MODELS:
        raise ValueError(f"Unsupported model '{model_size}'. Choose from: {sorted(ALLOWED_MODELS)}")

    if language not in ALLOWED_LANGUAGES:
        raise ValueError(f"Unsupported language '{language}'. Choose from: {sorted(ALLOWED_LANGUAGES)}")

    if split_mode not in ALLOWED_SPLIT_MODES:
        raise ValueError(f"Unsupported split_mode '{split_mode}'. Choose from: {sorted(ALLOWED_SPLIT_MODES)}")

    clamped_max_words = max(3, min(30, int(max_words)))
    whisper_lang = None if language == "auto" else language

    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp_file:
            tmp_file.write(audio_bytes)
            tmp_path = Path(tmp_file.name)

        try:
            raw_segments, info, active_device = _run_transcribe(
                tmp_path,
                model_size=model_size,
                language=whisper_lang,
                force_cpu=False,
            )
        except Exception as exc:
            if not torch.cuda.is_available():
                raise
            logger.warning("CUDA transcription failed (%s); retrying on CPU.", exc)
            raw_segments, info, active_device = _run_transcribe(
                tmp_path,
                model_size=model_size,
                language=whisper_lang,
                force_cpu=True,
            )
    finally:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)

    segments = _split_segments(raw_segments, split_mode=split_mode, max_words=clamped_max_words)
    srt_content = _build_srt(segments)
    full_text = "\n".join(seg["text"] for seg in segments)

    return {
        "language": getattr(info, "language", language),
        "language_probability": round(float(getattr(info, "language_probability", 0.0)), 4),
        "duration": round(float(getattr(info, "duration", 0.0)), 2),
        "model": model_size,
        "device": active_device,
        "split_mode": split_mode,
        "segments": segments,
        "srt": srt_content,
        "text": full_text,
    }
