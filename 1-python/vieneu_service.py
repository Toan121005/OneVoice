"""VieNeu-TTS service wrapper with CUDA support and persistent voice cloning."""

from __future__ import annotations

import io
import json
import re
import threading
import uuid
from pathlib import Path
from typing import Any, Optional

import numpy as np
import soundfile as sf
import torch
from vieneu import Vieneu

CLONED_VOICES_DIR = Path(__file__).parent / "cloned_voices"
CLONED_REGISTRY_PATH = CLONED_VOICES_DIR / "registry.json"
ALLOWED_AUDIO_EXTENSIONS = {".wav", ".mp3", ".flac", ".ogg", ".m4a"}

_VIENEU_LOCK = threading.Lock()
_VIENEU_INSTANCE: Optional[Any] = None


def _load_cloned_registry() -> dict[str, dict[str, str]]:
    if not CLONED_REGISTRY_PATH.exists():
        return {}
    try:
        data = json.loads(CLONED_REGISTRY_PATH.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_cloned_registry(registry: dict[str, dict[str, str]]) -> None:
    CLONED_VOICES_DIR.mkdir(parents=True, exist_ok=True)
    CLONED_REGISTRY_PATH.write_text(
        json.dumps(registry, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )


def get_vieneu() -> Any:
    """Return a cached Vieneu v3turbo instance configured for CUDA when available."""
    global _VIENEU_INSTANCE
    with _VIENEU_LOCK:
        if _VIENEU_INSTANCE is None:
            use_cuda = torch.cuda.is_available()
            device = "cuda" if use_cuda else "cpu"
            backend = "pytorch" if use_cuda else "onnx"
            tts = Vieneu(mode="v3turbo", device=device, backend=backend)

            # Ensure any previously cloned voices in our local registry are loaded
            registry = _load_cloned_registry()
            for voice_name, meta in registry.items():
                if voice_name not in getattr(tts, "_preset_voices", {}):
                    audio_path = Path(meta.get("audio_path", ""))
                    if audio_path.exists():
                        tts.add_voice(
                            name=voice_name,
                            ref_audio=str(audio_path),
                            denoise=True,
                            description=meta.get("ref_text", ""),
                            save=True,
                        )
            _VIENEU_INSTANCE = tts
        return _VIENEU_INSTANCE


def list_vietnamese_voices() -> list[dict[str, Any]]:
    """Return available VieNeu-TTS preset and cloned voices."""
    tts = get_vieneu()
    registry = _load_cloned_registry()
    voices: list[dict[str, Any]] = []

    for label, voice_id in tts.list_preset_voices():
        is_cloned = voice_id in registry
        entry: dict[str, Any] = {
            "id": voice_id,
            "label": label,
            "lang_code": "vi",
            "engine": "vieneu",
            "is_cloned": is_cloned,
        }
        if is_cloned and registry[voice_id].get("ref_text"):
            entry["ref_text"] = registry[voice_id]["ref_text"]
        voices.append(entry)

    return voices


def _convert_audio_to_wav(audio_bytes: bytes, suffix: str, target_wav_path: Path) -> None:
    """Save uploaded audio bytes as a clean mono float32 WAV file."""
    CLONED_VOICES_DIR.mkdir(parents=True, exist_ok=True)
    tmp_path = target_wav_path.with_suffix(suffix)
    tmp_path.write_bytes(audio_bytes)

    try:
        if suffix == ".wav":
            wav, sr = sf.read(str(tmp_path), dtype="float32", always_2d=False)
            if getattr(wav, "ndim", 1) > 1:
                wav = wav.mean(axis=1)
            sf.write(str(target_wav_path), np.asarray(wav, dtype=np.float32), sr)
        else:
            import librosa

            wav, sr = librosa.load(str(tmp_path), sr=None, mono=True)
            sf.write(str(target_wav_path), np.asarray(wav, dtype=np.float32), sr)
    finally:
        if tmp_path != target_wav_path and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def clone_voice(
    name: str,
    audio_bytes: bytes,
    filename: str,
    ref_text: str,
) -> dict[str, Any]:
    """Enroll and persist a new cloned voice from a reference audio clip and transcript."""
    clean_name = name.strip()
    clean_ref_text = ref_text.strip()
    if not clean_name:
        raise ValueError("Voice name must not be empty.")
    if not clean_ref_text:
        raise ValueError("Reference transcript (ref_text) must not be empty.")
    if not audio_bytes:
        raise ValueError("Uploaded audio file is empty.")

    suffix = Path(filename or "sample.wav").suffix.lower()
    if suffix not in ALLOWED_AUDIO_EXTENSIONS:
        raise ValueError(
            f"Unsupported audio format '{suffix}'. Allowed: {', '.join(sorted(ALLOWED_AUDIO_EXTENSIONS))}"
        )

    safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", clean_name).strip("_") or "voice"
    wav_path = CLONED_VOICES_DIR / f"{safe_slug}_{uuid.uuid4().hex[:8]}.wav"
    _convert_audio_to_wav(audio_bytes, suffix, wav_path)

    tts = get_vieneu()
    with _VIENEU_LOCK:
        tts.add_voice(
            name=clean_name,
            ref_audio=str(wav_path),
            denoise=True,
            description=clean_ref_text,
            save=True,
        )
        registry = _load_cloned_registry()
        registry[clean_name] = {
            "name": clean_name,
            "ref_text": clean_ref_text,
            "audio_path": str(wav_path),
        }
        _save_cloned_registry(registry)

    return {
        "id": clean_name,
        "label": f"{clean_name} — {clean_ref_text}",
        "lang_code": "vi",
        "engine": "vieneu",
        "is_cloned": True,
        "ref_text": clean_ref_text,
    }


def synthesize_vieneu_wav_bytes(text: str, voice: Optional[str] = None) -> bytes:
    """Synthesize Vietnamese speech with VieNeu-TTS and return WAV-encoded bytes."""
    tts = get_vieneu()
    with _VIENEU_LOCK:
        selected_voice = voice
        if not selected_voice:
            presets = tts.list_preset_voices()
            if not presets:
                raise RuntimeError("No VieNeu-TTS voices are available.")
            selected_voice = presets[0][1]

        wav = tts.infer(text=text, voice=selected_voice)

    audio = np.asarray(wav, dtype=np.float32).reshape(-1)
    if audio.size == 0:
        raise RuntimeError("VieNeu-TTS generated empty audio.")

    buffer = io.BytesIO()
    sf.write(buffer, audio, tts.sample_rate, format="WAV")
    return buffer.getvalue()
