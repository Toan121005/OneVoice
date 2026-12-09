"""Project storage, biblical text preset detection, per-segment audio merging,
Google Flow media management, and Remotion export/render orchestration."""

from __future__ import annotations

import json
import math
import re
import shutil
import subprocess
import threading
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import soundfile as sf
from PIL import Image

from stt_service import build_srt_from_segments, transcribe_audio_bytes
from tts import synthesize_wav_bytes
from vieneu_service import synthesize_vieneu_wav_bytes

BASE_DIR = Path(__file__).resolve().parent
PROJECTS_DIR = BASE_DIR / "projects"
REMOTION_DIR = BASE_DIR.parent / "3-remotion"
REMOTION_ASSETS_DIR = REMOTION_DIR / "public" / "assets"

ALLOWED_VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}
ALLOWED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
ALLOWED_BGM_EXTENSIONS = {".mp3", ".wav", ".m4a", ".ogg"}

ALLOWED_TEXT_STYLES = {"reverent", "epic", "scripture"}
ALLOWED_TEXT_POSITIONS = {"top", "center", "bottom"}
ALLOWED_MOTION_PRESETS = {"zoom-in", "zoom-out", "pan-left", "pan-right", "tilt-up", "static"}
RENDER_QUALITY_CRF = {
    "standard": 23,  # ~18-25 MB/min, sharp 1080x1920 for YouTube Shorts / TikTok / Reels
    "high": 20,      # ~40-55 MB/min, high detail
    "master": 18,    # ~120-150 MB/min, archival near-lossless
}
MAX_EXPORT_IMG_WIDTH = 1216
MAX_EXPORT_IMG_HEIGHT = 2160

_SAFE_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,80}$")
_RENDER_LOCK = threading.Lock()
_RENDER_JOBS: dict[str, dict[str, Any]] = {}
_REMOTION_FRACTION_RE = re.compile(r"(\d+)\s*/\s*(\d+)")
_REMOTION_PERCENT_RE = re.compile(r"(\d{1,3})\s*%")

# Vietnamese & English Bible book pattern for automatic Scripture Callout detection
_BIBLE_REF_RE = re.compile(
    r"(?:"
    r"Sáng\s*Thế\s*Ký|Xuất\s*Ê-?díp-?tô\s*Ký|Lê-?vi\s*Ký|Dân-?số\s*Ký|Phục-?truyền|"
    r"Giô-?suê|Các\s*Quan\s*Xét|Ru-?tơ|[12]\s*Sa-?mu-?ên|[12]\s*Các\s*Vua|[12]\s*Sử-?ký|"
    r"Ê-?xơ-?ra|Nê-?hê-?mi|Ê-?xơ-?tê|Gióp|Thi\s*Thiên|Thánh\s*Vịnh|Châm\s*Ngôn|Truyền\s*Đạo|"
    r"Nhã\s*Ca|Ê-?sai|Giê-?rê-?mi|Ca\s*Thương|Ê-?xê-?chi-?ên|Đa-?ni-?ên|Ô-?sê|Giô-?ên|A-?mốt|"
    r"Giô-?na|Mi-?chê|Ha-?ba-?cúc|Xa-?cha-?ri|Ma-?la-?chi|"
    r"Ma-?thi-?ơ|Mác|Lu-?ca|Giăng|Công\s*Vụ|Rô-?ma|[12]\s*Cô-?rinh-?tô|Ga-?la-?ti|"
    r"Ê-?phê-?sô|Phi-?líp|Cô-?lô-?se|[12]\s*Tê-?sa-?lô-?ni-?ca|[12]\s*Ti-?mô-?thê|"
    r"Tít|Hê-?bơ-?rơ|Gia-?cơ|[12]\s*Phi-?e-?rơ|[123]\s*Giăng|Giu-?đe|Khải\s*Huyền|"
    r"Genesis|Exodus|Psalms?|Proverbs|Isaiah|Matthew|Mark|Luke|John|Romans|Revelation"
    r")\s+\d+\s*[:.,]\s*\d+(?:\s*[-–]\s*\d+)?",
    re.IGNORECASE,
)

_SCRIPTURE_PHRASE_HINTS = (
    "chúa phán",
    "đức chúa trời phán",
    "kinh thánh chép",
    "lời chúa",
    "phước cho",
    "ta là đường đi",
    "ta là sự sống",
)

_EPIC_KEYWORDS = (
    "chiến đấu",
    "trận chiến",
    "gươm",
    "giáo mác",
    "quân đội",
    "đội quân",
    "gô-li-át",
    "goliath",
    "phép lạ",
    "biển đỏ",
    "rẽ nước",
    "sấm sét",
    "lửa thiêng",
    "sụp đổ",
    "chiến thắng",
    "dũng sĩ",
    "bão tố",
    "động đất",
    "đối đầu",
    "vượt qua",
    "sa mạc",
    "thành giê-ri-cô",
    "vua đa-vít",
    "quyền năng",
)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _validate_id(value: str, label: str = "id") -> str:
    cleaned = (value or "").strip()
    if not _SAFE_ID_RE.match(cleaned):
        raise ValueError(f"Invalid {label}: '{value}'.")
    return cleaned


def _slugify(text: str) -> str:
    slug = re.sub(r"[^a-zA-Z0-9]+", "-", text.lower()).strip("-")
    return slug[:36] or "video"


