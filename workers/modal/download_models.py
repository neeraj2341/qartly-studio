"""One-time weight download into the `qartly-models-vol` Modal Volume (mounted at /models).

    modal run download_models.py                       # everything (~75 GB)
    modal run download_models.py --only flux_schnell,ltx_video

Files are placed where workflows/*.json expect them (ComfyUI folder layout):
  /models/checkpoints, /models/diffusion_models, /models/text_encoders, /models/vae

Runs on CPU (no GPU billed). Re-running skips files that already exist.
"""

from __future__ import annotations

import os
import shutil

from common import MODELS_DIR, SCALEDOWN_WINDOW, app, download_image, models_volume, secrets

# model_id → list of (candidate repos, file path in repo, destination subfolder)
MANIFEST: dict[str, list[tuple[list[str], str, str]]] = {
    "flux_schnell": [
        (["Comfy-Org/flux1-schnell"], "flux1-schnell-fp8.safetensors", "checkpoints"),
    ],
    "ltx_video": [
        # 2B model is small enough for 24GB cards at bf16; text encoder is FP8.
        (["Lightricks/LTX-Video"], "ltx-video-2b-v0.9.5.safetensors", "checkpoints"),
        (["comfyanonymous/flux_text_encoders"], "t5xxl_fp8_e4m3fn.safetensors", "text_encoders"),
    ],
    "wan2_2": [
        (["Comfy-Org/Wan_2.2_ComfyUI_Repackaged"], "split_files/diffusion_models/wan2.2_t2v_high_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
        (["Comfy-Org/Wan_2.2_ComfyUI_Repackaged"], "split_files/diffusion_models/wan2.2_t2v_low_noise_14B_fp8_scaled.safetensors", "diffusion_models"),
        (
            ["Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "Comfy-Org/Wan_2.1_ComfyUI_repackaged"],
            "split_files/text_encoders/umt5_xxl_fp8_e4m3fn_scaled.safetensors",
            "text_encoders",
        ),
        (
            ["Comfy-Org/Wan_2.2_ComfyUI_Repackaged", "Comfy-Org/Wan_2.1_ComfyUI_repackaged"],
            "split_files/vae/wan_2.1_vae.safetensors",
            "vae",
        ),
    ],
    "hunyuan_video": [
        (["Kijai/HunyuanVideo_comfy"], "hunyuan_video_720_cfgdistill_fp8_e4m3fn.safetensors", "diffusion_models"),
        (["Comfy-Org/HunyuanVideo_repackaged"], "split_files/text_encoders/clip_l.safetensors", "text_encoders"),
        (["Comfy-Org/HunyuanVideo_repackaged"], "split_files/text_encoders/llava_llama3_fp8_scaled.safetensors", "text_encoders"),
        (["Comfy-Org/HunyuanVideo_repackaged"], "split_files/vae/hunyuan_video_vae_bf16.safetensors", "vae"),
    ],
}


@app.function(
    image=download_image,
    volumes={MODELS_DIR: models_volume},
    secrets=secrets,
    cpu=4.0,
    memory=8192,
    timeout=4 * 60 * 60,
    scaledown_window=SCALEDOWN_WINDOW,
)
def download_models(only: str = "") -> dict:
    from huggingface_hub import hf_hub_download

    wanted = [m.strip() for m in only.split(",") if m.strip()] or list(MANIFEST)
    unknown = [m for m in wanted if m not in MANIFEST]
    if unknown:
        raise ValueError(f"Unknown model ids {unknown}; choose from {list(MANIFEST)}")

    token = os.environ.get("HF_TOKEN") or None
    staging = os.path.join(MODELS_DIR, ".staging")
    report: dict[str, list[str]] = {"downloaded": [], "skipped": [], "failed": []}

    for model_id in wanted:
        for repos, filename, subdir in MANIFEST[model_id]:
            dest_dir = os.path.join(MODELS_DIR, subdir)
            dest = os.path.join(dest_dir, os.path.basename(filename))
            os.makedirs(dest_dir, exist_ok=True)
            if os.path.exists(dest) and os.path.getsize(dest) > 0:
                report["skipped"].append(dest)
                continue
            last_err: Exception | None = None
            for repo in repos:
                try:
                    print(f"[qartly] {model_id}: {repo}/{filename} → {dest}")
                    tmp = hf_hub_download(repo_id=repo, filename=filename, local_dir=staging, token=token)
                    shutil.move(tmp, dest)
                    report["downloaded"].append(dest)
                    last_err = None
                    break
                except Exception as e:  # noqa: BLE001
                    last_err = e
                    print(f"[qartly]   failed from {repo}: {e}")
            if last_err:
                report["failed"].append(f"{filename}: {last_err}")
            models_volume.commit()

    shutil.rmtree(staging, ignore_errors=True)
    models_volume.commit()
    print(report)
    return report


@app.local_entrypoint()
def main(only: str = "") -> None:
    report = download_models.remote(only)
    print(f"Downloaded {len(report['downloaded'])}, skipped {len(report['skipped'])}, failed {len(report['failed'])}")
    for f in report["failed"]:
        print("  FAILED:", f)
