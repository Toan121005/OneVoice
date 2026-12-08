"""2D Illustration generation (ComfyUI), LaMa object removal (inpainting), and 2x upscaling service."""

from __future__ import annotations

import base64
import copy
import io
import json
import os
import random
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any

from PIL import Image, ImageFilter

COMFYUI_URL = os.getenv("COMFYUI_URL", "http://127.0.0.1:8188").rstrip("/")
WORKFLOW_PATH = Path(__file__).resolve().parent / "workflow" / "image_krea2_turbo_t2i_int8-toan.json"

STYLE_SUFFIX = (
    "Clean modern 2D editorial vector illustration, lineless minimalist flat geometric shapes, "
    "subtle paper grain texture, vertical 9:16 aspect ratio, no text, no watermarks"
)

_lama_model: Any = None


def _get_lama_model() -> Any:
    """Lazy-load SimpleLama model singleton on first inpaint request."""
    global _lama_model
    if _lama_model is None:
        from simple_lama_inpainting import SimpleLama

        _lama_model = SimpleLama()
    return _lama_model


def build_styled_prompt(prompt: str) -> str:
    """Append the consistent 2D flat editorial illustration style suffix to the prompt."""
    cleaned = prompt.strip().rstrip(",").strip()
    if not cleaned:
        raise ValueError("Prompt must not be empty.")
    if STYLE_SUFFIX.lower() in cleaned.lower():
        return cleaned
    return f"{cleaned}, {STYLE_SUFFIX}"


def _load_workflow_template() -> dict[str, Any]:
    """Load the exported ComfyUI API workflow JSON from disk."""
    if not WORKFLOW_PATH.exists():
        raise FileNotFoundError(f"ComfyUI workflow file not found at: {WORKFLOW_PATH}")
    with WORKFLOW_PATH.open("r", encoding="utf-8") as f:
        return json.load(f)


def _http_json(url: str, payload: dict[str, Any] | None = None, timeout: float = 30.0) -> dict[str, Any]:
    """Perform a GET or POST JSON request against the local ComfyUI server."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if payload is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method="POST" if data else "GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.URLError as exc:
        raise ConnectionError(
            f"Cannot connect to ComfyUI at {COMFYUI_URL}. Please ensure ComfyUI is running locally. ({exc})"
        ) from exc


def _http_bytes(url: str, timeout: float = 60.0) -> bytes:
    """Download raw bytes from ComfyUI."""
    req = urllib.request.Request(url, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.read()
    except urllib.error.URLError as exc:
        raise ConnectionError(f"Failed to download generated image from ComfyUI: {exc}") from exc


def generate_image_from_comfyui(
    prompt: str,
    seed: int | None = None,
    timeout_seconds: float = 180.0,
) -> dict[str, Any]:
    """Queue a prompt in local ComfyUI and wait for the generated 2D illustration."""
    full_prompt = build_styled_prompt(prompt)
    workflow = copy.deepcopy(_load_workflow_template())

    if "30:19" not in workflow or "inputs" not in workflow["30:19"]:
        raise ValueError("Workflow JSON is missing node '30:19' (User Prompt).")
    workflow["30:19"]["inputs"]["value"] = full_prompt

    used_seed = seed if (seed is not None and seed > 0) else random.randint(1, 2**48 - 1)
    if "30:3" in workflow and "inputs" in workflow["30:3"]:
        workflow["30:3"]["inputs"]["seed"] = used_seed

    client_id = str(uuid.uuid4())
    queue_resp = _http_json(
        f"{COMFYUI_URL}/prompt",
        payload={"prompt": workflow, "client_id": client_id},
    )
    prompt_id = queue_resp.get("prompt_id")
    if not prompt_id:
        raise RuntimeError(f"ComfyUI did not return a prompt_id: {queue_resp}")

    deadline = time.monotonic() + timeout_seconds
    image_meta: dict[str, Any] | None = None

    while time.monotonic() < deadline:
        history = _http_json(f"{COMFYUI_URL}/history/{prompt_id}")
        entry = history.get(prompt_id)
        if entry:
            status = entry.get("status", {})
            if status.get("status_str") == "error":
                raise RuntimeError(f"ComfyUI execution failed for prompt_id={prompt_id}")

            outputs = entry.get("outputs", {})
            # Prefer SaveImage node "29", fallback to any node producing images
            if "29" in outputs and outputs["29"].get("images"):
                image_meta = outputs["29"]["images"][0]
                break
            for node_output in outputs.values():
                images = node_output.get("images")
                if images:
                    image_meta = images[0]
                    break
            if image_meta:
                break

        time.sleep(0.8)

    if not image_meta:
        raise TimeoutError(f"Timed out after {timeout_seconds}s waiting for ComfyUI image generation.")

    query = urllib.parse.urlencode(
        {
            "filename": image_meta["filename"],
            "subfolder": image_meta.get("subfolder", ""),
            "type": image_meta.get("type", "output"),
        }
    )
    image_bytes = _http_bytes(f"{COMFYUI_URL}/view?{query}")
    b64 = base64.b64encode(image_bytes).decode("ascii")

    return {
        "prompt": prompt.strip(),
        "full_prompt": full_prompt,
        "seed": used_seed,
        "filename": image_meta["filename"],
        "image_base64": f"data:image/png;base64,{b64}",
    }


def inpaint_image_bytes(image_bytes: bytes, mask_bytes: bytes) -> bytes:
    """Remove unwanted objects from an image using SimpleLaMa and a binary mask."""
    if not image_bytes or not mask_bytes:
        raise ValueError("Both image and mask files are required.")

    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    mask = Image.open(io.BytesIO(mask_bytes)).convert("L")

    if mask.size != image.size:
        mask = mask.resize(image.size, Image.Resampling.NEAREST)

    # Ensure crisp binary mask (white = remove, black = keep)
    binary_mask = mask.point(lambda p: 255 if p > 127 else 0)

    lama = _get_lama_model()
    result: Image.Image = lama(image, binary_mask)

    out_buf = io.BytesIO()
    result.save(out_buf, format="PNG")
    return out_buf.getvalue()


def upscale_image_bytes(image_bytes: bytes, scale: int = 2) -> bytes:
    """Upscale an image by `scale`x using Lanczos resampling and subtle sharpening."""
    if not image_bytes:
        raise ValueError("Image file must not be empty.")
    if scale < 2 or scale > 4:
        raise ValueError("Scale factor must be between 2 and 4.")

    image = Image.open(io.BytesIO(image_bytes)).convert("RGB")
    new_size = (image.width * scale, image.height * scale)
    upscaled = image.resize(new_size, Image.Resampling.LANCZOS)
    sharpened = upscaled.filter(ImageFilter.UnsharpMask(radius=1.4, percent=115, threshold=2))

    out_buf = io.BytesIO()
    sharpened.save(out_buf, format="PNG")
    return out_buf.getvalue()
