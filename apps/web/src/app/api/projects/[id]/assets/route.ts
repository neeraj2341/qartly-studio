import { randomUUID } from "node:crypto";
import { outputDims } from "@/lib/catalog";
import { getRepo } from "@/lib/db";
import { UPLOADS_BUCKET } from "@/lib/db/supabase-repo";
import { requireOwnedProject } from "@/lib/entitlements";
import { HttpError, json, readJson, route } from "@/lib/http";
import { sourceImageExt, validateSourceImage } from "@/lib/source-image";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

const MAX_ASSETS = 40;

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  await requireOwnedProject(id);
  return json({ assets: await getRepo().listAssets(id) });
});

/** Step 1 of an asset-tray upload (model / product photos): validate, return a signed PUT URL. */
export const POST = route(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const project = await requireOwnedProject(id);
  const body = await readJson<{ type: string; size: number; width: number; height: number }>(req);
  if ((await getRepo().listAssets(id)).length >= MAX_ASSETS) throw new HttpError(400, `The tray holds up to ${MAX_ASSETS} photos — remove some first.`);
  const v = validateSourceImage(
    { width: Number(body.width), height: Number(body.height), size: Number(body.size), type: String(body.type ?? "") },
    outputDims(project.aspect_ratio, project.resolution),
  );
  if (!v.ok) throw new HttpError(422, v.errors.join(" "), v);
  const path = `projects/${project.id}/assets/${randomUUID()}.${sourceImageExt(body.type)}`;
  const upload = await getRepo().createUploadUrl(path, UPLOADS_BUCKET);
  return json({ path, upload, validation: v });
});
