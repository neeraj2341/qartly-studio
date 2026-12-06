import { FORMAT_INFO } from "../catalog";
import { DEFAULT_PER_VIDEO_CAP_USD } from "../pricing";
import { fitTier } from "../motion";
import type { Project } from "../types";
import type { NewProject } from "./repo";

export function projectDefaults(input: NewProject): Omit<Project, "id" | "created_at" | "updated_at" | "final_video_url" | "final_srt_url"> {
  const format = input.format ?? "documentary";
  const info = FORMAT_INFO[format];
  const motionModel = input.default_motion_model ?? info.defaultMotionModel;
  return {
    title: input.title,
    format,
    aspect_ratio: input.aspect_ratio ?? info.defaultAspect,
    resolution: input.resolution ?? "1080p",
    fps: input.fps ?? info.defaultFps,
    motion_ratio: input.motion_ratio ?? 0.3,
    per_video_cap_usd: input.per_video_cap_usd ?? DEFAULT_PER_VIDEO_CAP_USD,
    default_motion_model: motionModel,
    default_motion_gpu: input.default_motion_gpu ?? fitTier(motionModel, "L4"),
    default_still_gpu: input.default_still_gpu ?? "L4",
    style_preset: input.style_preset ?? info.defaultStyle,
    voice: input.voice ?? "en-US-AndrewNeural",
    burn_captions: input.burn_captions ?? true,
    language: input.language ?? "en",
    account_id: input.account_id ?? null,
    script: input.script ?? "",
    status: input.status ?? "draft",
    final_video_path: null,
    final_srt_path: null,
    final_duration_sec: null,
  };
}
