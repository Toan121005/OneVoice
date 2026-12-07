"""Local Text-to-Speech script and shared synthesis helpers using Kokoro-82M."""

import argparse
import io
import threading
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro import KPipeline

SAMPLE_RATE = 24000

_PIPELINE_CACHE: dict[str, KPipeline] = {}
_PIPELINE_LOCK = threading.Lock()


def get_pipeline(lang_code: str = "a") -> KPipeline:
    """Return a cached KPipeline instance for the given language code."""
    with _PIPELINE_LOCK:
        if lang_code not in _PIPELINE_CACHE:
            _PIPELINE_CACHE[lang_code] = KPipeline(lang_code=lang_code)
        return _PIPELINE_CACHE[lang_code]


def to_numpy(audio) -> np.ndarray:
    """Convert a torch.Tensor or array-like audio chunk to a 1D float32 numpy array."""
    if hasattr(audio, "detach"):
        audio = audio.detach().cpu().numpy()
    return np.asarray(audio, dtype=np.float32).reshape(-1)


def synthesize_audio(
    text: str,
    lang_code: str = "a",
    voice: str = "af_heart",
    speed: float = 1.0,
) -> np.ndarray:
    """Generate speech waveform as a 1D float32 numpy array."""
    pipeline = get_pipeline(lang_code=lang_code)
    generator = pipeline(text, voice=voice, speed=speed)

    chunks = []
    for idx, (graphemes, _phonemes, audio) in enumerate(generator):
        print(f"[Chunk {idx}] {graphemes}")
        chunks.append(to_numpy(audio))

    if not chunks:
        raise RuntimeError("No audio was generated from the input text.")

    return np.concatenate(chunks)


def synthesize_wav_bytes(
    text: str,
    lang_code: str = "a",
    voice: str = "af_heart",
    speed: float = 1.0,
) -> bytes:
    """Generate speech from text and return WAV-encoded bytes."""
    full_audio = synthesize_audio(
        text=text,
        lang_code=lang_code,
        voice=voice,
        speed=speed,
    )
    buffer = io.BytesIO()
    sf.write(buffer, full_audio, SAMPLE_RATE, format="WAV")
    return buffer.getvalue()


def synthesize(
    text: str,
    output_path: Path,
    lang_code: str = "a",
    voice: str = "af_heart",
    speed: float = 1.0,
) -> Path:
    """Generate speech from text and save it as a single WAV file."""
    full_audio = synthesize_audio(
        text=text,
        lang_code=lang_code,
        voice=voice,
        speed=speed,
    )
    output_path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(output_path), full_audio, SAMPLE_RATE)
    return output_path


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Convert text to WAV audio locally using Kokoro-82M."
    )
    parser.add_argument(
        "-t",
        "--text",
        type=str,
        default="Hello! This is a local text-to-speech test using Kokoro 82M.",
        help="Input text to synthesize.",
    )
    parser.add_argument(
        "-f",
        "--file",
        type=Path,
        default=None,
        help="Optional path to a UTF-8 text file to synthesize (overrides --text).",
    )
    parser.add_argument(
        "-o",
        "--output",
        type=Path,
        default=Path("output/sample.wav"),
        help="Output WAV file path (default: output/sample.wav).",
    )
    parser.add_argument(
        "-l",
        "--lang",
        type=str,
        default="a",
        help="Language code: a=American English, b=British English, j=Japanese, z=Mandarin, etc.",
    )
    parser.add_argument(
        "-v",
        "--voice",
        type=str,
        default="af_heart",
        help="Voice preset (e.g. af_heart, af_bella, am_adam, bf_emma).",
    )
    parser.add_argument(
        "-s",
        "--speed",
        type=float,
        default=1.0,
        help="Speech speed multiplier (default: 1.0).",
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()
    text = args.file.read_text(encoding="utf-8") if args.file else args.text
    out = synthesize(
        text=text,
        output_path=args.output,
        lang_code=args.lang,
        voice=args.voice,
        speed=args.speed,
    )
    print(f"Saved audio to: {out.resolve()}")


if __name__ == "__main__":
    main()
