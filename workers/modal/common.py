"""Shared Modal app, images, volume, pricing and I/O helpers for Qartly Studio workers.

COST GUARDRAILS (enforced here and reviewed in every worker):
  * NEVER pass `region=` to @app.function / @app.cls  (avoids the 1.15x-1.75x region multiplier).
  * NEVER use modal.Sandbox                            (avoids the 3x CPU/RAM multiplier).
  * Every worker uses scaledown_window=SCALEDOWN_WINDOW (20s) so containers scale to zero
    right after a batch completes.
"""

from __future__ import annotations

import json
import os
import time
import urllib.request
from pathlib import Path

import modal

APP_NAME = "qartly-studio"
app = modal.App(APP_NAME)

HERE = Path(__file__).parent
WORKFLOWS_LOCAL_DIR = HERE / "workflows"
WORKFLOWS_REMOTE_DIR = "/root/workflows"

# One persistent volume for all model weights (Modal free tier: 1 TiB).
MODELS_DIR = "/models"
models_volume = modal.Volume.from_name("qartly-models-vol", create_if_missing=True)

# Secret holding SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, MODAL_WEBHOOK_SECRET,
# MODAL_DISPATCH_TOKEN and (optionally) HF_TOKEN.
secrets = [modal.Secret.from_name("qartly-secrets")]

SCALEDOWN_WINDOW = 20  # seconds — scale to zero immediately after a batch
STITCH_CPU_CORES = 2.0

# Modal GPU names for our tiers.
GPU_MAP = {
    "L4": "L4",
    "A10": "A10",
    "A100_40GB": "A100-40GB",
    "A100_80GB": "A100-80GB",
    "H100": "H100",
}

# USD per second (CPU: per core-second). Mirrors apps/web/src/lib/pricing.ts.
GPU_RATES = {
    "L4": 0.000206,
    "A10": 0.000275,
    "A100_40GB": 0.000608,
    "A100_80GB": 0.000747,
    "H100": 0.001192,
    "CPU": 0.0000131,
}

LOCAL_MODULES = ("common", "comfy_worker", "stitch_worker", "download_models", "modal_app")

COMFYUI_REPO = "https://github.com/comfyanonymous/ComfyUI.git"
# Pin to a release tag for reproducible builds (needs CreateVideo/SaveVideo core nodes).
COMFYUI_REF = os.environ.get("QARTLY_COMFYUI_REF", "master")

_base = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("ffmpeg", "git", "fonts-dejavu-core", "libgl1", "libglib2.0-0")
    .pip_install("requests==2.32.3", "fastapi[standard]==0.115.12")
)

# Lightweight image for the HTTP submit endpoint.
api_image = _base.add_local_python_source(*LOCAL_MODULES)

# CPU image for TTS + FFmpeg stitching.
# Pillow prepares uploaded source images (EXIF rotation, blurred fill) before the FFmpeg pan/zoom.
# Noto fonts cover every caption script we offer (Latin, Devanagari, Bengali, Tamil, Telugu, Arabic, CJK).
stitch_image = _base.apt_install("fonts-noto-core", "fonts-noto-cjk").pip_install("edge-tts>=7.0.0,<8", "pillow>=10.4,<12").add_local_python_source(*LOCAL_MODULES)

# Weight downloader.
download_image = (
    _base.pip_install("huggingface_hub[hf_transfer]>=0.26,<1.0")
    .env({"HF_HUB_ENABLE_HF_TRANSFER": "1"})
    .add_local_python_source(*LOCAL_MODULES)
)

# Headless ComfyUI GPU image.
comfy_image = (
    _base.run_commands(
        f"git clone {COMFYUI_REPO} /root/ComfyUI",
        f"cd /root/ComfyUI && git checkout {COMFYUI_REF}",
        "pip install -r /root/ComfyUI/requirements.txt",
    )
    .env({"PYTHONUNBUFFERED": "1"})
    .add_local_dir(str(WORKFLOWS_LOCAL_DIR), WORKFLOWS_REMOTE_DIR)
    .add_local_python_source(*LOCAL_MODULES)
)


# ---------------------------------------------------------------------------
# I/O helpers (stdlib + requests only, safe in every image)
# ---------------------------------------------------------------------------


def _supabase_headers(content_type: str | None = None) -> dict[str, str]:
    key = os.environ["SUPABASE_SERVICE_ROLE_KEY"]
    h = {"Authorization": f"Bearer {key}", "apikey": key}
    if content_type:
        h["Content-Type"] = content_type
    return h


def upload_to_supabase(local_path: str, bucket: str, object_path: str, content_type: str) -> str:
    """Uploads a file to Supabase Storage (upsert) and returns the object path."""
    import requests

    url = f"{os.environ['SUPABASE_URL'].rstrip('/')}/storage/v1/object/{bucket}/{object_path}"
    headers = _supabase_headers(content_type) | {"x-upsert": "true", "cache-control": "3600"}
    with open(local_path, "rb") as f:
        res = requests.post(url, data=f, headers=headers, timeout=600)
    if res.status_code >= 300:
        raise RuntimeError(f"Supabase upload failed ({res.status_code}): {res.text[:300]}")
    return object_path


def download_file(url: str, dest: str, max_bytes: int | None = None) -> str:
    import requests

    with requests.get(url, stream=True, timeout=600) as r:
        r.raise_for_status()
        written = 0
        with open(dest, "wb") as f:
            for chunk in r.iter_content(chunk_size=1 << 20):
                written += len(chunk)
                if max_bytes is not None and written > max_bytes:
                    raise ValueError(f"Download exceeds {max_bytes} bytes: {url[:120]}")
                f.write(chunk)
    return dest


def is_supabase_storage_url(url: str) -> bool:
    """Only fetch user media from our own Supabase Storage (no arbitrary URLs from job payloads)."""
    base = os.environ.get("SUPABASE_URL", "").rstrip("/")
    return bool(base) and url.startswith(f"{base}/storage/v1/object/")


def report_webhook(webhook_url: str, body: dict, retries: int = 6) -> None:
    """POSTs status/cost back to the Next.js app. Never raises (logs instead).
    Retries with backoff (~1 min total) so a sleeping Render free instance can wake up."""
    secret = os.environ.get("MODAL_WEBHOOK_SECRET", "")
    data = json.dumps(body).encode()
    for attempt in range(retries):
        try:
            req = urllib.request.Request(
                webhook_url,
                data=data,
                method="POST",
                headers={"Content-Type": "application/json", "Authorization": f"Bearer {secret}"},
            )
            with urllib.request.urlopen(req, timeout=60) as res:
                if res.status < 300:
                    return
        except Exception as e:  # noqa: BLE001
            print(f"[qartly] webhook attempt {attempt + 1} failed: {e}")
        time.sleep(2 ** attempt)
    print(f"[qartly] webhook gave up for job {body.get('job_id')}")


def cost_usd(tier: str, seconds: float, cores: float = 1.0) -> float:
    return round(GPU_RATES[tier] * seconds * (cores if tier == "CPU" else 1.0), 6)
