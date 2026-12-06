// Pre-flight cost engine. Every GPU dispatch is priced here BEFORE it is sent to Modal.
// The same rates are mirrored in workers/modal/common.py (which reports actual cost).
import { outputDims } from "./catalog";
import { usesImageToVideo, usesSourceStill } from "./source-image";
import type { AspectRatio, Beat, GpuOnlyTier, GpuTier, ModelId, Project } from "./types";

/** Modal on-demand USD per second (per core-second for CPU). */
export const GPU_RATES: Record<GpuTier, number> = {
  L4: 0.000206,
  A10: 0.000275,
  A100_40GB: 0.000608,
  A100_80GB: 0.000747,
  H100: 0.001192,
  CPU: 0.0000131,
};

export const GPU_LABELS: Record<GpuTier, string> = {
  L4: "L4 · 24GB",
  A10: "A10 · 24GB",
  A100_40GB: "A100 · 40GB",
  A100_80GB: "A100 · 80GB",
  H100: "H100 · 80GB",
  CPU: "CPU",
};

export const GPU_VRAM_GB: Record<GpuOnlyTier, number> = {
  L4: 24,
  A10: 24,
  A100_40GB: 40,
  A100_80GB: 80,
  H100: 80,
};

/** Relative wall-clock slowdown vs H100 for diffusion workloads (empirical, conservative). */
export const GPU_SLOWDOWN: Record<GpuOnlyTier, number> = {
  H100: 1.0,
  A100_80GB: 1.7,
  A100_40GB: 1.8,
  A10: 4.0,
  L4: 4.5,
};

export const MONTHLY_CREDIT_USD = 30.0;
export const MONTHLY_GPU_CAP_USD = 28.0;
export const DEFAULT_PER_VIDEO_CAP_USD = 2.5;
export const SCALEDOWN_WINDOW_SEC = 20;
export const COMFY_BOOT_SEC = 25;
export const STITCH_CPU_CORES = 2;

export interface ModelProfile {
  id: ModelId;
  label: string;
  kind: "video" | "image" | "external";
  description: string;
  minVramGb: number;
  recommendedTier: GpuTier;
  /** H100 GPU-seconds per output second of video at native res. */
  refSecPerOutputSec: number;
  /** H100 GPU-seconds per megapixel for images. */
  refSecPerMegapixel: number;
  /** Seconds to load weights into VRAM on a cold container. */
  loadSec: number;
  /** Longest clip a single generation produces; longer beats are slowed / held by the stitcher. */
  maxClipSec: number;
  nativeFps: number;
  /** Frame count must be (multiple * k + 1). */
  frameMultiple: number;
  /** Native generation size for 16:9 (swapped for 9:16). */
  nativeDims16x9: [number, number];
}

