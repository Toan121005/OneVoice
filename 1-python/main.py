"""FastAPI server exposing Kokoro-82M (English) and VieNeu-TTS (Vietnamese) endpoints."""

import json
import math
import wave
from pathlib import Path

import torch
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from tts import SAMPLE_RATE as KOKORO_SAMPLE_RATE, synthesize_wav_bytes
from vieneu_service import clone_voice, list_vietnamese_voices, synthesize_vieneu_wav_bytes
from stt_service import transcribe_audio_bytes
from image_service import (
    generate_image_from_comfyui,
    inpaint_image_bytes,
    upscale_image_bytes,
)
from project_service import (
    add_segment_media,
    create_project,
    delete_project,
    export_project_to_remotion,
    generate_all_segments_audio,
    generate_segment_audio_and_cues,
    get_project,
    get_render_status,
    list_exported_videos,
    list_projects,
    rebuild_master_audio,
    remove_segment_media,
    resolve_project_file,
    set_project_published,
    start_render_project_mp4,
    suggest_text_preset,
    update_project,
    upload_project_bgm,
)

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


class ImageGenerateRequest(BaseModel):
    prompt: str = Field(..., min_length=1, max_length=3000, description="Scene prompt for 2D illustration.")
    seed: int | None = Field(default=None, description="Optional random seed.")


class ScenePromptItem(BaseModel):
    id: str = Field(..., min_length=1, max_length=128, description="Scene identifier.")
    prompt: str = Field(..., min_length=1, max_length=3000, description="Scene prompt.")
    seed: int | None = Field(default=None, description="Optional random seed.")


class ImageBatchRequest(BaseModel):
    scenes: list[ScenePromptItem] = Field(..., min_length=1, max_length=30, description="List of scenes to generate.")


class ProjectCreateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200, description="Project title.")
    description: str = Field(default="", max_length=2000, description="Optional project description.")
    clone_settings_from: str | None = Field(default=None, description="Optional existing project ID to copy settings from.")
    initial_paragraphs: list[str] | None = Field(default=None, description="Optional initial script paragraphs.")


class ProjectUpdateRequest(BaseModel):
    title: str | None = None
    description: str | None = None
    published: bool | None = None
    settings: dict | None = None
    segments: list[dict] | None = None


class ProjectPublishedRequest(BaseModel):
    published: bool


class SegmentAudioRequest(BaseModel):
    lang_code: str | None = None
    voice: str | None = None
    speed: float | None = Field(default=None, ge=0.5, le=2.0)
    stt_model: str | None = None
    split_mode: str = Field(default="phrase", description="Subtitle split mode: 'phrase', 'sentence', or 'words'.")
    max_words: int = Field(default=7, ge=3, le=30)


class TextPresetRequest(BaseModel):
    text: str = Field(default="", max_length=5000)


class RenderProjectRequest(BaseModel):
    quality: str = Field(default="standard", description="Render quality preset: 'standard' (CRF 23), 'high' (CRF 20), or 'master' (CRF 18).")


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
    split_mode: str = Form(default="sentence", description="Subtitle line split mode: 'phrase', 'sentence', or 'words'."),
    max_words: int = Form(default=8, description="Max words per subtitle line when split_mode='words' or 'phrase'."),
    script_text: str | None = Form(default=None, description="Optional authoritative script text to align timestamps onto."),
) -> dict:
    """Transcribe uploaded audio into timestamped subtitle segments, word timings, and .srt content."""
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
            script_text=script_text,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Transcription failed: {exc}") from exc


