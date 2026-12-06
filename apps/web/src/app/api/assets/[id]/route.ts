import { getRepo } from "@/lib/db";
import { UPLOADS_BUCKET } from "@/lib/db/supabase-repo";
import { requireOwnedProject } from "@/lib/entitlements";
import { HttpError, json, oneOf, readJson, route } from "@/lib/http";
import { usesSourceStill } from "@/lib/source-image";
import type { AssetKind } from "@/lib/types";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

async function requireAsset(id: string) {
  const asset = await getRepo().getAsset(id);
  if (!asset) throw new HttpError(404, "Photo not found");
  await requireOwnedProject(asset.project_id);
  return asset;
}

/** Re-tag a tray photo (model / product / other) or rename it. */
export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const asset = await requireAsset(id);
  const body = await readJson<{ kind?: AssetKind; label?: string }>(req);
  const kind = body.kind ? oneOf(body.kind, ["model", "product", "other"] as const, "kind") : asset.kind;
  const label = body.label !== undefined ? String(body.label).slice(0, 80) || null : asset.label;
  return json({ asset: await getRepo().updateAsset(asset.id, { kind, label }) });
});

/** Removes a tray photo, unassigns it from scenes and deletes the file. */
export const DELETE = route(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const asset = await requireAsset(id);
  const repo = getRepo();
  for (const b of await repo.listBeats(asset.project_id)) {
    if (b.status === "queued" || b.status === "rendering") {
      if (b.asset_ids.includes(asset.id) || b.source_image_url === asset.url) throw new HttpError(409, "A scene using this photo is rendering — try again when it finishes.");
      continue;
    }
    const usesFile = b.source_image_url === asset.url;
    if (!b.asset_ids.includes(asset.id) && !usesFile) continue;
    await repo.updateBeat(b.id, {
      asset_ids: b.asset_ids.filter((x) => x !== asset.id),
      // The still's photo is going away: it needs a new photo or a render again.
      ...(usesFile ? { source_image_url: null, ...(usesSourceStill(b) ? { status: "draft" as const } : {}) } : {}),
    });
  }
  await repo.deleteAsset(asset.id);
  await repo.removeObjects([asset.path], UPLOADS_BUCKET);
  return json({ ok: true });
});
