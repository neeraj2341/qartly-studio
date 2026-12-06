import { getRepo } from "@/lib/db";
import { UPLOADS_BUCKET } from "@/lib/db/supabase-repo";
import { requireOwnedProject } from "@/lib/entitlements";
import { HttpError, json, oneOf, readJson, requireString, route } from "@/lib/http";
import type { AssetKind } from "@/lib/types";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

const KINDS: readonly AssetKind[] = ["model", "product", "other"];

/** Step 2: the browser finished the PUT — record the tray photo. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const project = await requireOwnedProject(id);
  const body = await readJson<{ path: string; kind: AssetKind; label?: string; width?: number; height?: number }>(req);
  const path = requireString(body.path, "path");
  const re = new RegExp(`^projects/${project.id}/assets/[0-9a-f-]{36}\.(jpg|png|webp)$`);
  if (!re.test(path)) throw new HttpError(400, "Path does not belong to this project.");
  const repo = getRepo();
  const asset = await repo.createAsset({
    project_id: project.id,
    kind: oneOf(body.kind ?? "other", KINDS, "kind"),
    label: body.label ? String(body.label).slice(0, 80) : null,
    path,
    url: repo.publicUrl(path, UPLOADS_BUCKET),
    width: Number(body.width) || null,
    height: Number(body.height) || null,
  });
  return json({ asset }, 201);
});