def suggest_text_preset(script_text: str) -> dict[str, Any]:
    """Analyze a biblical script paragraph and suggest an appropriate text style preset."""
    cleaned = (script_text or "").strip()
    lowered = cleaned.lower()

    ref_match = _BIBLE_REF_RE.search(cleaned)
    if ref_match:
        return {
            "textStyle": "scripture",
            "scriptureRef": ref_match.group(0).strip(),
            "textPosition": "center",
        }

    if any(hint in lowered for hint in _SCRIPTURE_PHRASE_HINTS) or (
        "“" in cleaned and "”" in cleaned and len(cleaned) <= 220
    ):
        return {
            "textStyle": "scripture",
            "scriptureRef": None,
            "textPosition": "center",
        }

    if any(kw in lowered for kw in _EPIC_KEYWORDS):
        return {
            "textStyle": "epic",
            "scriptureRef": None,
            "textPosition": "bottom",
        }

    return {
        "textStyle": "reverent",
        "scriptureRef": None,
        "textPosition": "bottom",
    }


def _project_dir(project_id: str) -> Path:
    safe_id = _validate_id(project_id, "project_id")
    return PROJECTS_DIR / safe_id


def _project_json_path(project_id: str) -> Path:
    return _project_dir(project_id) / "project.json"


def _ensure_project_dirs(project_id: str) -> Path:
    pdir = _project_dir(project_id)
    (pdir / "audio").mkdir(parents=True, exist_ok=True)
    (pdir / "media").mkdir(parents=True, exist_ok=True)
    (pdir / "out").mkdir(parents=True, exist_ok=True)
    return pdir


