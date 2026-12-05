// Motion Ratio engine: decides which beats get real AI motion vs. a Ken Burns still.
import { cheapestTierFor, MODEL_PROFILES, tierSupportsModel } from "./pricing";
import type { Beat, GpuTier, ModelId, Project, RenderMode } from "./types";

type BeatLike = Pick<Beat, "index" | "render_mode" | "model_id" | "gpu_tier" | "locked" | "motion_priority" | "duration_sec">;

/** Pick a tier that can run the model, preferring `preferred` when it fits. */
export function fitTier(model: ModelId, preferred: GpuTier): GpuTier {
  if (MODEL_PROFILES[model].kind === "external") return "CPU";
  if (tierSupportsModel(preferred, model)) return preferred;
  const rec = MODEL_PROFILES[model].recommendedTier;
  return tierSupportsModel(rec, model) ? rec : cheapestTierFor(model);
}

/** Returns model/tier for a beat switched into `mode`, keeping user choices when valid. */
export function applyRenderMode<T extends BeatLike>(beat: T, mode: RenderMode, project: Project): T {
  if (mode === "still_ken_burns") {
    return { ...beat, render_mode: mode, model_id: "flux_schnell", gpu_tier: fitTier("flux_schnell", project.default_still_gpu) };
  }
  const model: ModelId = beat.model_id === "flux_schnell" ? project.default_motion_model : beat.model_id;
  const preferred = beat.render_mode === "ai_motion" ? beat.gpu_tier : project.default_motion_gpu;
  return { ...beat, render_mode: mode, model_id: model, gpu_tier: fitTier(model, preferred) };
}

/**
 * Re-balances unlocked beats so ~motion_ratio of the timeline is ai_motion.
 * Locked beats and Google Flow drop-ins keep their mode and count toward the ratio.
 * Selection favours the opening hook and the planner's motion_priority, while
 * avoiding long runs of adjacent motion beats so motion is spread across the video.
 */
export function assignRenderModes<T extends BeatLike>(beats: T[], ratio: number, project: Project): T[] {
  const n = beats.length;
  if (n === 0) return beats;
  const clamped = Math.min(1, Math.max(0, ratio));
  const fixed = beats.filter((b) => b.locked || b.model_id === "google_flow");
  const fixedMotion = fixed.filter((b) => b.render_mode === "ai_motion").length;
  const flexible = beats.filter((b) => !(b.locked || b.model_id === "google_flow"));
  const target = Math.max(0, Math.min(flexible.length, Math.round(n * clamped) - fixedMotion));

  const chosen = new Set<number>();
  const scored = flexible.map((b) => ({
    index: b.index,
    score: b.motion_priority + (b.index === 0 ? 0.35 : 0) + (b.duration_sec <= 6 ? 0.05 : 0),
  }));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);

  // Greedy pass with a spacing penalty, then fill any remainder.
  for (const s of scored) {
    if (chosen.size >= target) break;
    const crowded = chosen.has(s.index - 1) && chosen.has(s.index - 2);
    if (!crowded) chosen.add(s.index);
  }
  for (const s of scored) {
    if (chosen.size >= target) break;
    chosen.add(s.index);
  }

  return beats.map((b) => {
    if (b.locked || b.model_id === "google_flow") return b;
    const mode: RenderMode = chosen.has(b.index) ? "ai_motion" : "still_ken_burns";
    if (mode === b.render_mode && (mode === "ai_motion" ? b.model_id !== "flux_schnell" : b.model_id === "flux_schnell")) return b;
    return applyRenderMode(b, mode, project);
  });
}

export function actualMotionRatio(beats: Pick<Beat, "render_mode" | "duration_sec">[]): { byCount: number; byTime: number } {
  if (!beats.length) return { byCount: 0, byTime: 0 };
  const motion = beats.filter((b) => b.render_mode === "ai_motion");
  const total = beats.reduce((s, b) => s + b.duration_sec, 0) || 1;
  return {
    byCount: motion.length / beats.length,
    byTime: motion.reduce((s, b) => s + b.duration_sec, 0) / total,
  };
}
