"""FastAPI server exposing Kokoro-82M (English) and VieNeu-TTS (Vietnamese) endpoints."""

import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from pydantic import BaseModel, Field

from tts import SAMPLE_RATE as KOKORO_SAMPLE_RATE, synthesize_wav_bytes
from vieneu_service import clone_voice, list_vietnamese_voices, synthesize_vieneu_wav_bytes
from stt_service import transcribe_audio_bytes

app = FastAPI(
    title="OneVoice TTS API",
    description="Local Text-to-Speech API powered by Kokoro-82M (English) and VieNeu-TTS (Vietnamese).",
    version="2.0.0",
)
def dev() -> None:
    """Run FastAPI development server with uvicorn."""
    import uvicorn
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)




app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

SUPPORTED_LANGUAGES = [
    {"code": "a", "label": "English (US — Kokoro-82M)", "engine": "kokoro"},
    {"code": "b", "label": "English (UK — Kokoro-82M)", "engine": "kokoro"},
    {"code": "vi", "label": "Tiếng Việt (VieNeu-TTS)", "engine": "vieneu"},
]

KOKORO_VOICES = [
    {"id": "af_heart", "label": "Heart (US Female)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "af_bella", "label": "Bella (US Female)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "af_nicole", "label": "Nicole (US Female)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "af_sarah", "label": "Sarah (US Female)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "af_sky", "label": "Sky (US Female)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "am_adam", "label": "Adam (US Male)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "am_michael", "label": "Michael (US Male)", "lang_code": "a", "engine": "kokoro", "is_cloned": False},
    {"id": "bf_emma", "label": "Emma (UK Female)", "lang_code": "b", "engine": "kokoro", "is_cloned": False},
    {"id": "bf_isabella", "label": "Isabella (UK Female)", "lang_code": "b", "engine": "kokoro", "is_cloned": False},
    {"id": "bm_george", "label": "George (UK Male)", "lang_code": "b", "engine": "kokoro", "is_cloned": False},
    {"id": "bm_lewis", "label": "Lewis (UK Male)", "lang_code": "b", "engine": "kokoro", "is_cloned": False},
]


class TTSRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=5000, description="Input text to synthesize.")
    lang_code: str = Field(default="a", min_length=1, max_length=4, description="Language code ('a', 'b', or 'vi').")
    voice: str = Field(default="af_heart", min_length=1, max_length=128, description="Voice preset or cloned voice ID.")
    speed: float = Field(default=1.0, ge=0.5, le=2.0, description="Speech speed multiplier (Kokoro only).")


@app.get("/health")
def health_check() -> dict:
    """Return service health and CUDA GPU status."""
    cuda_available = torch.cuda.is_available()
    return {
        "status": "ok",
        "cuda_available": cuda_available,
        "device": torch.cuda.get_device_name(0) if cuda_available else "cpu",
    }


@app.get("/api/voices")
async def list_voices() -> dict:
    """Return supported languages and voices for both Kokoro-82M and VieNeu-TTS."""
    vi_voices = await run_in_threadpool(list_vietnamese_voices)
    return {
        "sample_rate": KOKORO_SAMPLE_RATE,
        "languages": SUPPORTED_LANGUAGES,
        "voices": [*KOKORO_VOICES, *vi_voices],
    }


@app.post("/api/voices/clone")
async def create_cloned_voice(
    name: str = Form(..., description="Display name for the cloned voice."),
    ref_text: str = Form(..., description="Transcript matching the reference audio."),
    audio_file: UploadFile = File(..., description="Reference audio file (.wav or .mp3)."),
) -> dict:
    """Create and persist a new VieNeu-TTS cloned voice."""
    audio_bytes = await audio_file.read()
    try:
        voice = await run_in_threadpool(
            clone_voice,
            name=name,
            audio_bytes=audio_bytes,
            filename=audio_file.filename or "sample.wav",
            ref_text=ref_text,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Voice cloning failed: {exc}") from exc

    return {"voice": voice}


@app.post("/api/tts")
async def generate_speech(payload: TTSRequest) -> Response:
    """Synthesize speech from text using Kokoro-82M (English) or VieNeu-TTS (Vietnamese)."""
    cleaned_text = payload.text.strip()
    if not cleaned_text:
        raise HTTPException(status_code=400, detail="Text must not be empty.")

    try:
        if payload.lang_code == "vi":
            wav_bytes = await run_in_threadpool(
                synthesize_vieneu_wav_bytes,
                text=cleaned_text,
                voice=payload.voice,
            )
        else:
            wav_bytes = await run_in_threadpool(
                synthesize_wav_bytes,
                text=cleaned_text,
                lang_code=payload.lang_code,
                voice=payload.voice,
                speed=payload.speed,
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"TTS generation failed: {exc}") from exc

    return Response(
        content=wav_bytes,
        media_type="audio/wav",
        headers={
            "Content-Disposition": 'inline; filename="speech.wav"',
        },
    )


@app.post("/api/stt/transcribe")
async def transcribe_speech(
    audio_file: UploadFile = File(..., description="Audio file (.wav, .mp3, .m4a, etc.)."),
    language: str = Form(default="auto", description="Language: 'auto', 'vi', or 'en'."),
    model_size: str = Form(default="small", description="Whisper model: 'tiny', 'base', 'small', or 'medium'."),
    split_mode: str = Form(default="sentence", description="Subtitle line split mode: 'sentence' or 'words'."),
    max_words: int = Form(default=8, description="Max words per subtitle line when split_mode='words'."),
) -> dict:
    """Transcribe uploaded audio into timestamped subtitle segments and .srt content."""
    audio_bytes = await audio_file.read()
    try:
        return await run_in_threadpool(
            transcribe_audio_bytes,
            audio_bytes=audio_bytes,
            filename=audio_file.filename or "audio.wav",
            language=language,
            model_size=model_size,
            split_mode=split_mode,
            max_words=max_words,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}") from exc