def save_project_data(project: dict[str, Any]) -> dict[str, Any]:
    project_id = _validate_id(project["id"], "project_id")
    _ensure_project_dirs(project_id)
    project["updatedAt"] = _now_iso()
    _project_json_path(project_id).write_text(
        json.dumps(project, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return project


def get_project(project_id: str) -> dict[str, Any]:
    path = _project_json_path(project_id)
    if not path.exists():
        raise FileNotFoundError(f"Project '{project_id}' not found.")
    return json.loads(path.read_text(encoding="utf-8"))


def list_projects() -> list[dict[str, Any]]:
    """List all saved video projects ordered by most recently updated."""
    if not PROJECTS_DIR.exists():
        return []
    summaries: list[dict[str, Any]] = []
    for pdir in PROJECTS_DIR.iterdir():
        if not pdir.is_dir():
            continue
        meta_path = pdir / "project.json"
        if not meta_path.exists():
            continue
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
            pid = data.get("id", pdir.name)
            # Automatically pick the first available image/video media item as project cover thumbnail
            cover_media: dict[str, Any] | None = None
            for seg in data.get("segments", []):
                for m in seg.get("media", []):
                    if m.get("filename") and (pdir / "media" / m["filename"]).exists():
                        cover_media = {
                            "type": m.get("type", "image"),
                            "filename": m["filename"],
                            "url": f"/api/projects/{pid}/files/media/{m['filename']}",
                        }
                        break
                if cover_media:
                    break

            summaries.append(
                {
                    "id": pid,
                    "title": data.get("title", pdir.name),
                    "description": data.get("description", ""),
                    "createdAt": data.get("createdAt"),
                    "updatedAt": data.get("updatedAt"),
                    "segmentCount": len(data.get("segments", [])),
                    "totalDuration": data.get("totalDuration", 0.0),
                    "published": bool(data.get("published", False)),
                    "lastRender": data.get("lastRender", {"status": "idle"}),
                    "cover": cover_media,
                }
            )
        except Exception:
            continue
    summaries.sort(key=lambda item: item.get("updatedAt") or "", reverse=True)
    return summaries


def _make_default_segment(index: int, script_text: str = "", title: str | None = None) -> dict[str, Any]:
    preset = suggest_text_preset(script_text)
    return {
        "id": f"seg-{uuid.uuid4().hex[:8]}",
        "title": title or f"Cảnh {index}",
        "scriptText": script_text.strip(),
        "textStyle": preset["textStyle"],
        "textPosition": preset["textPosition"],
        "scriptureRef": preset["scriptureRef"],
        "audioFilename": None,
        "audioDuration": 0.0,
        "startTime": 0.0,
        "endTime": 0.0,
        "cues": [],
        "media": [],
    }


def create_project(
    title: str,
    description: str = "",
    clone_settings_from: str | None = None,
    initial_paragraphs: list[str] | None = None,
) -> dict[str, Any]:
    """Create a new isolated OneVoice Bible video project."""
    clean_title = (title or "").strip() or "Video Kinh Thánh mới"
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    project_id = f"{_slugify(clean_title)}-{stamp}-{uuid.uuid4().hex[:6]}"
    _ensure_project_dirs(project_id)

    settings: dict[str, Any] = {
        "width": 1080,
        "height": 1920,
        "fps": 30,
        "langCode": "vi",
        "voice": "",
        "speed": 1.0,
        "sttModel": "small",
        "pauseBetweenSegmentsSec": 0.45,
        "crossfadeFrames": 12,
        "bgmFilename": None,
        "bgmVolume": 0.14,
        "renderQuality": "standard",
    }

    if clone_settings_from:
        try:
            source = get_project(clone_settings_from)
            src_settings = source.get("settings") or {}
            for key in (
                "width",
                "height",
                "fps",
                "langCode",
                "voice",
                "speed",
                "sttModel",
                "pauseBetweenSegmentsSec",
                "crossfadeFrames",
                "bgmVolume",
                "renderQuality",
            ):
                if key in src_settings:
                    settings[key] = src_settings[key]
        except FileNotFoundError:
            pass

    paragraphs = [p.strip() for p in (initial_paragraphs or []) if p and p.strip()]
    if paragraphs:
        segments = [_make_default_segment(i + 1, p) for i, p in enumerate(paragraphs)]
    else:
        segments = [_make_default_segment(1, "")]

    now = _now_iso()
    project: dict[str, Any] = {
        "id": project_id,
        "title": clean_title,
        "description": description.strip(),
        "createdAt": now,
        "updatedAt": now,
        "settings": settings,
        "segments": segments,
        "masterAudioFilename": None,
        "totalDuration": 0.0,
        "published": False,
        "lastRender": {
            "status": "idle",
            "outputFilename": None,
            "renderedAt": None,
            "error": None,
        },
    }
    return save_project_data(project)


def delete_project(project_id: str) -> None:
    pdir = _project_dir(project_id)
    if not pdir.exists():
        raise FileNotFoundError(f"Project '{project_id}' not found.")
    shutil.rmtree(pdir)


def update_project(project_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    """Update project title, description, settings, and/or segments cleanly."""
    project = get_project(project_id)

    if "title" in patch and isinstance(patch["title"], str):
        cleaned = patch["title"].strip()
        if cleaned:
            project["title"] = cleaned
    if "description" in patch and isinstance(patch["description"], str):
        project["description"] = patch["description"].strip()
    if "published" in patch and isinstance(patch["published"], bool):
        project["published"] = patch["published"]

    if "settings" in patch and isinstance(patch["settings"], dict):
        merged = {**project.get("settings", {}), **patch["settings"]}
        merged["width"] = int(merged.get("width", 1080))
        merged["height"] = int(merged.get("height", 1920))
        merged["fps"] = int(merged.get("fps", 30))
        merged["pauseBetweenSegmentsSec"] = max(
            0.0, min(3.0, float(merged.get("pauseBetweenSegmentsSec", 0.45)))
        )
        merged["crossfadeFrames"] = max(0, min(45, int(merged.get("crossfadeFrames", 12))))
        merged["bgmVolume"] = max(0.0, min(1.0, float(merged.get("bgmVolume", 0.14))))
        rq = str(merged.get("renderQuality", "standard")).lower()
        merged["renderQuality"] = rq if rq in RENDER_QUALITY_CRF else "standard"
        project["settings"] = merged

    if "segments" in patch and isinstance(patch["segments"], list):
        existing_by_id = {seg["id"]: seg for seg in project.get("segments", [])}
        updated_segments: list[dict[str, Any]] = []
        for idx, raw in enumerate(patch["segments"], start=1):
            if not isinstance(raw, dict):
                continue
            seg_id = str(raw.get("id") or f"seg-{uuid.uuid4().hex[:8]}")
            prev = existing_by_id.get(seg_id)
            script_text = str(raw.get("scriptText", prev["scriptText"] if prev else "")).strip()
            auto_preset = suggest_text_preset(script_text)

            text_style = raw.get("textStyle") or (prev["textStyle"] if prev else auto_preset["textStyle"])
            if text_style not in ALLOWED_TEXT_STYLES:
                text_style = auto_preset["textStyle"]

            text_position = raw.get("textPosition") or (
                prev["textPosition"] if prev else auto_preset["textPosition"]
            )
            if text_position not in ALLOWED_TEXT_POSITIONS:
                text_position = auto_preset["textPosition"]

            scripture_ref = (
                raw["scriptureRef"]
                if "scriptureRef" in raw
                else (prev.get("scriptureRef") if prev else auto_preset["scriptureRef"])
            )

            seg: dict[str, Any] = {
                "id": seg_id,
                "title": str(raw.get("title") or (prev["title"] if prev else f"Cảnh {idx}")),
                "scriptText": script_text,
                "textStyle": text_style,
                "textPosition": text_position,
                "scriptureRef": scripture_ref,
                "audioFilename": raw.get("audioFilename", prev.get("audioFilename") if prev else None),
                "audioDuration": float(raw.get("audioDuration", prev.get("audioDuration", 0.0) if prev else 0.0)),
                "startTime": float(raw.get("startTime", prev.get("startTime", 0.0) if prev else 0.0)),
                "endTime": float(raw.get("endTime", prev.get("endTime", 0.0) if prev else 0.0)),
                "cues": raw.get("cues", prev.get("cues", []) if prev else []),
                "media": raw.get("media", prev.get("media", []) if prev else []),
            }
            updated_segments.append(seg)
        project["segments"] = updated_segments

    return save_project_data(project)


def _find_segment(project: dict[str, Any], segment_id: str) -> dict[str, Any]:
    for seg in project.get("segments", []):
        if seg["id"] == segment_id:
            return seg
    raise FileNotFoundError(f"Segment '{segment_id}' not found in project '{project['id']}'.")


def _resample_mono(audio: np.ndarray, src_sr: int, dst_sr: int) -> np.ndarray:
    if src_sr == dst_sr or audio.size == 0:
        return audio.astype(np.float32, copy=False)
    dst_len = max(1, int(round(audio.size * (dst_sr / float(src_sr)))))
    x_old = np.linspace(0.0, 1.0, num=audio.size, endpoint=False)
    x_new = np.linspace(0.0, 1.0, num=dst_len, endpoint=False)
    return np.interp(x_new, x_old, audio).astype(np.float32)


def rebuild_master_audio(project_id: str) -> dict[str, Any]:
    """Concatenate per-segment WAV files with natural breathing pauses into master_voice.wav
    and recalculate exact global startTime/endTime for every segment."""
    project = get_project(project_id)
    audio_dir = _project_dir(project_id) / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)

    pause_sec = float(project.get("settings", {}).get("pauseBetweenSegmentsSec", 0.45))
    chunks: list[np.ndarray] = []
    target_sr: int | None = None
    cursor_sec = 0.0

    segments = project.get("segments", [])
    valid_audio_indices: list[int] = []
    for idx, seg in enumerate(segments):
        fname = seg.get("audioFilename")
        if fname and (audio_dir / fname).exists():
            valid_audio_indices.append(idx)

    for idx, seg in enumerate(segments):
        fname = seg.get("audioFilename")
        wav_path = (audio_dir / fname) if fname else None
        if wav_path and wav_path.exists():
            wav, sr = sf.read(str(wav_path), dtype="float32", always_2d=False)
            if getattr(wav, "ndim", 1) > 1:
                wav = wav.mean(axis=1)
            wav = np.asarray(wav, dtype=np.float32).reshape(-1)
            if target_sr is None:
                target_sr = int(sr)
            elif int(sr) != target_sr:
                wav = _resample_mono(wav, int(sr), target_sr)

            dur = wav.size / float(target_sr)
            seg["audioDuration"] = round(dur, 3)
            seg["startTime"] = round(cursor_sec, 3)
            seg["endTime"] = round(cursor_sec + dur, 3)
            chunks.append(wav)
            cursor_sec += dur

            # Add gentle breathing pause between narrated segments (not after the very last one)
            if pause_sec > 0 and idx != valid_audio_indices[-1]:
                pause_samples = int(round(pause_sec * target_sr))
                if pause_samples > 0:
                    chunks.append(np.zeros(pause_samples, dtype=np.float32))
                    cursor_sec += pause_samples / float(target_sr)
        else:
            # Segment without audio yet: preserve existing duration or fallback 0
            fallback_dur = float(seg.get("audioDuration") or 0.0)
            seg["startTime"] = round(cursor_sec, 3)
            seg["endTime"] = round(cursor_sec + fallback_dur, 3)
            cursor_sec += fallback_dur

    if chunks and target_sr is not None:
        master = np.concatenate(chunks)
        master_path = audio_dir / "master_voice.wav"
        sf.write(str(master_path), master, target_sr, format="WAV")
        project["masterAudioFilename"] = "master_voice.wav"
        project["totalDuration"] = round(master.size / float(target_sr), 3)
    else:
        project["masterAudioFilename"] = None
        project["totalDuration"] = round(cursor_sec, 3)

    return save_project_data(project)


def generate_segment_audio_and_cues(
    project_id: str,
    segment_id: str,
    lang_code: str | None = None,
    voice: str | None = None,
    speed: float | None = None,
    stt_model: str | None = None,
    split_mode: str = "phrase",
    max_words: int = 7,
    rebuild_master: bool = True,
) -> dict[str, Any]:
    """Synthesize TTS for one script segment, run Whisper STT with script text alignment,
    save seg-<id>.wav and aligned phrase/word cues, and optionally rebuild master audio."""
    project = get_project(project_id)
    seg = _find_segment(project, segment_id)

    script_text = (seg.get("scriptText") or "").strip()
    if not script_text:
        raise ValueError(f"Segment '{seg['title']}' has empty script text.")

    settings = project.get("settings", {})
    use_lang = (lang_code or settings.get("langCode") or "vi").strip()
    use_voice = (voice if voice is not None else settings.get("voice") or "").strip()
    use_speed = float(speed if speed is not None else settings.get("speed", 1.0))
    use_stt_model = (stt_model or settings.get("sttModel") or "small").strip()

    if use_lang == "vi":
        wav_bytes = synthesize_vieneu_wav_bytes(text=script_text, voice=use_voice or None)
        whisper_lang = "vi"
    else:
        wav_bytes = synthesize_wav_bytes(
            text=script_text,
            lang_code=use_lang,
            voice=use_voice or "af_heart",
            speed=use_speed,
        )
        whisper_lang = "en"

    audio_dir = _project_dir(project_id) / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    audio_filename = f"{seg['id']}.wav"
    audio_path = audio_dir / audio_filename
    audio_path.write_bytes(wav_bytes)

    wav, sr = sf.read(str(audio_path), dtype="float32", always_2d=False)
    duration = round(len(wav) / float(sr), 3) if sr > 0 else 0.0

    stt_result = transcribe_audio_bytes(
        audio_bytes=wav_bytes,
        filename=audio_filename,
        language=whisper_lang,
        model_size=use_stt_model,
        split_mode=split_mode,
        max_words=max_words,
        script_text=script_text,
    )

    cues: list[dict[str, Any]] = []
    for cue in stt_result.get("segments", []):
        cues.append(
            {
                "id": f"cue-{uuid.uuid4().hex[:6]}",
                "start": float(cue["start"]),
                "end": float(cue["end"]),
                "text": cue["text"],
                "words": cue.get("words", []),
            }
        )

    seg["audioFilename"] = audio_filename
    seg["audioDuration"] = duration
    seg["cues"] = cues

    # Auto-suggest preset if user hasn't explicitly customized style
    if not seg.get("textStyle"):
        preset = suggest_text_preset(script_text)
        seg["textStyle"] = preset["textStyle"]
        seg["textPosition"] = preset["textPosition"]
        seg["scriptureRef"] = preset["scriptureRef"]

    save_project_data(project)
    if rebuild_master:
        return rebuild_master_audio(project_id)
    return get_project(project_id)


def generate_all_segments_audio(
    project_id: str,
    lang_code: str | None = None,
    voice: str | None = None,
    speed: float | None = None,
    stt_model: str | None = None,
    split_mode: str = "phrase",
    max_words: int = 7,
) -> dict[str, Any]:
    """Generate TTS + aligned phrase/word cues for every non-empty segment, then merge master WAV."""
    project = get_project(project_id)
    non_empty = [s["id"] for s in project.get("segments", []) if (s.get("scriptText") or "").strip()]
    if not non_empty:
        raise ValueError("Project has no segments with script text to synthesize.")

    for seg_id in non_empty:
        generate_segment_audio_and_cues(
            project_id=project_id,
            segment_id=seg_id,
            lang_code=lang_code,
            voice=voice,
            speed=speed,
            stt_model=stt_model,
            split_mode=split_mode,
            max_words=max_words,
            rebuild_master=False,
        )

    return rebuild_master_audio(project_id)


def _probe_video_metadata(video_path: Path) -> dict[str, Any]:
    cap = cv2.VideoCapture(str(video_path))
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        frame_count = float(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0.0)
        width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        duration = round(frame_count / fps, 3) if fps > 0 and frame_count > 0 else 5.0
        return {
            "duration": duration,
            "width": width,
            "height": height,
            "fps": round(fps, 2) if fps > 0 else 30.0,
        }
    finally:
        cap.release()


def _probe_image_metadata(image_path: Path) -> dict[str, Any]:
    with Image.open(image_path) as img:
        width, height = img.size
    return {
        "duration": None,
        "width": int(width),
        "height": int(height),
        "fps": None,
    }


def add_segment_media(
    project_id: str,
    segment_id: str,
    file_bytes: bytes,
    original_filename: str,
    motion_preset: str = "zoom-in",
) -> dict[str, Any]:
    """Attach a Google Flow video clip (.mp4/.webm/.mov) or 2D image (.png/.jpg/.webp) to a segment."""
    if not file_bytes:
        raise ValueError("Uploaded media file is empty.")

    project = get_project(project_id)
    seg = _find_segment(project, segment_id)

    suffix = Path(original_filename or "media.png").suffix.lower()
    if suffix in ALLOWED_VIDEO_EXTENSIONS:
        media_type = "video"
    elif suffix in ALLOWED_IMAGE_EXTENSIONS:
        media_type = "image"
    else:
        allowed = ", ".join(sorted(ALLOWED_VIDEO_EXTENSIONS | ALLOWED_IMAGE_EXTENSIONS))
        raise ValueError(f"Unsupported media format '{suffix}'. Allowed: {allowed}")

    if motion_preset not in ALLOWED_MOTION_PRESETS:
        motion_preset = "zoom-in"

    media_id = f"med-{uuid.uuid4().hex[:8]}"
    stored_filename = f"{seg['id']}-{media_id}{suffix}"
    media_dir = _project_dir(project_id) / "media"
    media_dir.mkdir(parents=True, exist_ok=True)
    dest_path = media_dir / stored_filename
    dest_path.write_bytes(file_bytes)

    meta = (
        _probe_video_metadata(dest_path)
        if media_type == "video"
        else _probe_image_metadata(dest_path)
    )

    media_item: dict[str, Any] = {
        "id": media_id,
        "type": media_type,
        "filename": stored_filename,
        "originalName": Path(original_filename or stored_filename).name,
        "duration": meta["duration"],
        "width": meta["width"],
        "height": meta["height"],
        "motionPreset": motion_preset,
    }
    seg.setdefault("media", []).append(media_item)
    return save_project_data(project)


def remove_segment_media(project_id: str, segment_id: str, media_id: str) -> dict[str, Any]:
    """Remove a media clip/image from a segment and delete its stored file."""
    project = get_project(project_id)
    seg = _find_segment(project, segment_id)
    media_list = seg.get("media", [])

    removed_filename: str | None = None
    kept: list[dict[str, Any]] = []
    for item in media_list:
        if item.get("id") == media_id:
            removed_filename = item.get("filename")
        else:
            kept.append(item)

    if removed_filename is None:
        raise FileNotFoundError(f"Media '{media_id}' not found in segment '{segment_id}'.")

    seg["media"] = kept
    file_path = _project_dir(project_id) / "media" / removed_filename
    if file_path.exists():
        file_path.unlink(missing_ok=True)

    return save_project_data(project)


def upload_project_bgm(
    project_id: str,
    file_bytes: bytes,
    original_filename: str,
) -> dict[str, Any]:
    """Attach an optional background music track to the project."""
    if not file_bytes:
        raise ValueError("Uploaded BGM file is empty.")
    suffix = Path(original_filename or "bgm.mp3").suffix.lower()
    if suffix not in ALLOWED_BGM_EXTENSIONS:
        allowed = ", ".join(sorted(ALLOWED_BGM_EXTENSIONS))
        raise ValueError(f"Unsupported BGM format '{suffix}'. Allowed: {allowed}")

    project = get_project(project_id)
    audio_dir = _project_dir(project_id) / "audio"
    audio_dir.mkdir(parents=True, exist_ok=True)
    bgm_filename = f"bgm{suffix}"
    (audio_dir / bgm_filename).write_bytes(file_bytes)
    project.setdefault("settings", {})["bgmFilename"] = bgm_filename
    return save_project_data(project)


def list_exported_videos() -> list[dict[str, Any]]:
    """List every rendered MP4 video across all saved projects, newest first."""
    if not PROJECTS_DIR.exists():
        return []
    exports: list[dict[str, Any]] = []
    for pdir in PROJECTS_DIR.iterdir():
        if not pdir.is_dir():
            continue
        meta_path = pdir / "project.json"
        out_dir = pdir / "out"
        if not meta_path.exists() or not out_dir.exists():
            continue
        mp4_files = sorted(
            out_dir.glob("*.mp4"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
        if not mp4_files:
            continue
        try:
            data = json.loads(meta_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        pid = data.get("id", pdir.name)
        last_render = data.get("lastRender") or {}
        mp4_path = mp4_files[0]
        mtime_iso = datetime.fromtimestamp(mp4_path.stat().st_mtime, tz=timezone.utc).isoformat()
        exports.append(
            {
                "projectId": pid,
                "title": data.get("title", pid),
                "filename": mp4_path.name,
                "videoUrl": f"/api/projects/{pid}/files/out/{mp4_path.name}",
                "fileSizeMb": _file_size_mb(mp4_path),
                "duration": float(data.get("totalDuration", 0.0)),
                "segmentCount": len(data.get("segments", [])),
                "quality": last_render.get("quality")
                or data.get("settings", {}).get("renderQuality", "standard"),
                "renderedAt": last_render.get("renderedAt") or mtime_iso,
                "published": bool(data.get("published", False)),
            }
        )
    exports.sort(key=lambda item: item.get("renderedAt") or "", reverse=True)
    return exports


def set_project_published(project_id: str, published: bool) -> dict[str, Any]:
    """Toggle published status for a project's exported video."""
    project = get_project(project_id)
    project["published"] = bool(published)
    return save_project_data(project)


def resolve_project_file(project_id: str, category: str, filename: str) -> Path:
    """Safely resolve a file inside projects/<project_id>/<category>/<filename>."""
    if category not in {"audio", "media", "out"}:
        raise ValueError("Invalid file category.")
    safe_name = Path(filename).name
    if not safe_name or safe_name != filename or ".." in filename:
        raise ValueError("Invalid filename.")
    target = _project_dir(project_id) / category / safe_name
    if not target.exists() or not target.is_file():
        raise FileNotFoundError(f"File '{category}/{safe_name}' not found.")
    return target


def export_project_to_remotion(project_id: str) -> dict[str, Any]:
    """Synchronize a saved project's audio, aligned cues, Google Flow videos/images,
    and biblical text presets into 3-remotion/public/assets/timeline.json."""
    project = get_project(project_id)
    pdir = _project_dir(project_id)
    settings = project.get("settings", {})
    fps = int(settings.get("fps", 30))
    width = int(settings.get("width", 1080))
    height = int(settings.get("height", 1920))
    crossfade_frames = int(settings.get("crossfadeFrames", 12))
    pause_sec = float(settings.get("pauseBetweenSegmentsSec", 0.45))

    REMOTION_ASSETS_DIR.mkdir(parents=True, exist_ok=True)

    # Clean old exported scene media files
    for pattern in ("scene-*.*", "seg-*.*"):
        for old_file in REMOTION_ASSETS_DIR.glob(pattern):
            old_file.unlink(missing_ok=True)

    # 1. Copy master audio
    master_name = project.get("masterAudioFilename")
    if master_name and (pdir / "audio" / master_name).exists():
        shutil.copy2(pdir / "audio" / master_name, REMOTION_ASSETS_DIR / "voice.wav")
    else:
        raise ValueError("Project does not have generated voiceover audio yet.")

    # 2. Copy optional BGM
    bgm_src: str | None = None
    bgm_name = settings.get("bgmFilename")
    if bgm_name and (pdir / "audio" / bgm_name).exists():
        bgm_dest_name = f"bgm{Path(bgm_name).suffix.lower()}"
        shutil.copy2(pdir / "audio" / bgm_name, REMOTION_ASSETS_DIR / bgm_dest_name)
        bgm_src = f"assets/{bgm_dest_name}"

    # 3. Build frame-accurate scenes & global cues (no equal-division drift!)
    segments = project.get("segments", [])
    exported_scenes: list[dict[str, Any]] = []
    global_cues: list[dict[str, Any]] = []

    for idx, seg in enumerate(segments):
        seg_start = float(seg.get("startTime", 0.0))
        seg_audio_dur = float(seg.get("audioDuration", 0.0))
        if seg_audio_dur <= 0:
            continue

        # Segment occupies its audio duration plus half-pause padding (or full pause to next start)
        if idx < len(segments) - 1 and float(segments[idx + 1].get("startTime", 0.0)) > seg_start:
            seg_slot_sec = float(segments[idx + 1]["startTime"]) - seg_start
        else:
            seg_slot_sec = seg_audio_dur + (pause_sec * 0.5)

        seg_start_frame = int(round(seg_start * fps))
        seg_duration_frames = max(int(math.ceil(seg_slot_sec * fps)), 30)

        # Copy all Google Flow media items (videos & images) attached to this segment
        media_items_out: list[dict[str, Any]] = []
        raw_media = seg.get("media", [])
        num_media = len(raw_media)

        for m_idx, m in enumerate(raw_media):
            src_media_path = pdir / "media" / m["filename"]
            if not src_media_path.exists():
                continue
            ext = src_media_path.suffix.lower()
            out_name = f"scene-{idx + 1}-{m_idx + 1}{ext}"
            dest_media_path = REMOTION_ASSETS_DIR / out_name

            # Optimize oversized static images for 1080x1920 + 1.12x Ken Burns zoom
            # (cuts render time ~25-30% & avoids cross-hatching shimmer bitrate bloat)
            if m.get("type") == "image":
                try:
                    with Image.open(src_media_path) as img:
                        if img.width > MAX_EXPORT_IMG_WIDTH or img.height > MAX_EXPORT_IMG_HEIGHT:
                            resized = img.copy()
                            resized.thumbnail(
                                (MAX_EXPORT_IMG_WIDTH, MAX_EXPORT_IMG_HEIGHT),
                                Image.Resampling.LANCZOS,
                            )
                            if ext in {".jpg", ".jpeg"}:
                                resized.convert("RGB").save(
                                    dest_media_path, format="JPEG", quality=92, optimize=True
                                )
                            else:
                                resized.save(dest_media_path, optimize=True)
                        else:
                            shutil.copy2(src_media_path, dest_media_path)
                except Exception:
                    shutil.copy2(src_media_path, dest_media_path)
            else:
                shutil.copy2(src_media_path, dest_media_path)

            # Calculate how long this media item should play within the segment slot
            target_item_sec = seg_slot_sec / max(num_media, 1)
            item_frames = max(int(math.ceil(target_item_sec * fps)), 15)

            playback_rate = 1.0
            if m.get("type") == "video":
                clip_dur = float(m.get("duration") or 5.0)
                if clip_dur > 0 and target_item_sec > 0:
                    # Safe natural playback speed range [0.8x, 1.25x] to prevent choppy motion
                    raw_rate = clip_dur / target_item_sec
                    playback_rate = round(max(0.8, min(1.25, raw_rate)), 3)

            media_items_out.append(
                {
                    "id": m["id"],
                    "type": m["type"],
                    "src": f"assets/{out_name}",
                    "durationInFrames": item_frames,
                    "sourceDuration": m.get("duration"),
                    "playbackRate": playback_rate,
                    "motionPreset": m.get("motionPreset", "zoom-in"),
                }
            )

        # Shift segment cues into global project timeline
        for cue in seg.get("cues", []):
            g_start = round(seg_start + float(cue["start"]), 3)
            g_end = round(seg_start + float(cue["end"]), 3)
            shifted_words = [
                {
                    "word": w["word"],
                    "start": round(seg_start + float(w["start"]), 3),
                    "end": round(seg_start + float(w["end"]), 3),
                }
                for w in (cue.get("words") or [])
            ]
            global_cues.append(
                {
                    "index": len(global_cues) + 1,
                    "segmentId": seg["id"],
                    "start": g_start,
                    "end": g_end,
                    "startFrame": int(round(g_start * fps)),
                    "endFrame": max(int(round(g_end * fps)), int(round(g_start * fps)) + 1),
                    "text": cue["text"],
                    "words": shifted_words,
                    "textStyle": seg.get("textStyle", "reverent"),
                    "textPosition": seg.get("textPosition", "bottom"),
                    "scriptureRef": seg.get("scriptureRef"),
                }
            )

        first_image_src = next(
            (m["src"] for m in media_items_out if m["type"] == "image"),
            media_items_out[0]["src"] if media_items_out else "assets/scene-1.png",
        )

        exported_scenes.append(
            {
                "id": seg["id"],
                "title": seg.get("title", f"Cảnh {idx + 1}"),
                "imageSrc": first_image_src,
                "startFrame": seg_start_frame,
                "durationInFrames": seg_duration_frames,
                "textStyle": seg.get("textStyle", "reverent"),
                "textPosition": seg.get("textPosition", "bottom"),
                "scriptureRef": seg.get("scriptureRef"),
                "mediaItems": media_items_out,
            }
        )

    if not exported_scenes:
        raise ValueError("No narrated segments available to export to Remotion.")

    # Write combined global subtitles.srt for standard tooling compatibility
    srt_content = build_srt_from_segments(global_cues)
    (REMOTION_ASSETS_DIR / "subtitles.srt").write_text(srt_content, encoding="utf-8")

    total_frames = max(
        int(math.ceil(float(project.get("totalDuration", 0.0)) * fps)) + int(fps * 0.5),
        max((s["startFrame"] + s["durationInFrames"] for s in exported_scenes), default=fps),
    )

    timeline: dict[str, Any] = {
        "projectId": project["id"],
        "projectTitle": project["title"],
        "fps": fps,
        "width": width,
        "height": height,
        "totalFrames": total_frames,
        "audioSrc": "assets/voice.wav",
        "bgmSrc": bgm_src,
        "bgmVolume": float(settings.get("bgmVolume", 0.14)),
        "srtSrc": "assets/subtitles.srt",
        "crossfadeFrames": crossfade_frames,
        "character": None,
        "scenes": exported_scenes,
        "cues": global_cues,
    }

    (REMOTION_ASSETS_DIR / "timeline.json").write_text(
        json.dumps(timeline, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    return {
        "status": "ok",
        "assets_dir": str(REMOTION_ASSETS_DIR),
        "exported_scenes": len(exported_scenes),
        "total_cues": len(global_cues),
        "timeline": timeline,
    }


def _parse_remotion_progress(line: str, current_progress: int) -> int:
    """Extract realistic 0..99 progress percentage across Remotion bundling, rendering, and encoding."""
    lowered = line.lower()
    pct_match = _REMOTION_PERCENT_RE.search(line)
    frac_match = _REMOTION_FRACTION_RE.search(line)

    # Stage 1: Bundling / copying public assets (map 0..100% -> 2..12%)
    if "bundl" in lowered or "copying" in lowered:
        if pct_match:
            val = min(100, max(0, int(pct_match.group(1))))
            mapped = 2 + int(round(val * 0.10))
            return max(current_progress, mapped)
        return max(current_progress, 5)

    # Stage 3: Encoding / stitching frames (map X/Y or % -> 85..99%)
    if "encod" in lowered or "stitch" in lowered:
        if frac_match:
            done, total = int(frac_match.group(1)), int(frac_match.group(2))
            if total > 0 and done <= total:
                mapped = 85 + int(round((done / float(total)) * 14))
                return min(99, max(current_progress, mapped))
        if pct_match:
            val = min(100, max(0, int(pct_match.group(1))))
            mapped = 85 + int(round(val * 0.14))
            return min(99, max(current_progress, mapped))

    # Stage 2: Rendering frames X/Y (map -> 12..85%)
    if frac_match:
        done, total = int(frac_match.group(1)), int(frac_match.group(2))
        if total > 0 and done <= total:
            mapped = 12 + int(round((done / float(total)) * 73))
            return min(99, max(current_progress, mapped))

    if pct_match and "render" in lowered:
        val = min(100, max(0, int(pct_match.group(1))))
        mapped = 12 + int(round(val * 0.73))
        return min(99, max(current_progress, mapped))

    return current_progress


def _file_size_mb(path: Path) -> float | None:
    try:
        if path.exists() and path.is_file():
            return round(path.stat().st_size / (1024 * 1024), 2)
    except Exception:
        pass
    return None


def get_render_status(project_id: str) -> dict[str, Any]:
    """Return live background render progress for a project (falls back to saved disk state)."""
    safe_id = _validate_id(project_id, "project_id")
    with _RENDER_LOCK:
        job = _RENDER_JOBS.get(safe_id)
        if job is not None:
            return dict(job)

    project = get_project(safe_id)
    last = project.get("lastRender") or {}
    status = last.get("status", "idle")
    output_filename = last.get("outputFilename")
    out_path = (_project_dir(safe_id) / "out" / output_filename) if output_filename else None
    return {
        "project_id": safe_id,
        "status": status,
        "progress": 100 if status == "done" else 0,
        "output_filename": output_filename,
        "file_size_mb": _file_size_mb(out_path) if (status == "done" and out_path) else None,
        "quality": last.get("quality") or project.get("settings", {}).get("renderQuality", "standard"),
        "video_url": (
            f"/api/projects/{safe_id}/files/out/{output_filename}"
            if status == "done" and output_filename
            else None
        ),
        "rendered_at": last.get("renderedAt"),
        "error": last.get("error"),
    }


def _run_render_worker(
    project_id: str,
    cmd: list[str],
    output_path: Path,
    output_filename: str,
    quality: str,
) -> None:
    """Background worker running `npx remotion render` and updating live progress."""
    log_tail: list[str] = []
    progress = 2
    try:
        proc = subprocess.Popen(
            cmd,
            cwd=str(REMOTION_DIR),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
        )
        assert proc.stdout is not None
        for raw_line in proc.stdout:
            line = raw_line.strip()
            if not line:
                continue
            log_tail.append(line)
            if len(log_tail) > 25:
                log_tail.pop(0)
            next_progress = _parse_remotion_progress(line, progress)
            if next_progress != progress:
                progress = next_progress
                with _RENDER_LOCK:
                    if project_id in _RENDER_JOBS:
                        _RENDER_JOBS[project_id]["progress"] = progress

        returncode = proc.wait(timeout=900)
        if returncode != 0 or not output_path.exists():
            err_msg = "\n".join(log_tail[-10:]) or "Unknown Remotion render error"
            rendered_at = _now_iso()
            with _RENDER_LOCK:
                _RENDER_JOBS[project_id] = {
                    "project_id": project_id,
                    "status": "error",
                    "progress": progress,
                    "output_filename": None,
                    "file_size_mb": None,
                    "quality": quality,
                    "video_url": None,
                    "rendered_at": rendered_at,
                    "error": err_msg[-1200:],
                }
            project = get_project(project_id)
            project["lastRender"] = {
                "status": "error",
                "outputFilename": None,
                "quality": quality,
                "renderedAt": rendered_at,
                "error": err_msg[-1200:],
            }
            save_project_data(project)
            return

        rendered_at = _now_iso()
        video_url = f"/api/projects/{project_id}/files/out/{output_filename}"
        size_mb = _file_size_mb(output_path)
        with _RENDER_LOCK:
            _RENDER_JOBS[project_id] = {
                "project_id": project_id,
                "status": "done",
                "progress": 100,
                "output_filename": output_filename,
                "file_size_mb": size_mb,
                "quality": quality,
                "video_url": video_url,
                "rendered_at": rendered_at,
                "error": None,
            }
        project = get_project(project_id)
        project["lastRender"] = {
            "status": "done",
            "outputFilename": output_filename,
            "quality": quality,
            "fileSizeMb": size_mb,
            "renderedAt": rendered_at,
            "error": None,
        }
        save_project_data(project)
    except Exception as exc:
        rendered_at = _now_iso()
        with _RENDER_LOCK:
            _RENDER_JOBS[project_id] = {
                "project_id": project_id,
                "status": "error",
                "progress": progress,
                "output_filename": None,
                "file_size_mb": None,
                "quality": quality,
                "video_url": None,
                "rendered_at": rendered_at,
                "error": str(exc),
            }
        try:
            project = get_project(project_id)
            project["lastRender"] = {
                "status": "error",
                "outputFilename": None,
                "quality": quality,
                "renderedAt": rendered_at,
                "error": str(exc),
            }
            save_project_data(project)
        except Exception:
            pass


def start_render_project_mp4(
    project_id: str,
    quality: str | None = None,
) -> dict[str, Any]:
    """Export project assets to 3-remotion and launch non-blocking background MP4 render
    with optimized H.264 CRF compression."""
    safe_id = _validate_id(project_id, "project_id")
    with _RENDER_LOCK:
        existing = _RENDER_JOBS.get(safe_id)
        if existing and existing.get("status") == "rendering":
            return dict(existing)

    project = get_project(safe_id)
    chosen_quality = (
        (quality or project.get("settings", {}).get("renderQuality") or "standard")
        .strip()
        .lower()
    )
    if chosen_quality not in RENDER_QUALITY_CRF:
        chosen_quality = "standard"
    crf_value = RENDER_QUALITY_CRF[chosen_quality]

    export_info = export_project_to_remotion(safe_id)

    out_dir = _project_dir(safe_id) / "out"
    out_dir.mkdir(parents=True, exist_ok=True)
    output_filename = f"{safe_id}.mp4"
    output_path = out_dir / output_filename

    npx_cmd = shutil.which("npx.cmd") or shutil.which("npx") or "npx"
    cmd = [
        npx_cmd,
        "remotion",
        "render",
        "OneVoiceVideo",
        str(output_path),
        "--codec=h264",
        f"--crf={crf_value}",
        "--pixel-format=yuv420p",
        "--audio-bitrate=192k",
        "--image-format=jpeg",
        "--jpeg-quality=90",
    ]

    job_state: dict[str, Any] = {
        "project_id": safe_id,
        "status": "rendering",
        "progress": 1,
        "output_filename": output_filename,
        "file_size_mb": None,
        "quality": chosen_quality,
        "video_url": None,
        "rendered_at": None,
        "error": None,
        "exported_scenes": export_info["exported_scenes"],
    }
    with _RENDER_LOCK:
        _RENDER_JOBS[safe_id] = job_state

    project.setdefault("settings", {})["renderQuality"] = chosen_quality
    project["lastRender"] = {
        "status": "rendering",
        "outputFilename": output_filename,
        "quality": chosen_quality,
        "renderedAt": None,
        "error": None,
    }
    save_project_data(project)

    worker = threading.Thread(
        target=_run_render_worker,
        args=(safe_id, cmd, output_path, output_filename, chosen_quality),
        daemon=True,
    )
    worker.start()

    return dict(job_state)
