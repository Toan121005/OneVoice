"""Speech-to-Text service powered by faster-whisper with CUDA/CPU fallback,
word-level timestamps, and biblical script text alignment."""

from __future__ import annotations

import difflib
import logging
import re
import tempfile
import threading
import unicodedata
from pathlib import Path
from typing import Any

import torch
from faster_whisper import WhisperModel

logger = logging.getLogger(__name__)

ALLOWED_MODELS = {"tiny", "base", "small", "medium"}
ALLOWED_LANGUAGES = {"auto", "vi", "en"}
ALLOWED_SPLIT_MODES = {"sentence", "words", "phrase"}
ALLOWED_AUDIO_EXTENSIONS = {".wav", ".mp3", ".m4a", ".flac", ".ogg", ".webm", ".aac", ".mp4"}
SENTENCE_ENDINGS = (".", "!", "?", "…")
PHRASE_ENDINGS = (".", "!", "?", "…", ",", ";", ":")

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


def build_srt_from_segments(segments: list[dict[str, Any]]) -> str:
    """Build standard .srt subtitle text from indexed segments."""
    blocks = []
    for idx, seg in enumerate(segments, start=1):
        start_ts = _format_srt_timestamp(float(seg["start"]))
        end_ts = _format_srt_timestamp(float(seg["end"]))
        blocks.append(f"{seg.get('index', idx)}\n{start_ts} --> {end_ts}\n{seg['text']}")
    return "\n\n".join(blocks) + ("\n" if blocks else "")


def _normalize_token(text: str) -> str:
    """Normalize a Vietnamese/English word token for fuzzy alignment comparison."""
    lowered = text.lower().replace("đ", "d")
    decomposed = unicodedata.normalize("NFD", lowered)
    stripped = "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")
    return re.sub(r"[^a-z0-9]+", "", stripped)


def _extract_raw_words(raw_segments: list[Any]) -> list[dict[str, Any]]:
    """Flatten faster-whisper raw segments into a clean list of word timestamp dicts."""
    result: list[dict[str, Any]] = []
    for seg in raw_segments:
        words = list(getattr(seg, "words", None) or [])
        if words:
            for w in words:
                token = (getattr(w, "word", "") or "").strip()
                if not token:
                    continue
                start = round(max(0.0, float(w.start)), 3)
                end = round(max(start + 0.02, float(w.end)), 3)
                result.append({"word": token, "start": start, "end": end})
        else:
            text = (getattr(seg, "text", "") or "").strip()
            if not text:
                continue
            tokens = text.split()
            seg_start = max(0.0, float(seg.start))
            seg_end = max(seg_start + 0.05, float(seg.end))
            step = (seg_end - seg_start) / max(len(tokens), 1)
            for i, tok in enumerate(tokens):
                result.append(
                    {
                        "word": tok,
                        "start": round(seg_start + i * step, 3),
                        "end": round(seg_start + (i + 1) * step, 3),
                    }
                )
    return result


def align_script_to_words(
    script_text: str,
    whisper_words: list[dict[str, Any]],
    total_duration: float,
) -> list[dict[str, Any]]:
    """Align authoritative script words (e.g. Vietnamese Biblical proper nouns like
    'Giê-ru-sa-lem', 'Đa-vít', 'Môi-se') onto Whisper word timestamps so spelling stays
    100% faithful to the user's script while preserving natural voiceover cadence & pauses.
    """
    script_tokens = [tok for tok in re.split(r"\s+", script_text.strip()) if tok]
    if not script_tokens:
        return []

    safe_duration = max(
        float(total_duration or 0.0),
        float(whisper_words[-1]["end"]) if whisper_words else 0.0,
        0.2,
    )

    if not whisper_words:
        step = safe_duration / len(script_tokens)
        return [
            {
                "word": tok,
                "start": round(i * step, 3),
                "end": round((i + 1) * step, 3),
            }
            for i, tok in enumerate(script_tokens)
        ]

    # Expand hyphenated tokens (e.g., "Giê-ru-sa-lem" -> ["gie", "ru", "sa", "lem"])
    # into syllable units so SequenceMatcher matches spoken syllables accurately.
    syllable_keys: list[str] = []
    syllable_owner: list[int] = []
    for tok_idx, tok in enumerate(script_tokens):
        parts = [p for p in re.split(r"[-–—/]+", tok) if _normalize_token(p)]
        if not parts:
            norm = _normalize_token(tok)
            syllable_keys.append(norm or tok.lower())
            syllable_owner.append(tok_idx)
        else:
            for part in parts:
                syllable_keys.append(_normalize_token(part))
                syllable_owner.append(tok_idx)

    whisper_keys = [_normalize_token(w["word"]) or w["word"].lower() for w in whisper_words]

    matcher = difflib.SequenceMatcher(a=syllable_keys, b=whisper_keys, autojunk=False)
    syllable_times: list[tuple[float, float] | None] = [None] * len(syllable_keys)

    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            for offset in range(i2 - i1):
                w = whisper_words[j1 + offset]
                syllable_times[i1 + offset] = (float(w["start"]), float(w["end"]))
        elif tag == "replace":
            span_start = float(whisper_words[j1]["start"])
            span_end = float(whisper_words[j2 - 1]["end"])
            count = max(i2 - i1, 1)
            step = max(span_end - span_start, 0.04) / count
            for offset in range(i2 - i1):
                s = span_start + offset * step
                e = span_start + (offset + 1) * step
                syllable_times[i1 + offset] = (s, e)
        elif tag == "delete":
            # Script has extra words not detected by Whisper; interpolate between neighbors
            prev_end = float(whisper_words[j1 - 1]["end"]) if j1 > 0 else 0.0
            next_start = (
                float(whisper_words[j1]["start"])
                if j1 < len(whisper_words)
                else safe_duration
            )
            if next_start <= prev_end:
                next_start = min(safe_duration, prev_end + 0.15 * (i2 - i1))
            count = max(i2 - i1, 1)
            step = max(next_start - prev_end, 0.04) / count
            for offset in range(i2 - i1):
                s = prev_end + offset * step
                e = prev_end + (offset + 1) * step
                syllable_times[i1 + offset] = (s, e)

    # Collapse syllable timings back to each original script word token
    aligned: list[dict[str, Any]] = []
    last_end = 0.0
    for tok_idx, tok in enumerate(script_tokens):
        owned_times = [
            syllable_times[s_idx]
            for s_idx, owner in enumerate(syllable_owner)
            if owner == tok_idx and syllable_times[s_idx] is not None
        ]
        if owned_times:
            start = min(t[0] for t in owned_times)
            end = max(t[1] for t in owned_times)
        else:
            start = last_end
            end = min(safe_duration, start + 0.2)

        start = max(0.0, start)
        if end <= start:
            end = start + 0.05
        last_end = end
        aligned.append(
            {
                "word": tok,
                "start": round(start, 3),
                "end": round(end, 3),
            }
        )

    return aligned


