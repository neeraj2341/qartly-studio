import "server-only";
import { HttpError } from "./http";

export interface RenderPayload {
  kind: "render";
  job_id: string;
  job_kind: "beat" | "reroll";
  project_id: string;
  beat_id: string;
  model_id: string;
  gpu_tier: string;
  prompt: string;
  negative_prompt: string;
  seed: number;
  width: number;
  height: number;
  frames: number;
  fps: number;
  /** Public URL of the beat's uploaded image → LTXVImgToVideo (image-to-video). */
  source_image_url?: string;
  /** LTXVImgToVideo strength (0–1). */
  i2v_strength?: number;
  output_path: string;
  bucket: string;
  webhook_url: string;
}

export interface StitchBeatPayload {
  index: number;
  duration_sec: number;
  narration: string;
  render_mode: string;
  camera_motion: string;
  asset_url: string;
  asset_kind: "image" | "video";
  /** "upload" → asset_url is the user's source image (smooth pan/zoom + blurred fill). */
  source: string;
  /** edge-tts voice for this beat (per-beat language); falls back to the job voice. */
  voice?: string;
}

export interface StitchPayload {
  kind: "stitch";
  job_id: string;
  project_id: string;
  width: number;
  height: number;
  fps: number;
  voice: string;
  burn_captions: boolean;
  /** Caption font able to render the language's script (Noto family in the stitch image). */
  caption_font?: string;
  /** ja / zh captions are built from characters, not space-separated words. */
  caption_no_spaces?: boolean;
  beats: StitchBeatPayload[];
  output_video_path: string;
  output_srt_path: string;
  bucket: string;
  webhook_url: string;
}

export function isModalConfigured(): boolean {
  return Boolean(process.env.MODAL_SUBMIT_URL && process.env.MODAL_DISPATCH_TOKEN);
}

export function webhookUrl(): string {
  const base = process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL;
  if (!base) throw new HttpError(503, "APP_BASE_URL is not set — Modal cannot call back to /api/webhooks/modal.");
  return `${base.replace(/\/$/, "")}/api/webhooks/modal`;
}

/** Sends a job to the Modal `submit` web endpoint, which spawns the GPU/CPU worker. */
export async function submitToModal(payload: RenderPayload | StitchPayload): Promise<{ call_id: string }> {
  const url = process.env.MODAL_SUBMIT_URL;
  const token = process.env.MODAL_DISPATCH_TOKEN;
  if (!url || !token) throw new HttpError(503, "Modal is not configured (MODAL_SUBMIT_URL / MODAL_DISPATCH_TOKEN).");
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) throw new HttpError(502, `Modal submit failed (${res.status}): ${text.slice(0, 500)}`);
  const data = JSON.parse(text) as { call_id?: string };
  if (!data.call_id) throw new HttpError(502, "Modal submit returned no call_id");
  return { call_id: data.call_id };
}