export const MODEL_PROFILES: Record<ModelId, ModelProfile> = {
  flux_schnell: {
    id: "flux_schnell",
    label: "Flux.1 Schnell (stills)",
    kind: "image",
    description: "4-step FP8 still images for Ken Burns beats.",
    minVramGb: 16,
    recommendedTier: "L4",
    refSecPerOutputSec: 0,
    refSecPerMegapixel: 1.4,
    loadSec: 20,
    maxClipSec: Infinity,
    nativeFps: 0,
    frameMultiple: 1,
    nativeDims16x9: [1920, 1088],
  },
  ltx_video: {
    id: "ltx_video",
    label: "LTX-Video 2B",
    kind: "video",
    description: "Fast / low-VRAM drafts & general motion.",
    minVramGb: 16,
    recommendedTier: "L4",
    refSecPerOutputSec: 3,
    refSecPerMegapixel: 0,
    loadSec: 20,
    // LTX 2B holds shape for ~4 s; longer clips melt/zoom/blur in the back half (seen at 3–5 s
    // of a 5.7 s clip). The stitcher slows a clip up to 1.5x, so 4 s still covers 6 s beats.
    maxClipSec: 4,
    nativeFps: 24,
    frameMultiple: 8,
    nativeDims16x9: [1280, 704],
  },
  wan2_2: {
    id: "wan2_2",
    label: "Wan 2.2 14B FP8",
    kind: "video",
    description: "High-consistency hero shots (MoE high/low noise).",
    minVramGb: 40,
    recommendedTier: "A100_80GB",
    refSecPerOutputSec: 70,
    refSecPerMegapixel: 0,
    loadSec: 90,
    maxClipSec: 5,
    nativeFps: 16,
    frameMultiple: 4,
    nativeDims16x9: [1280, 720],
  },
  hunyuan_video: {
    id: "hunyuan_video",
    label: "HunyuanVideo FP8",
    kind: "video",
    description: "Cinematic b-roll.",
    minVramGb: 40,
    recommendedTier: "A100_40GB",
    refSecPerOutputSec: 40,
    refSecPerMegapixel: 0,
    loadSec: 70,
    maxClipSec: 5,
    nativeFps: 24,
    frameMultiple: 4,
    nativeDims16x9: [960, 544],
  },
  google_flow: {
    id: "google_flow",
    label: "Google Flow (upload)",
    kind: "external",
    description: "Drop in a clip exported from Google Flow. No GPU cost.",
    minVramGb: 0,
    recommendedTier: "CPU",
    refSecPerOutputSec: 0,
    refSecPerMegapixel: 0,
    loadSec: 0,
    maxClipSec: Infinity,
    nativeFps: 0,
    frameMultiple: 1,
    nativeDims16x9: [1920, 1080],
  },
};

export function isGpuTier(t: GpuTier): t is GpuOnlyTier {
  return t !== "CPU";
}

/** Still beats always render through Flux; motion beats use their chosen video model. */
export function effectiveModel(beat: Pick<Beat, "render_mode" | "model_id">): ModelId {
  if (beat.render_mode === "still_ken_burns") return "flux_schnell";
  return beat.model_id === "flux_schnell" ? "ltx_video" : beat.model_id;
}

export function tierSupportsModel(tier: GpuTier, model: ModelId): boolean {
  const p = MODEL_PROFILES[model];
  if (p.kind === "external") return true;
  if (!isGpuTier(tier)) return false;
  return GPU_VRAM_GB[tier] >= p.minVramGb;
}

/** Cheapest tier able to run the model (used when auto-correcting selections). */
export function cheapestTierFor(model: ModelId): GpuTier {
  const p = MODEL_PROFILES[model];
  if (p.kind === "external") return "CPU";
  const tiers: GpuOnlyTier[] = ["L4", "A10", "A100_40GB", "A100_80GB", "H100"];
  return tiers.find((t) => GPU_VRAM_GB[t] >= p.minVramGb) ?? "H100";
}

export function nativeDims(model: ModelId, aspect: AspectRatio, project?: Pick<Project, "resolution">) {
  if (model === "flux_schnell" && project) {
    // Stills render at output resolution (rounded to /16) for crisp Ken Burns crops.
    const o = outputDims(aspect, project.resolution);
    const r16 = (n: number) => Math.ceil(n / 16) * 16;
    return { width: r16(o.width), height: r16(o.height) };
  }
  const [w, h] = MODEL_PROFILES[model].nativeDims16x9;
  return aspect === "16:9" ? { width: w, height: h } : { width: h, height: w };
}

/** Seconds of footage the model actually generates for a beat. */
export function clipSeconds(model: ModelId, durationSec: number): number {
  const p = MODEL_PROFILES[model];
  return Math.max(1, Math.min(durationSec, p.maxClipSec));
}

/** Frame count aligned to the model's (multiple*k + 1) requirement. */
export function frameCount(model: ModelId, durationSec: number): number {
  const p = MODEL_PROFILES[model];
  if (p.kind !== "video") return 1;
  const raw = Math.round(clipSeconds(model, durationSec) * p.nativeFps);
  const k = Math.max(1, Math.round((raw - 1) / p.frameMultiple));
  return k * p.frameMultiple + 1;
}

const round4 = (n: number) => Math.round(n * 10000) / 10000;

