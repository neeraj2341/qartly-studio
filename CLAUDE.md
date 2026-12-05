# Qartly Studio — Cloud AI Video Generator (PC + Android)

## 1. Core Architecture & Stack
- **Monorepo Layout**:
  - `apps/web`: Next.js 15 (App Router, TypeScript, Tailwind CSS) responsive Studio UI + PWA manifest for Windows desktop and Android tablet/mobile (`Moto Pad 60 Neo` / mobile viewport support). Deployable to Render.
  - `workers/modal`: Python 3.11 Modal serverless workers (`modal_app.py`) running headless ComfyUI + FFmpeg with persistent Modal Volume (`qartly-models-vol`, 1 TiB free tier) and scale-to-zero.
  - `supabase/migrations`: Postgres schema + Storage bucket policies (`qartly-renders`) for project timelines, beats, render jobs, and signed media URLs.
- **No Fixed Length Rule**: Dynamic story-driven video lengths (15s Shorts up to 20+ min documentaries/explainers). Every video is compiled into an ordered array of typed `Beat` objects.

## 2. Supported Formats & Motion Ratio Engine
- **Formats**: `documentary`, `2d_anime`, `3d_stylized`, `explainer`, `shorts`.
- **Aspect Ratios**: `16:9` (1920x1080 / 1280x720) and `9:16` (1080x1920 / 720x1280) at `24` or `30` fps.
- **Cost-Saving Hybrid Mix**:
  - Each project has a `motion_ratio` slider (`0.0` to `1.0`, default `0.30`).
  - Beats marked `render_mode: "still_ken_burns"` generate a high-res still image (Flux.1 Schnell / SDXL in ComfyUI) and animate pan/zoom in FFmpeg (`zoompan`).
  - Beats marked `render_mode: "ai_motion"` route to either **ComfyUI on Modal** (`wan2_2`, `ltx_video`, `hunyuan_video`) or **Google Flow Drop-In** (`google_flow` manual upload slot with aspect/fps validation).

## 3. Manual Model, GPU & Cost Controls
- **Per-Project & Per-Beat Overrides**:
  - `model_id`: `ltx_video` (fast/low-VRAM draft & motion), `wan2_2` (14B FP8 high-consistency hero shots), `hunyuan_video` (cinematic b-roll), `flux_schnell` (stills), `google_flow` (external clip upload).
  - `gpu_tier`: `L4` (`$0.000206/s`), `A10` (`$0.000275/s`), `A100_40GB` (`$0.000608/s`), `A100_80GB` (`$0.000747/s`), `H100` (`$0.001192/s`), `CPU` (`$0.0000131/core-s` for FFmpeg/TTS).
- **Modal Cost Guardrails (Strictly Enforced in Code)**:
  - NEVER set `region=` on `@app.function` or `@app.cls` (avoids 1.15x–1.75x region multiplier).
  - NEVER use `modal.Sandbox` (avoids 3x CPU/RAM multiplier); use standard `@app.cls` / `@app.function`.
  - Set `scaledown_window=20` (20 seconds) on all GPU workers so containers scale to zero immediately after batch completion.
  - Pre-flight cost estimator calculates exact estimated USD before dispatching any job.
  - Hard **Per-Video Cap** (user-configurable, default `$2.50`) and **Monthly Credit Ledger** blocking new GPU dispatches once monthly spend hits `$28.00` of the `$30.00` Starter credit.

## 4. Beat Re-Roll & Export Pipeline
- Each beat stores `{ id, index, duration_sec, narration, visual_prompt, style_preset, render_mode, model_id, gpu_tier, seed, status, asset_url, cost_usd }`.
- **Single-Beat Re-Roll**: Clicking "Re-Roll Beat" regenerates ONLY that beat (with new seed or upgraded model/GPU), updates its `asset_url` and `cost_usd`, and triggers only the fast CPU FFmpeg stitch pass.
- **Narration & Captions**: Integrated `edge-tts` (free) voiceover generation per beat + word-timed `.srt` caption generation burned in or exported separately.
- **YouTube Monetization Quality Checks**: Built-in pre-export linter flagging consecutive identical camera motions, static stretches >12s without visual change, or missing narration beats ahead of Feb 1, 2027 YPP standards.

## 5. Deliverables to Build Now
1. Full `apps/web` Next.js application:
   - Dashboard with Monthly Modal Credit Meter (`$X.XX / $28.00` cap) & Project List.
   - Studio Timeline Editor (desktop 3-pane + mobile/tablet stacked touch layout): Script-to-Beat generator (using `@google/genai` Gemini API), Motion Ratio slider, Beat Cards with Model/GPU selectors, Google Flow clip dropzone, single-beat Re-Roll button, Pre-Flight Cost Breakdown modal, and Final MP4 + SRT export.
   - API routes (`/api/beats/plan`, `/api/jobs/dispatch`, `/api/jobs/reroll`, `/api/jobs/stitch`, `/api/webhooks/modal`) with spend-cap enforcement.
2. Full `workers/modal` Python package:
   - `download_models.py`: One-time Modal function to download FP8 weights for Wan 2.2, LTX-Video, HunyuanVideo, and Flux.1 Schnell into `/models` Modal Volume.
   - `comfy_worker.py`: Headless ComfyUI runner loading workflow templates from `workers/modal/workflows/*.json`, injecting prompt/seed/resolution/frames, uploading clip to Supabase Storage, and reporting actual GPU seconds + USD cost via webhook.
   - `stitch_worker.py`: CPU Modal function running `edge-tts`, FFmpeg Ken Burns (`zoompan`) on still beats, normalizing FPS/resolution across ComfyUI + Google Flow clips, mixing audio, and rendering final MP4 + SRT.
3. `supabase/migrations/001_init.sql` + `.env.example` + `README.md` with exact setup & deploy commands.