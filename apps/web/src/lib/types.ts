// Core domain types shared by the UI, API routes and the cost engine.

export const FORMATS = ["documentary", "2d_anime", "3d_stylized", "explainer", "shorts"] as const;
export type VideoFormat = (typeof FORMATS)[number];

export const ASPECT_RATIOS = ["16:9", "9:16"] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

export const RESOLUTIONS = ["1080p", "720p"] as const;
export type ResolutionTier = (typeof RESOLUTIONS)[number];

export const FPS_OPTIONS = [24, 30] as const;
export type Fps = (typeof FPS_OPTIONS)[number];

export const RENDER_MODES = ["still_ken_burns", "ai_motion"] as const;
export type RenderMode = (typeof RENDER_MODES)[number];

export const MODEL_IDS = ["ltx_video", "wan2_2", "hunyuan_video", "flux_schnell", "google_flow"] as const;
export type ModelId = (typeof MODEL_IDS)[number];

export const MOTION_MODEL_IDS = ["ltx_video", "wan2_2", "hunyuan_video", "google_flow"] as const;
export type MotionModelId = (typeof MOTION_MODEL_IDS)[number];

export const GPU_TIERS = ["L4", "A10", "A100_40GB", "A100_80GB", "H100", "CPU"] as const;
export type GpuTier = (typeof GPU_TIERS)[number];
export type GpuOnlyTier = Exclude<GpuTier, "CPU">;

export const CAMERA_MOTIONS = ["zoom_in", "zoom_out", "pan_left", "pan_right", "pan_up", "pan_down", "static"] as const;
export type CameraMotion = (typeof CAMERA_MOTIONS)[number];

export const BEAT_STATUSES = ["draft", "queued", "rendering", "ready", "failed", "awaiting_upload"] as const;
export type BeatStatus = (typeof BEAT_STATUSES)[number];

export type ProjectStatus = "draft" | "planned" | "rendering" | "stitching" | "exported" | "failed";

export interface Beat {
  id: string;
  project_id: string;
  index: number;
  duration_sec: number;
  narration: string;
  visual_prompt: string;
  style_preset: string;
  camera_motion: CameraMotion;
  render_mode: RenderMode;
  model_id: ModelId;
  gpu_tier: GpuTier;
  seed: number;
  status: BeatStatus;
  /** Storage path inside the qartly-renders bucket (source of truth). */
  asset_path: string | null;
  /** Short-lived signed URL, derived from asset_path when read. */
  asset_url: string | null;
  cost_usd: number;
  /** When true, the motion-ratio engine will not flip this beat's render mode. */
  locked: boolean;
  /** 0..1, how much this beat benefits from real motion (from the planner). */
  motion_priority: number;
  error: string | null;
  flow_meta: FlowClipMeta | null;
  /**
   * Optional uploaded image (public URL in the qartly-uploads bucket).
   * Still beats use it directly (smooth pan/zoom, no Flux render); LTX-Video
   * motion beats use it as the first frame (image-to-video).
   */
  source_image_url: string | null;
  /** Narration language override for this beat (null → project language). */
  language: string | null;
  /** Asset-tray images assigned to this beat (model / product photos). */
  asset_ids: string[];
  created_at: string;
  updated_at: string;
}

export type AssetKind = "model" | "product" | "other";

export interface ProjectAsset {
  id: string;
  project_id: string;
  kind: AssetKind;
  label: string | null;
  path: string;
  url: string;
  width: number | null;
  height: number | null;
  created_at: string;
}

export interface FlowClipMeta {
  filename: string;
  width: number;
  height: number;
  fps: number | null;
  duration_sec: number;
}

export interface Project {
  id: string;
  title: string;
  format: VideoFormat;
  aspect_ratio: AspectRatio;
  resolution: ResolutionTier;
  fps: Fps;
  motion_ratio: number;
  per_video_cap_usd: number;
  default_motion_model: MotionModelId;
  default_motion_gpu: GpuTier;
  default_still_gpu: GpuTier;
  style_preset: string;
  voice: string;
  burn_captions: boolean;
  /** Narration / script language (ISO 639-1, see lib/i18n.ts). */
  language: string;
  /** Owning account (null for legacy single-user projects). */
  account_id: string | null;
  script: string;
  status: ProjectStatus;
  final_video_path: string | null;
  final_srt_path: string | null;
  final_video_url: string | null;
  final_srt_url: string | null;
  final_duration_sec: number | null;
  created_at: string;
  updated_at: string;
}

export interface ProjectSummary extends Project {
  beat_count: number;
  total_duration_sec: number;
  spent_usd: number;
}

export type JobKind = "beat" | "reroll" | "stitch";
export type JobStatus = "queued" | "submitted" | "running" | "succeeded" | "failed" | "cancelled";

export interface RenderJob {
  id: string;
  project_id: string;
  beat_id: string | null;
  kind: JobKind;
  model_id: ModelId | null;
  gpu_tier: GpuTier;
  status: JobStatus;
  estimated_usd: number;
  actual_usd: number | null;
  gpu_seconds: number | null;
  modal_call_id: string | null;
  error: string | null;
  /** Account charged for this job and the credits debited (refunded on failure). */
  account_id?: string | null;
  credits?: number;
  created_at: string;
  completed_at: string | null;
}

export type LedgerKind = "reserve" | "settle" | "release" | "adjust";

export interface LedgerEntry {
  id: string;
  month: string; // YYYY-MM-01
  project_id: string | null;
  job_id: string | null;
  kind: LedgerKind;
  amount_usd: number;
  note: string | null;
  created_at: string;
}

export interface SpendSnapshot {
  month: string;
  monthly_spent_usd: number;
  monthly_cap_usd: number;
  monthly_credit_usd: number;
  project_spent_usd?: number;
}

export interface ProjectBundle {
  project: Project;
  beats: Beat[];
  jobs: RenderJob[];
  spend: SpendSnapshot;
  modal_configured: boolean;
  storage_mode: "supabase" | "memory";
  assets: ProjectAsset[];
}
