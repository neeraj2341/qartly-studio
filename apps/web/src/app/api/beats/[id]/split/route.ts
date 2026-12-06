import { getRepo, type BeatDraft } from "@/lib/db";
import { requireOwnedBeat } from "@/lib/entitlements";
import { HttpError, json, route } from "@/lib/http";
import { loadBundle, newSeed } from "@/lib/services";
import type { Beat } from "@/lib/types";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Splits narration into n parts at sentence (or word) boundaries, roughly equal length. */
function splitNarration(text: string, n: number): string[] {
  const units = text.split(/(?<=[.!?…。！？।])\s*/).filter(Boolean);
  const pieces = units.length >= n ? units : text.split(/\s+/).filter(Boolean);
  const joiner = /[。！？]/.test(text) ? "" : " ";
  if (pieces.length < n) return [text, ...Array(n - 1).fill("")];
  const target = text.length / n;
  const out: string[] = [];
  let buf: string[] = [];
  for (const p of pieces) {
    buf.push(p);
    if (out.length < n - 1 && buf.join(joiner).length >= target) {
      out.push(buf.join(joiner));
      buf = [];
    }
  }
  out.push(buf.join(joiner));
  while (out.length < n) out.push("");
  return out.map((s) => s.trim());
}

const toDraft = (b: Beat): BeatDraft => {
  const { id: _id, project_id: _p, created_at: _c, updated_at: _u, asset_url: _a, ...rest } = b;
  return rest;
};

/**
 * One scene with several tray photos → one $0 photo scene per photo (smooth pan/zoom in the
 * export, no GPU). Narration is divided at sentence boundaries; total length is kept.
 */
export const POST = route(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const beat = await requireOwnedBeat(id);
  if (beat.asset_ids.length < 2) throw new HttpError(400, "Assign two or more photos to this scene first.");
  const repo = getRepo();
  const all = await repo.listBeats(beat.project_id);
  if (all.some((b) => b.status === "queued" || b.status === "rendering")) throw new HttpError(409, "Scenes are rendering — wait for them to finish.");
  const tray = await repo.listAssets(beat.project_id);
  const photos = beat.asset_ids.map((aid) => tray.find((a) => a.id === aid)).filter((a): a is NonNullable<typeof a> => !!a);
  if (photos.length < 2) throw new HttpError(400, "Those photos are no longer in the tray.");

  const parts = splitNarration(beat.narration, photos.length);
  const per = Math.max(1.5, Math.round((beat.duration_sec / photos.length) * 10) / 10);
  const motions = ["zoom_in", "pan_right", "zoom_out", "pan_left"] as const;
  const subs: BeatDraft[] = photos.map((a, k) => ({
    ...toDraft(beat),
    narration: parts[k],
    duration_sec: per,
    camera_motion: motions[k % motions.length],
    render_mode: "still_ken_burns",
    model_id: "flux_schnell",
    gpu_tier: "L4",
    seed: newSeed(),
    status: "ready",
    asset_path: null,
    cost_usd: 0,
    locked: true,
    error: null,
    flow_meta: null,
    source_image_url: a.url,
    asset_ids: [a.id],
    index: 0,
  }));

  const drafts: BeatDraft[] = [];
  for (const b of all) {
    if (b.id === beat.id) drafts.push(...subs);
    else drafts.push(toDraft(b));
  }
  await repo.replaceBeats(beat.project_id, drafts.map((d, index) => ({ ...d, index })));
  return json(await loadBundle(beat.project_id));
});
