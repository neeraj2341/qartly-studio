"""Headless ComfyUI GPU worker.

Loads an API-format workflow template from workflows/<model_id>.json, injects
prompt / seed / resolution / frames / fps, runs it, uploads the result to
Supabase Storage and reports actual GPU seconds + USD via webhook.

Image-to-video: when an ltx_video job carries `source_image_url`, the image is
downloaded into ComfyUI's input dir and the workflows/ltx_i2v.json template
(LTXVImgToVideo, strength ~0.8) is used instead of text-to-video. Every other
job keeps its text-to-image / text-to-video template unchanged.

GPU tier is chosen per job by the submit endpoint with
`ComfyWorker.with_options(gpu=...)` — no region, no Sandbox, 20s scaledown.
"""

from __future__ import annotations

import copy
import json
import os
import subprocess
import threading
import time
import uuid
from pathlib import Path

import modal

from common import (
    GPU_RATES,
    MODELS_DIR,
    SCALEDOWN_WINDOW,
    WORKFLOWS_REMOTE_DIR,
    app,
    comfy_image,
    cost_usd,
    download_file,
    is_supabase_storage_url,
    models_volume,
    report_webhook,
    secrets,
    upload_to_supabase,
)

COMFY_DIR = "/root/ComfyUI"
COMFY_PORT = 8188
COMFY_URL = f"http://127.0.0.1:{COMFY_PORT}"
OUTPUT_DIR = "/tmp/comfy-output"
INPUT_DIR = "/tmp/comfy-input"
MAX_SOURCE_IMAGE_BYTES = 30 * 1024 * 1024
DEFAULT_I2V_STRENGTH = 0.8
RENDER_TIMEOUT_SEC = 40 * 60

EXTRA_MODEL_PATHS = f"""
qartly:
  base_path: {MODELS_DIR}
  checkpoints: checkpoints
  diffusion_models: diffusion_models
  unet: diffusion_models
  text_encoders: text_encoders
  clip: text_encoders
  vae: vae
  loras: loras
"""

# Placeholder → caster. Templates contain e.g. "{{SEED}}" which becomes an int.
PLACEHOLDERS = {
    "{{PROMPT}}": str,
    "{{NEGATIVE}}": str,
    "{{SEED}}": int,
    "{{WIDTH}}": int,
    "{{HEIGHT}}": int,
    "{{FRAMES}}": int,
    "{{FPS}}": float,
    "{{FILENAME_PREFIX}}": str,
    "{{INPUT_IMAGE}}": str,
    "{{I2V_STRENGTH}}": float,
}

# Keyed by workflow template name (workflows/<name>.json).
FRAME_MULTIPLE = {"ltx_video": 8, "ltx_i2v": 8, "wan2_2": 4, "hunyuan_video": 4}
# LTX latents are 32px patches: LTXVImgToVideo / EmptyLTXVLatentVideo need multiples of 32.
DIM_MULTIPLE = {"ltx_video": 32, "ltx_i2v": 32}
# Models with an image-to-video template.
I2V_WORKFLOWS = {"ltx_video": "ltx_i2v"}


def _http_json(method: str, path: str, body: dict | None = None, timeout: float = 30) -> dict:
    import requests

    res = requests.request(method, f"{COMFY_URL}{path}", json=body, timeout=timeout)
    if res.status_code >= 400:
        raise RuntimeError(f"ComfyUI {method} {path} → {res.status_code}: {res.text[:2000]}")
    return res.json() if res.content else {}


def inject(node: object, values: dict[str, object]) -> object:
    """Recursively fills placeholders. An exact match becomes the typed value
    (e.g. "{{SEED}}" → int); text placeholders are also substituted inside longer strings."""
    if isinstance(node, dict):
        return {k: inject(v, values) for k, v in node.items()}
    if isinstance(node, list):
        return [inject(v, values) for v in node]
    if isinstance(node, str):
        if node in values:
            return values[node]
        for key, val in values.items():
            if isinstance(val, str) and key in node:
                node = node.replace(key, val)
        return node
    return node


def aligned_frames(workflow_id: str, frames: int) -> int:
    """Frame count of the form multiple*n + 1 (LTX: 8n+1, Wan/Hunyuan: 4n+1)."""
    m = FRAME_MULTIPLE.get(workflow_id)
    if not m:
        return 1
    k = max(1, round((frames - 1) / m))
    return k * m + 1


def aligned_dim(workflow_id: str, value: int) -> int:
    m = DIM_MULTIPLE.get(workflow_id)
    if not m:
        return value
    return max(m, round(value / m) * m)


