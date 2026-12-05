// Google Flow drop-in validation (shared by the browser dropzone and the API).
import { aspectValue } from "./catalog";
import type { AspectRatio, Fps } from "./types";

export const FLOW_ACCEPTED_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
export const FLOW_MAX_BYTES = 500 * 1024 * 1024;
export const FLOW_ACCEPTED_FPS = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

export interface FlowValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateFlowClip(
  meta: { width: number; height: number; fps: number | null; duration_sec: number; size?: number; type?: string },
  target: { aspect: AspectRatio; fps: Fps; beatDurationSec: number },
): FlowValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!meta.width || !meta.height) errors.push("Could not read video dimensions.");
  else {
    const ratio = meta.width / meta.height;
    const want = aspectValue(target.aspect);
    if (Math.abs(ratio - want) / want > 0.02) {
      errors.push(`Clip is ${meta.width}×${meta.height} (${ratio.toFixed(3)}), but the project is ${target.aspect}. Export from Flow in ${target.aspect}.`);
    }
    if (Math.min(meta.width, meta.height) < 720) errors.push(`Clip is below 720p (${meta.width}×${meta.height}).`);
  }
  if (meta.fps != null) {
    const near = FLOW_ACCEPTED_FPS.some((f) => Math.abs(f - meta.fps!) < 0.6);
    if (!near) errors.push(`Unusual frame rate (${meta.fps.toFixed(2)} fps).`);
    else if (Math.abs(meta.fps - target.fps) > 0.6) warnings.push(`Clip is ~${Math.round(meta.fps)} fps; it will be conformed to ${target.fps} fps.`);
  } else warnings.push("Frame rate could not be measured in the browser; the stitcher will conform it.");
  if (meta.duration_sec + 0.05 < target.beatDurationSec) {
    warnings.push(`Clip (${meta.duration_sec.toFixed(1)}s) is shorter than the beat (${target.beatDurationSec}s); it will be slowed/held.`);
  }
  if (meta.size && meta.size > FLOW_MAX_BYTES) errors.push("File is larger than 500 MB.");
  if (meta.type && !FLOW_ACCEPTED_TYPES.includes(meta.type)) errors.push(`Unsupported file type ${meta.type}. Use MP4, MOV or WebM.`);
  return { ok: errors.length === 0, errors, warnings };
}
