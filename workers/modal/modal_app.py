"""Qartly Studio Modal app entrypoint.

    cd workers/modal
    modal deploy modal_app.py

Deploys:
  * submit          — authenticated HTTPS endpoint the Next.js API calls to dispatch jobs
  * ComfyWorker     — GPU class (tier chosen per job), headless ComfyUI
  * stitch_video    — CPU function (edge-tts + FFmpeg)
  * download_models — one-time weight downloader (run with `modal run download_models.py`)

Cost guardrails: no `region=`, no modal.Sandbox, scaledown_window=20 everywhere.
"""

from __future__ import annotations

import hmac
import os

import modal
from fastapi import Header, HTTPException

from comfy_worker import ComfyWorker
from common import GPU_MAP, SCALEDOWN_WINDOW, api_image, app, secrets
from download_models import download_models  # noqa: F401  (registers the function)
from stitch_worker import stitch_video

VALID_MODELS = {"ltx_video", "wan2_2", "hunyuan_video", "flux_schnell"}


@app.function(image=api_image, secrets=secrets, scaledown_window=SCALEDOWN_WINDOW, timeout=60)
@modal.fastapi_endpoint(method="POST", docs=False)
def submit(payload: dict, authorization: str = Header(default="")) -> dict:
    expected = f"Bearer {os.environ.get('MODAL_DISPATCH_TOKEN', '')}"
    if not os.environ.get("MODAL_DISPATCH_TOKEN") or not hmac.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="unauthorized")

    kind = payload.get("kind")
    if kind == "render":
        tier = payload.get("gpu_tier")
        if tier not in GPU_MAP:
            raise HTTPException(status_code=400, detail=f"invalid gpu_tier {tier}")
        if payload.get("model_id") not in VALID_MODELS:
            raise HTTPException(status_code=400, detail=f"invalid model_id {payload.get('model_id')}")
        for key in ("job_id", "prompt", "seed", "width", "height", "output_path", "bucket", "webhook_url"):
            if key not in payload:
                raise HTTPException(status_code=400, detail=f"missing {key}")
        src = payload.get("source_image_url")
        if src is not None and (not isinstance(src, str) or not src.startswith("https://")):
            raise HTTPException(status_code=400, detail="source_image_url must be an https URL")
        worker = ComfyWorker.with_options(gpu=GPU_MAP[tier])()
        call = worker.render.spawn(payload)
        return {"call_id": call.object_id}

    if kind == "stitch":
        for key in ("job_id", "beats", "width", "height", "fps", "output_video_path", "bucket", "webhook_url"):
            if key not in payload:
                raise HTTPException(status_code=400, detail=f"missing {key}")
        call = stitch_video.spawn(payload)
        return {"call_id": call.object_id}

    raise HTTPException(status_code=400, detail="kind must be 'render' or 'stitch'")