def workflow_for(job: dict) -> str:
    """Template to run: the model's own (text-to-image / text-to-video), or its I2V variant
    when the job carries a source image and the model supports image-to-video."""
    model_id = job["model_id"]
    if job.get("source_image_url"):
        if model_id in I2V_WORKFLOWS:
            return I2V_WORKFLOWS[model_id]
        print(f"[qartly] {model_id} has no image-to-video template; ignoring source_image_url")
    return model_id


def load_workflow(workflow_id: str, job: dict, input_image: str | None = None) -> dict:
    path = Path(WORKFLOWS_REMOTE_DIR) / f"{workflow_id}.json"
    if not path.exists():
        raise FileNotFoundError(f"No workflow template '{workflow_id}' at {path}")
    template = json.loads(path.read_text())
    template.pop("_qartly", None)  # template metadata, not a node
    values = {
        "{{PROMPT}}": job["prompt"],
        "{{NEGATIVE}}": job.get("negative_prompt", ""),
        "{{SEED}}": int(job["seed"]),
        "{{WIDTH}}": aligned_dim(workflow_id, int(job["width"])),
        "{{HEIGHT}}": aligned_dim(workflow_id, int(job["height"])),
        "{{FRAMES}}": aligned_frames(workflow_id, int(job.get("frames", 1))),
        "{{FPS}}": float(job.get("fps") or 24),
        "{{FILENAME_PREFIX}}": f"qartly/{job['job_id']}",
        "{{INPUT_IMAGE}}": input_image or "",
        "{{I2V_STRENGTH}}": min(1.0, max(0.0, float(
            DEFAULT_I2V_STRENGTH if job.get("i2v_strength") is None else job["i2v_strength"]
        ))),
    }
    if not input_image and "{{INPUT_IMAGE}}" in json.dumps(template):
        raise ValueError(f"Workflow '{workflow_id}' needs a source image")
    typed = {k: PLACEHOLDERS[k](v) for k, v in values.items()}
    return inject(copy.deepcopy(template), typed)  # type: ignore[return-value]


def prepare_input_image(url: str, job_id: str) -> str:
    """Downloads the beat's source image into ComfyUI's input dir as an upright RGB PNG.
    Returns the filename for LoadImage (LTXVImgToVideo does the resize/center-crop)."""
    from PIL import Image, ImageOps

    if not is_supabase_storage_url(url):
        raise ValueError("source_image_url must point at this project's Supabase Storage")
    raw = os.path.join(INPUT_DIR, f"qartly_{job_id}.src")
    name = f"qartly_{job_id}.png"
    download_file(url, raw, max_bytes=MAX_SOURCE_IMAGE_BYTES)
    try:
        with Image.open(raw) as im:
            im = ImageOps.exif_transpose(im)
            if im.mode in ("RGBA", "LA", "P"):
                im = im.convert("RGBA")
                bg = Image.new("RGB", im.size, (0, 0, 0))
                bg.paste(im, mask=im.split()[-1])
                im = bg
            im.convert("RGB").save(os.path.join(INPUT_DIR, name), "PNG")
    except Exception as e:  # noqa: BLE001
        raise ValueError(f"source image could not be decoded: {e}") from e
    finally:
        try:
            os.remove(raw)
        except OSError:
            pass
    return name


def collect_outputs(history: dict) -> list[str]:
    files: list[str] = []
    for node_out in history.get("outputs", {}).values():
        for key in ("images", "videos", "gifs", "video"):
            for item in node_out.get(key, []) or []:
                if isinstance(item, dict) and item.get("filename"):
                    sub = item.get("subfolder", "")
                    files.append(os.path.join(OUTPUT_DIR, sub, item["filename"]))
    return files