def build_segments_from_words(
    words: list[dict[str, Any]],
    split_mode: str = "phrase",
    max_words: int = 7,
) -> list[dict[str, Any]]:
    """Group word-timestamp entries into subtitle cues by phrase, sentence, or word count."""
    if not words:
        return []

    segments: list[dict[str, Any]] = []
    chunk: list[dict[str, Any]] = []

    def flush_chunk() -> None:
        nonlocal chunk
        if not chunk:
            return
        text = " ".join(w["word"].strip() for w in chunk if w["word"].strip()).strip()
        if text:
            segments.append(
                {
                    "index": len(segments) + 1,
                    "start": round(float(chunk[0]["start"]), 2),
                    "end": round(float(chunk[-1]["end"]), 2),
                    "text": text,
                    "words": list(chunk),
                }
            )
        chunk = []

    for idx, word in enumerate(words):
        token = (word.get("word") or "").strip()
        if not token:
            continue

        # Detect a natural long breathing pause (> 0.65s) between spoken words in phrase mode
        if split_mode == "phrase" and chunk:
            gap = float(word["start"]) - float(chunk[-1]["end"])
            if gap >= 0.65 and len(chunk) >= 2:
                flush_chunk()

        chunk.append(word)

        if split_mode == "words":
            if len(chunk) >= max_words or token.endswith(SENTENCE_ENDINGS):
                flush_chunk()
        elif split_mode == "sentence":
            if token.endswith(SENTENCE_ENDINGS):
                flush_chunk()
        else:
            # 'phrase' mode: natural breathing phrases for biblical storytelling
            is_sentence_end = token.endswith(SENTENCE_ENDINGS)
            is_phrase_pause = token.endswith(PHRASE_ENDINGS) and len(chunk) >= 3
            reached_limit = len(chunk) >= max_words
            # Avoid leaving a single orphan word at the end of a sentence
            remaining = len(words) - 1 - idx
            if is_sentence_end or is_phrase_pause or (reached_limit and remaining != 1):
                flush_chunk()

    flush_chunk()
    return segments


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
    script_text: str | None = None,
) -> dict[str, Any]:
    """Transcribe uploaded audio bytes into word-level & cue-level subtitle segments and SRT.

    When `script_text` is provided, Whisper's natural speech timestamps are aligned onto
    the authoritative script words so proper nouns and punctuation remain exact.
    """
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

    duration = round(float(getattr(info, "duration", 0.0)), 2)
    raw_words = _extract_raw_words(raw_segments)

    if script_text and script_text.strip():
        final_words = align_script_to_words(script_text, raw_words, total_duration=duration)
    else:
        final_words = raw_words

    segments = build_segments_from_words(
        final_words,
        split_mode=split_mode,
        max_words=clamped_max_words,
    )
    srt_content = build_srt_from_segments(segments)
    full_text = "\n".join(seg["text"] for seg in segments)

    return {
        "language": getattr(info, "language", language),
        "language_probability": round(float(getattr(info, "language_probability", 0.0)), 4),
        "duration": duration,
        "model": model_size,
        "device": active_device,
        "split_mode": split_mode,
        "words": final_words,
        "segments": segments,
        "srt": srt_content,
        "text": full_text,
    }
