import { STYLE_PRESETS, VOICES } from "@/lib/catalog";
import { getRepo, type ProjectPatch } from "@/lib/db";
import { HttpError, json, oneOf, readJson, route } from "@/lib/http";
import { fitTier } from "@/lib/motion";
import { loadBundle, rebalanceMotion, requireProject } from "@/lib/services";
import {
  ASPECT_RATIOS,
  FORMATS,
  FPS_OPTIONS,
  GPU_TIERS,
  MOTION_MODEL_IDS,
  RESOLUTIONS,
  type Fps,
  type Project,
} from "@/lib/types";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

export const GET = route(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  return json(await loadBundle(id));
});

export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const current = await requireProject(id);
  const body = await readJson<Partial<Project>>(req);
  const patch: ProjectPatch = {};

  if (body.title !== undefined) patch.title = String(body.title).slice(0, 200) || current.title;
  if (body.script !== undefined) patch.script = String(body.script);
  if (body.format !== undefined) patch.format = oneOf(body.format, FORMATS, "format");
  if (body.aspect_ratio !== undefined) patch.aspect_ratio = oneOf(body.aspect_ratio, ASPECT_RATIOS, "aspect_ratio");
  if (body.resolution !== undefined) patch.resolution = oneOf(body.resolution, RESOLUTIONS, "resolution");
  if (body.fps !== undefined) patch.fps = oneOf(Number(body.fps) as Fps, FPS_OPTIONS, "fps");
  if (body.motion_ratio !== undefined) {
    const r = Number(body.motion_ratio);
    if (!Number.isFinite(r) || r < 0 || r > 1) throw new HttpError(400, "motion_ratio must be between 0 and 1");
    patch.motion_ratio = Math.round(r * 100) / 100;
  }
  if (body.per_video_cap_usd !== undefined) {
    const c = Number(body.per_video_cap_usd);
    if (!Number.isFinite(c) || c < 0 || c > 28) throw new HttpError(400, "per_video_cap_usd must be between 0 and 28");
    patch.per_video_cap_usd = Math.round(c * 100) / 100;
  }
  if (body.default_motion_model !== undefined) patch.default_motion_model = oneOf(body.default_motion_model, MOTION_MODEL_IDS, "default_motion_model");
  if (body.default_motion_gpu !== undefined) patch.default_motion_gpu = oneOf(body.default_motion_gpu, GPU_TIERS, "default_motion_gpu");
  if (body.default_still_gpu !== undefined) patch.default_still_gpu = oneOf(body.default_still_gpu, GPU_TIERS, "default_still_gpu");
  if (body.style_preset !== undefined) {
    if (!STYLE_PRESETS.some((s) => s.id === body.style_preset)) throw new HttpError(400, "Unknown style_preset");
    patch.style_preset = body.style_preset;
  }
  if (body.voice !== undefined) {
    if (!VOICES.some((v) => v.id === body.voice) && !/^[a-z]{2}-[A-Z]{2}-\w+Neural$/.test(String(body.voice))) {
      throw new HttpError(400, "Unknown voice");
    }
    patch.voice = String(body.voice);
  }
  if (body.burn_captions !== undefined) patch.burn_captions = Boolean(body.burn_captions);

  // Keep default tiers valid for their models.
  const motionModel = patch.default_motion_model ?? current.default_motion_model;
  if (patch.default_motion_model || patch.default_motion_gpu) {
    patch.default_motion_gpu = fitTier(motionModel, patch.default_motion_gpu ?? current.default_motion_gpu);
  }
  if (patch.default_still_gpu) patch.default_still_gpu = fitTier("flux_schnell", patch.default_still_gpu);

  const project = await getRepo().updateProject(id, patch);
  if (patch.motion_ratio !== undefined || patch.default_motion_model !== undefined) {
    await rebalanceMotion(project);
  }
  return json(await loadBundle(id));
});

export const DELETE = route(async (_req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  await requireProject(id);
  await getRepo().deleteProject(id);
  return json({ ok: true });
});