export interface BeatEstimateLine {
  beat_id: string;
  index: number;
  render_mode: Beat["render_mode"];
  model_id: ModelId;
  gpu_tier: GpuTier;
  clip_sec: number;
  gpu_seconds: number;
  render_usd: number;
  cold_start_usd: number;
  usd: number;
  blocking: string[];
  notes: string[];
}

export interface StitchEstimate {
  cpu_cores: number;
  wall_seconds: number;
  core_seconds: number;
  usd: number;
}

export interface CapCheck {
  per_video_cap_usd: number;
  project_spent_usd: number;
  monthly_spent_usd: number;
  monthly_cap_usd: number;
  monthly_credit_usd: number;
  allowed: boolean;
  reasons: string[];
}

export interface PlanEstimate {
  lines: BeatEstimateLine[];
  gpu_usd: number;
  stitch: StitchEstimate | null;
  total_usd: number;
  total_gpu_seconds: number;
  blocking: string[];
  caps?: CapCheck;
}

/** Per-render (warm container) GPU seconds for a beat. */
export function beatGpuSeconds(beat: Beat, project: Project): number {
  const model = effectiveModel(beat);
  const p = MODEL_PROFILES[model];
  if (p.kind === "external" || !isGpuTier(beat.gpu_tier)) return 0;
  const slow = GPU_SLOWDOWN[beat.gpu_tier];
  const overhead = 4; // prompt queueing, VAE decode, encode & upload
  if (p.kind === "image") {
    const { width, height } = nativeDims(model, project.aspect_ratio, project);
    const mp = (width * height) / 1_000_000;
    return (p.refSecPerMegapixel * mp) * slow + overhead;
  }
  return p.refSecPerOutputSec * clipSeconds(model, beat.duration_sec) * slow + overhead;
}

export function estimateStitch(beats: Beat[], project: Project): StitchEstimate {
  const total = beats.reduce((s, b) => s + b.duration_sec, 0);
  const resFactor = project.resolution === "1080p" ? 1.0 : 0.55;
  const captions = project.burn_captions ? 1.25 : 1.0;
  // Per-beat TTS + Ken Burns + normalize, then concat + final encode (x264 'veryfast').
  const wall = 20 + beats.length * 2.5 + total * 0.9 * resFactor * captions;
  const coreSeconds = wall * STITCH_CPU_CORES;
  return {
    cpu_cores: STITCH_CPU_CORES,
    wall_seconds: Math.round(wall),
    core_seconds: Math.round(coreSeconds),
    usd: round4(coreSeconds * GPU_RATES.CPU),
  };
}

/**
 * Prices a batch of beats. Cold starts are charged once per GPU tier (ComfyUI boot +
 * idle scaledown window) and once per (tier, model) weight load, attributed to the
 * first beat of that group — dispatch sends beats in the same grouped order.
 */
