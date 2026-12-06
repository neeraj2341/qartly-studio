// Plain-English labels and per-scene price helpers for the Studio UI (client-safe).
import { applyRenderMode } from "@/lib/motion";
import { estimateBeats, formatUsd } from "@/lib/pricing";
import { hasVisual, usesSourceStill } from "@/lib/source-image";
import type { Beat, BeatStatus, JobStatus, Project, RenderJob } from "@/lib/types";

export type Tone = "neutral" | "info" | "busy" | "good" | "bad" | "warn";

export const TONE_CLASS: Record<Tone, string> = {
  neutral: "bg-ink-700 text-ink-300",
  info: "bg-sky-500/15 text-sky-300",
  busy: "bg-amber-500/15 text-amber-300",
  good: "bg-emerald-500/15 text-emerald-300",
  bad: "bg-rose-500/15 text-rose-300",
  warn: "bg-violet-500/15 text-violet-300",
};

/** What a creator should read for a scene's state. */
export function beatBadge(b: Beat): { label: string; tone: Tone } {
  if (usesSourceStill(b)) return { label: "Ready · your photo", tone: "good" };
  const map: Record<BeatStatus, { label: string; tone: Tone }> = {
    draft: { label: b.asset_path ? "Changed · regenerate" : "Not generated yet", tone: "neutral" },
    queued: { label: "Waiting in line…", tone: "info" },
    rendering: { label: "Generating…", tone: "busy" },
    ready: { label: "Ready", tone: "good" },
    failed: { label: "Didn't work · try again", tone: "bad" },
    awaiting_upload: { label: "Needs your clip", tone: "warn" },
  };
  return map[b.status];
}

export function jobLabel(j: RenderJob, beats: Beat[]): string {
  if (j.kind === "stitch") return "Final video export";
  const n = (beats.find((b) => b.id === j.beat_id)?.index ?? -1) + 1;
  return `${j.kind === "reroll" ? "Retry · " : ""}Scene ${n > 0 ? n : "?"}`;
}

export function jobBadge(s: JobStatus): { label: string; tone: Tone } {
  const map: Record<JobStatus, { label: string; tone: Tone }> = {
    queued: { label: "Waiting", tone: "info" },
    submitted: { label: "Waiting", tone: "info" },
    running: { label: "In progress", tone: "busy" },
    succeeded: { label: "Done", tone: "good" },
    failed: { label: "Failed", tone: "bad" },
    cancelled: { label: "Cancelled", tone: "neutral" },
  };
  return map[s];
}

export const isBusy = (b: Beat) => b.status === "queued" || b.status === "rendering";

/** Beats that still need a GPU render (excludes Flow uploads and uploaded-photo stills). */
export function beatsToGenerate(beats: Beat[]): Beat[] {
  return beats.filter((b) => !hasVisual(b) && !isBusy(b) && b.model_id !== "google_flow");
}

/** Warm per-render price of a scene in each mode, for the Still / AI Motion toggle. */
export function modePrices(beat: Beat, project: Project): { still: number; motion: number } {
  const still = applyRenderMode(beat, "still_ken_burns", project);
  const motion = beat.render_mode === "ai_motion" ? beat : applyRenderMode(beat, "ai_motion", project);
  return {
    still: usesSourceStill(still) ? 0 : estimateBeats([still], project).lines[0]?.render_usd ?? 0,
    motion: estimateBeats([motion], project).lines[0]?.render_usd ?? 0,
  };
}

export const priceLabel = (usd: number) => (usd === 0 ? "$0" : `~${formatUsd(usd, usd < 0.01 ? 3 : 2)}`);

/** Signed Supabase URLs accept `download=` to force a file download with a friendly name. */
export function downloadHref(url: string, filename: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(filename)}`;
}

export function fileSlug(title: string): string {
  // Keep non-Latin titles (हिन्दी, 日本語…) readable in file names.
  return title.trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 60) || "qartly-video";
}

export const DURATION_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 45, 60];

/** Credits a dry-run says an action needs, vs. the wallet (from the job routes). */
export interface CreditQuote {
  needed: number;
  balance: number | null;
  enforced: boolean;
  founder: boolean;
}