@app.post("/api/images/generate")
async def generate_single_image(payload: ImageGenerateRequest) -> dict:
    """Generate a single 2D flat editorial illustration via local ComfyUI."""
    try:
        return await run_in_threadpool(
            generate_image_from_comfyui,
            prompt=payload.prompt,
            seed=payload.seed,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ConnectionError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except TimeoutError as exc:
        raise HTTPException(status_code=504, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Image generation failed: {exc}") from exc


@app.post("/api/images/generate-batch")
async def generate_batch_images(payload: ImageBatchRequest) -> dict:
    """Generate 2D illustrations sequentially for a list of scenes via local ComfyUI."""
    results = []
    for scene in payload.scenes:
        try:
            generated = await run_in_threadpool(
                generate_image_from_comfyui,
                prompt=scene.prompt,
                seed=scene.seed,
            )
            results.append({"id": scene.id, "status": "ok", **generated})
        except Exception as exc:
            results.append({"id": scene.id, "status": "error", "error": str(exc)})
    return {"results": results}


@app.post("/api/images/inpaint")
async def inpaint_image(
    image_file: UploadFile = File(..., description="Source image file (PNG/JPG)."),
    mask_file: UploadFile = File(..., description="Binary mask image (white = remove, black = keep)."),
) -> Response:
    """Remove unwanted brushed objects from an image using SimpleLaMa inpainting."""
    image_bytes = await image_file.read()
    mask_bytes = await mask_file.read()
    try:
        out_bytes = await run_in_threadpool(
            inpaint_image_bytes,
            image_bytes=image_bytes,
            mask_bytes=mask_bytes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Inpainting failed: {exc}") from exc

    return Response(
        content=out_bytes,
        media_type="image/png",
        headers={"Content-Disposition": 'inline; filename="inpainted.png"'},
    )


@app.post("/api/images/upscale")
async def upscale_image(
    image_file: UploadFile = File(..., description="Source image file (PNG/JPG)."),
    scale: int = Form(default=2, description="Upscale factor (2 to 4)."),
) -> Response:
    """Upscale an illustration by 2x (default) with crisp resampling."""
    image_bytes = await image_file.read()
    try:
        out_bytes = await run_in_threadpool(
            upscale_image_bytes,
            image_bytes=image_bytes,
            scale=scale,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Upscaling failed: {exc}") from exc

    return Response(
        content=out_bytes,
        media_type="image/png",
        headers={"Content-Disposition": 'inline; filename="upscaled.png"'},
    )


def _get_wav_duration_seconds(wav_path: Path) -> float | None:
    """Read duration in seconds from a WAV file if valid."""
    if not wav_path.exists():
        return None
    try:
        with wave.open(str(wav_path), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            if rate > 0:
                return frames / float(rate)
    except Exception:
        return None
    return None


@app.post("/api/remotion/export-project")
async def export_to_remotion(
    background_files: list[UploadFile] = File(..., description="Approved 2D background images."),
    audio_file: UploadFile | None = File(default=None, description="Voiceover .wav audio file."),
    srt_file: UploadFile | None = File(default=None, description="Subtitles .srt file."),
    character_idle_file: UploadFile | None = File(default=None, description="2D character idle PNG."),
    character_talk_file: UploadFile | None = File(default=None, description="2D character talking PNG."),
    scene_titles: str = Form(default="[]", description="JSON array of scene titles."),
) -> dict:
    """Export audio, SRT subtitles, 2D backgrounds, and character PNGs into 3-remotion/public/assets."""
    if not background_files:
        raise HTTPException(status_code=400, detail="At least one 2D background image is required.")

    assets_dir = Path(__file__).resolve().parent.parent / "3-remotion" / "public" / "assets"
    assets_dir.mkdir(parents=True, exist_ok=True)

    try:
        parsed_titles = json.loads(scene_titles)
        if not isinstance(parsed_titles, list):
            parsed_titles = []
    except Exception:
        parsed_titles = []

    fps = 30
    crossfade_frames = 15

    # 1. Save audio (.wav)
    voice_path = assets_dir / "voice.wav"
    if audio_file is not None:
        voice_bytes = await audio_file.read()
        if voice_bytes:
            voice_path.write_bytes(voice_bytes)

    # 2. Save subtitles (.srt)
    srt_path = assets_dir / "subtitles.srt"
    if srt_file is not None:
        srt_bytes = await srt_file.read()
        if srt_bytes:
            srt_path.write_bytes(srt_bytes)

    # 3. Save character PNGs
    idle_src = "assets/char-idle.png"
    talk_src = "assets/char-talk.png"
    if character_idle_file is not None:
        idle_bytes = await character_idle_file.read()
        if idle_bytes:
            (assets_dir / "char-idle.png").write_bytes(idle_bytes)
            if character_talk_file is None:
                talk_src = idle_src
    if character_talk_file is not None:
        talk_bytes = await character_talk_file.read()
        if talk_bytes:
            (assets_dir / "char-talk.png").write_bytes(talk_bytes)
            talk_src = "assets/char-talk.png"

    # 4. Save background scenes (remove old scene-*.png first)
    for old_scene in assets_dir.glob("scene-*.png"):
        old_scene.unlink(missing_ok=True)

    saved_scenes = []
    for idx, bg_file in enumerate(background_files, start=1):
        bg_bytes = await bg_file.read()
        if not bg_bytes:
            continue
        filename = f"scene-{idx}.png"
        (assets_dir / filename).write_bytes(bg_bytes)
        title = str(parsed_titles[idx - 1]) if idx - 1 < len(parsed_titles) else f"Cảnh {idx}"
        saved_scenes.append(
            {
                "id": f"scene-{idx}",
                "title": title,
                "imageSrc": f"assets/{filename}",
            }
        )

    if not saved_scenes:
        raise HTTPException(status_code=400, detail="No valid background image files were uploaded.")

    # 5. Calculate scene durations synced with audio length
    audio_duration = _get_wav_duration_seconds(voice_path)
    num_scenes = len(saved_scenes)
    total_target_frames = (
        max(int(math.ceil(audio_duration * fps)), num_scenes * 60)
        if audio_duration is not None
        else num_scenes * 135
    )
    total_with_overlap = total_target_frames + max(0, num_scenes - 1) * crossfade_frames
    per_scene_frames = max(int(math.ceil(total_with_overlap / num_scenes)), 45)

    for scene in saved_scenes:
        scene["durationInFrames"] = per_scene_frames

    timeline = {
        "fps": fps,
        "width": 1080,
        "height": 1920,
        "audioSrc": "assets/voice.wav",
        "srtSrc": "assets/subtitles.srt",
        "crossfadeFrames": crossfade_frames,
        "character": {
            "idleSrc": idle_src,
            "talkSrc": talk_src,
        },
        "scenes": saved_scenes,
    }

    (assets_dir / "timeline.json").write_text(
        json.dumps(timeline, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    return {
        "status": "ok",
        "assets_dir": str(assets_dir),
        "exported_scenes": len(saved_scenes),
        "timeline": timeline,
    }


# ---------------------------------------------------------------------------
# Project-based Bible Video Production APIs (Multi-project, Segmented TTS/STT,
# Google Flow Video/Image Media Upload, and Remotion Render)
# ---------------------------------------------------------------------------


@app.post("/api/projects/suggest-preset")
async def suggest_segment_preset(payload: TextPresetRequest) -> dict:
    """Suggest an appropriate biblical text style preset for a given script paragraph."""
    return suggest_text_preset(payload.text)


@app.get("/api/exported-videos")
async def api_list_exported_videos() -> dict:
    """List all rendered MP4 videos archived across all projects."""
    videos = await run_in_threadpool(list_exported_videos)
    return {"videos": videos}


@app.patch("/api/projects/{project_id}/published")
async def api_set_project_published(
    project_id: str,
    payload: ProjectPublishedRequest,
) -> dict:
    """Mark a project's exported video as published or unpublished."""
    try:
        project = await run_in_threadpool(set_project_published, project_id, payload.published)
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/projects")
async def api_list_projects() -> dict:
    """List all saved OneVoice video projects."""
    projects = await run_in_threadpool(list_projects)
    return {"projects": projects}


@app.post("/api/projects")
async def api_create_project(payload: ProjectCreateRequest) -> dict:
    """Create a new isolated OneVoice video project."""
    try:
        project = await run_in_threadpool(
            create_project,
            title=payload.title,
            description=payload.description,
            clone_settings_from=payload.clone_settings_from,
            initial_paragraphs=payload.initial_paragraphs,
        )
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/projects/{project_id}")
async def api_get_project(project_id: str) -> dict:
    """Fetch full details of a saved project."""
    try:
        project = await run_in_threadpool(get_project, project_id)
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.put("/api/projects/{project_id}")
async def api_update_project(project_id: str, payload: ProjectUpdateRequest) -> dict:
    """Update a project's metadata, settings, segments, or edited subtitle cues."""
    try:
        patch = payload.model_dump(exclude_unset=True)
        project = await run_in_threadpool(update_project, project_id, patch)
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.delete("/api/projects/{project_id}")
async def api_delete_project(project_id: str) -> dict:
    """Delete a saved project and its local assets."""
    try:
        await run_in_threadpool(delete_project, project_id)
        return {"status": "ok", "deleted": project_id}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/projects/{project_id}/segments/{segment_id}/generate-audio")
async def api_generate_segment_audio(
    project_id: str,
    segment_id: str,
    payload: SegmentAudioRequest | None = None,
) -> dict:
    """Generate natural TTS + script-aligned STT cues for a single segment and rebuild master audio."""
    req = payload or SegmentAudioRequest()
    try:
        project = await run_in_threadpool(
            generate_segment_audio_and_cues,
            project_id=project_id,
            segment_id=segment_id,
            lang_code=req.lang_code,
            voice=req.voice,
            speed=req.speed,
            stt_model=req.stt_model,
            split_mode=req.split_mode,
            max_words=req.max_words,
            rebuild_master=True,
        )
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Segment audio generation failed: {exc}") from exc


@app.post("/api/projects/{project_id}/generate-all-audio")
async def api_generate_all_audio(
    project_id: str,
    payload: SegmentAudioRequest | None = None,
) -> dict:
    """Generate TTS + script-aligned STT cues for all segments and merge into master_voice.wav."""
    req = payload or SegmentAudioRequest()
    try:
        project = await run_in_threadpool(
            generate_all_segments_audio,
            project_id=project_id,
            lang_code=req.lang_code,
            voice=req.voice,
            speed=req.speed,
            stt_model=req.stt_model,
            split_mode=req.split_mode,
            max_words=req.max_words,
        )
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Batch audio generation failed: {exc}") from exc


@app.post("/api/projects/{project_id}/rebuild-audio")
async def api_rebuild_project_audio(project_id: str) -> dict:
    """Rebuild master_voice.wav and exact segment timestamps after reordering or pause edits."""
    try:
        project = await run_in_threadpool(rebuild_master_audio, project_id)
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/projects/{project_id}/segments/{segment_id}/media")
async def api_upload_segment_media(
    project_id: str,
    segment_id: str,
    file: UploadFile = File(..., description="Google Flow video (.mp4/.webm/.mov) or 2D image (.png/.jpg/.webp)."),
    motion_preset: str = Form(default="zoom-in", description="Camera motion preset for static images."),
) -> dict:
    """Upload a video clip or 2D image from Google Flow into a specific script segment."""
    file_bytes = await file.read()
    try:
        project = await run_in_threadpool(
            add_segment_media,
            project_id=project_id,
            segment_id=segment_id,
            file_bytes=file_bytes,
            original_filename=file.filename or "media.png",
            motion_preset=motion_preset,
        )
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Media upload failed: {exc}") from exc


@app.delete("/api/projects/{project_id}/segments/{segment_id}/media/{media_id}")
async def api_delete_segment_media(project_id: str, segment_id: str, media_id: str) -> dict:
    """Remove a media item from a segment."""
    try:
        project = await run_in_threadpool(remove_segment_media, project_id, segment_id, media_id)
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/projects/{project_id}/bgm")
async def api_upload_project_bgm(
    project_id: str,
    file: UploadFile = File(..., description="Optional background music file (.mp3/.wav/.m4a/.ogg)."),
) -> dict:
    """Upload optional background music for a project."""
    file_bytes = await file.read()
    try:
        project = await run_in_threadpool(
            upload_project_bgm,
            project_id=project_id,
            file_bytes=file_bytes,
            original_filename=file.filename or "bgm.mp3",
        )
        return {"project": project}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.get("/api/projects/{project_id}/files/{category}/{filename}")
async def api_serve_project_file(project_id: str, category: str, filename: str) -> FileResponse:
    """Serve project audio, uploaded Google Flow media, or rendered MP4 files."""
    try:
        target = resolve_project_file(project_id, category, filename)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return FileResponse(path=str(target), filename=target.name)


@app.post("/api/projects/{project_id}/export-remotion")
async def api_export_project_to_remotion(project_id: str) -> dict:
    """Export project audio, aligned cues, and Google Flow clips/images into 3-remotion."""
    try:
        return await run_in_threadpool(export_project_to_remotion, project_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Export to Remotion failed: {exc}") from exc


@app.post("/api/projects/{project_id}/render")
async def api_render_project(
    project_id: str,
    payload: RenderProjectRequest | None = None,
) -> dict:
    """Export project to Remotion and start non-blocking background MP4 render."""
    quality = payload.quality if payload else None
    try:
        return await run_in_threadpool(start_render_project_mp4, project_id, quality)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Video render failed to start: {exc}") from exc


@app.get("/api/projects/{project_id}/render-status")
async def api_get_render_status(project_id: str) -> dict:
    """Poll live background render progress (0-100%) and output MP4 URL."""
    try:
        return await run_in_threadpool(get_render_status, project_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