export function estimateBeats(beats: Beat[], project: Project, opts: { includeStitch?: boolean; allBeats?: Beat[] } = {}): PlanEstimate {
  const ordered = orderForDispatch(beats);
  const seenTier = new Set<GpuTier>();
  const seenModel = new Set<string>();
  const lines: BeatEstimateLine[] = [];
  const blocking: string[] = [];

  for (const beat of ordered) {
    const model = effectiveModel(beat);
    const p = MODEL_PROFILES[model];
    const notes: string[] = [];
    const lineBlocking: string[] = [];
    let cold = 0;

    if (p.kind === "external") {
      if (!beat.asset_path) lineBlocking.push(`Beat ${beat.index + 1}: Google Flow clip not uploaded yet.`);
      lines.push({
        beat_id: beat.id, index: beat.index, render_mode: beat.render_mode, model_id: model, gpu_tier: "CPU",
        clip_sec: beat.duration_sec, gpu_seconds: 0, render_usd: 0, cold_start_usd: 0, usd: 0,
        blocking: lineBlocking, notes: ["External clip — $0 GPU"],
      });
      blocking.push(...lineBlocking);
      continue;
    }

    if (usesSourceStill(beat)) {
      lines.push({
        beat_id: beat.id, index: beat.index, render_mode: beat.render_mode, model_id: model, gpu_tier: "CPU",
        clip_sec: beat.duration_sec, gpu_seconds: 0, render_usd: 0, cold_start_usd: 0, usd: 0,
        blocking: [], notes: ["Uploaded image — $0 GPU (pan/zoom in the CPU stitch)"],
      });
      continue;
    }
    if (beat.render_mode === "ai_motion" && beat.source_image_url) {
      notes.push(usesImageToVideo(beat) ? "Image-to-video from the uploaded image" : `${p.label} ignores the uploaded image (image-to-video needs LTX-Video)`);
    }

    if (!isGpuTier(beat.gpu_tier)) {
      lineBlocking.push(`Beat ${beat.index + 1}: ${p.label} needs a GPU tier, not CPU.`);
    } else if (!tierSupportsModel(beat.gpu_tier, model)) {
      lineBlocking.push(
        `Beat ${beat.index + 1}: ${p.label} needs ≥${p.minVramGb}GB VRAM; ${GPU_LABELS[beat.gpu_tier]} is too small (try ${cheapestTierFor(model)}).`,
      );
    }

    const tier = beat.gpu_tier;
    const rate = GPU_RATES[tier];
    if (isGpuTier(tier)) {
      if (!seenTier.has(tier)) {
        seenTier.add(tier);
        cold += COMFY_BOOT_SEC + SCALEDOWN_WINDOW_SEC;
        notes.push(`Container cold start + ${SCALEDOWN_WINDOW_SEC}s scaledown`);
      }
      const key = `${tier}:${model}`;
      if (!seenModel.has(key)) {
        seenModel.add(key);
        cold += p.loadSec;
        notes.push(`Loads ${p.label} weights (${p.loadSec}s)`);
      }
    }
    if (p.kind === "video" && beat.duration_sec > p.maxClipSec) {
      notes.push(`Generates ${p.maxClipSec}s; stitcher slows/holds to ${beat.duration_sec}s`);
    }

    const gpuSeconds = beatGpuSeconds(beat, project);
    const renderUsd = gpuSeconds * rate;
    const coldUsd = cold * rate;
    lines.push({
      beat_id: beat.id,
      index: beat.index,
      render_mode: beat.render_mode,
      model_id: model,
      gpu_tier: tier,
      clip_sec: p.kind === "video" ? clipSeconds(model, beat.duration_sec) : beat.duration_sec,
      gpu_seconds: Math.round(gpuSeconds + cold),
      render_usd: round4(renderUsd),
      cold_start_usd: round4(coldUsd),
      usd: round4(renderUsd + coldUsd),
      blocking: lineBlocking,
      notes,
    });
    blocking.push(...lineBlocking);
  }

  lines.sort((a, b) => a.index - b.index);
  const gpuUsd = round4(lines.reduce((s, l) => s + l.usd, 0));
  const stitch = opts.includeStitch ? estimateStitch(opts.allBeats ?? beats, project) : null;
  return {
    lines,
    gpu_usd: gpuUsd,
    stitch,
    total_usd: round4(gpuUsd + (stitch?.usd ?? 0)),
    total_gpu_seconds: lines.reduce((s, l) => s + l.gpu_seconds, 0),
    blocking,
  };
}

/** Group by tier, then model, then timeline order — minimizes cold starts & weight swaps. */
export function orderForDispatch<T extends Pick<Beat, "gpu_tier" | "render_mode" | "model_id" | "index">>(beats: T[]): T[] {
  const tierOrder: GpuTier[] = ["L4", "A10", "A100_40GB", "A100_80GB", "H100", "CPU"];
  return [...beats].sort((a, b) => {
    const t = tierOrder.indexOf(a.gpu_tier) - tierOrder.indexOf(b.gpu_tier);
    if (t !== 0) return t;
    const m = effectiveModel(a).localeCompare(effectiveModel(b));
    if (m !== 0) return m;
    return a.index - b.index;
  });
}

export function formatUsd(n: number, digits = 2): string {
  if (n > 0 && n < 0.01 && digits <= 2) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(digits)}`;
}