@app.cls(
    image=comfy_image,
    gpu="L4",  # default; overridden per job via ComfyWorker.with_options(gpu=...)
    volumes={MODELS_DIR: models_volume},
    secrets=secrets,
    scaledown_window=SCALEDOWN_WINDOW,
    timeout=60 * 60,
    max_containers=1,  # serialize jobs per tier → one cold start, weights stay hot
)
class ComfyWorker:
    @modal.enter()
    def boot(self) -> None:
        self.boot_started = time.time()
        os.makedirs(OUTPUT_DIR, exist_ok=True)
        os.makedirs(INPUT_DIR, exist_ok=True)
        cfg = Path(COMFY_DIR) / "extra_model_paths.yaml"
        cfg.write_text(EXTRA_MODEL_PATHS)
        self.proc = subprocess.Popen(
            [
                "python", "main.py",
                "--listen", "127.0.0.1",
                "--port", str(COMFY_PORT),
                "--output-directory", OUTPUT_DIR,
                "--input-directory", INPUT_DIR,
                "--extra-model-paths-config", str(cfg),
                "--disable-auto-launch",
                "--disable-metadata",
            ],
            cwd=COMFY_DIR,
        )
        deadline = time.time() + 600
        while time.time() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"ComfyUI exited during boot (code {self.proc.returncode})")
            try:
                _http_json("GET", "/system_stats", timeout=3)
                break
            except Exception:  # noqa: BLE001
                time.sleep(1)
        else:
            raise TimeoutError("ComfyUI did not become ready within 600s")
        self.boot_seconds = time.time() - self.boot_started
        self.boot_billed = False
        print(f"[qartly] ComfyUI ready in {self.boot_seconds:.1f}s")

    @modal.exit()
    def shutdown(self) -> None:
        if getattr(self, "proc", None) and self.proc.poll() is None:
            self.proc.terminate()

    def _run_workflow(self, workflow: dict) -> list[str]:
        client_id = uuid.uuid4().hex
        queued = _http_json("POST", "/prompt", {"prompt": workflow, "client_id": client_id})
        if queued.get("node_errors"):
            raise RuntimeError(f"Workflow validation failed: {json.dumps(queued['node_errors'])[:2000]}")
        prompt_id = queued["prompt_id"]
        deadline = time.time() + RENDER_TIMEOUT_SEC
        while time.time() < deadline:
            hist = _http_json("GET", f"/history/{prompt_id}").get(prompt_id)
            if hist:
                status = hist.get("status", {})
                if status.get("status_str") == "error":
                    msgs = [m for m in status.get("messages", []) if m and m[0] == "execution_error"]
                    raise RuntimeError(f"ComfyUI execution error: {json.dumps(msgs)[:2000]}")
                if status.get("completed", False) or hist.get("outputs"):
                    files = collect_outputs(hist)
                    if not files:
                        raise RuntimeError("Workflow finished without producing an output file")
                    return files
            if self.proc.poll() is not None:
                raise RuntimeError("ComfyUI process died mid-render")
            time.sleep(1.0)
        raise TimeoutError(f"Render exceeded {RENDER_TIMEOUT_SEC}s")

    @modal.method()
    def render(self, job: dict) -> dict:
        t0 = time.time()
        tier = job["gpu_tier"]
        if tier not in GPU_RATES or tier == "CPU":
            raise ValueError(f"Invalid GPU tier {tier}")
        # Attribute container boot (billed GPU time) to the first job on this container.
        boot = 0.0 if self.boot_billed else self.boot_seconds
        self.boot_billed = True
        # Fire-and-forget so a slow/sleeping web app never holds the GPU.
        threading.Thread(
            target=report_webhook, args=(job["webhook_url"], {"job_id": job["job_id"], "status": "started"}), daemon=True
        ).start()

        input_image: str | None = None
        try:
            workflow_id = workflow_for(job)
            if workflow_id != job["model_id"]:
                input_image = prepare_input_image(job["source_image_url"], job["job_id"])
            workflow = load_workflow(workflow_id, job, input_image)
            files = self._run_workflow(workflow)
            want_video = job["output_path"].endswith(".mp4")
            pick = [f for f in files if f.lower().endswith((".mp4", ".webm") if want_video else (".png", ".jpg", ".webp"))]
            out_file = (pick or files)[-1]
            content_type = "video/mp4" if out_file.lower().endswith(".mp4") else "image/png"
            upload_to_supabase(out_file, job["bucket"], job["output_path"], content_type)
            for f in files:
                try:
                    os.remove(f)
                except OSError:
                    pass
            seconds = time.time() - t0 + boot
            result = {
                "job_id": job["job_id"],
                "status": "succeeded",
                "asset_path": job["output_path"],
                "gpu_seconds": round(seconds, 2),
                "cost_usd": cost_usd(tier, seconds),
            }
        except Exception as e:  # noqa: BLE001
            seconds = time.time() - t0 + boot
            result = {
                "job_id": job["job_id"],
                "status": "failed",
                "error": str(e)[:1500],
                "gpu_seconds": round(seconds, 2),
                "cost_usd": cost_usd(tier, seconds),
            }
            print(f"[qartly] render failed: {e}")
        finally:
            if input_image:
                try:
                    os.remove(os.path.join(INPUT_DIR, input_image))
                except OSError:
                    pass
        report_webhook(job["webhook_url"], result)
        return result
