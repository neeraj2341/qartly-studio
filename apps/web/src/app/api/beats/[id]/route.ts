import { narrationSeconds, STYLE_PRESETS } from "@/lib/catalog";
import { isLanguage } from "@/lib/i18n";
import { getRepo, type BeatPatch } from "@/lib/db";
import { HttpError, json, oneOf, readJson, route } from "@/lib/http";
import { applyRenderMode, fitTier } from "@/lib/motion";
import { tierSupportsModel } from "@/lib/pricing";
import { requireOwnedBeat, requireOwnedProject } from "@/lib/entitlements";
import { hydrate } from "@/lib/services";
import { usesSourceStill } from "@/lib/source-image";
import { CAMERA_MOTIONS, GPU_TIERS, MODEL_IDS, RENDER_MODES, type Beat } from "@/lib/types";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };

/** Edit a single beat (text, timing, render mode, model/GPU override, seed, lock). */
export const PATCH = route(async (req: Request, ctx: Ctx) => {
  const { id } = await ctx.params;
  const beat = await requireOwnedBeat(id);
  if (beat.status === "queued" || beat.status === "rendering") throw new HttpError(409, "Beat is rendering — wait for it to finish.");
  const project = await requireOwnedProject(beat.project_id);
  const body = await readJson<Partial<Beat>>(req);
  let next: Beat = { ...beat };
  const repo = getRepo();

  if (body.narration !== undefined) next.narration = String(body.narration).slice(0, 4000);
  if (body.visual_prompt !== undefined) next.visual_prompt = String(body.visual_prompt).slice(0, 2000);
  if (body.duration_sec !== undefined) {
    const d = Number(body.duration_sec);
    if (!Number.isFinite(d) || d < 1 || d > 120) throw new HttpError(400, "duration_sec must be 1–120");
    next.duration_sec = Math.round(d * 10) / 10;
  }
  if (body.camera_motion !== undefined) next.camera_motion = oneOf(body.camera_motion, CAMERA_MOTIONS, "camera_motion");
  if (body.style_preset !== undefined) {
    if (!STYLE_PRESETS.some((s) => s.id === body.style_preset)) throw new HttpError(400, "Unknown style_preset");
    next.style_preset = body.style_preset;
  }
  if (body.seed !== undefined) {
    const s = Math.floor(Number(body.seed));
    if (!Number.isFinite(s) || s < 0 || s > 2_147_483_647) throw new HttpError(400, "seed must be 0–2147483647");
    next.seed = s;
  }
  if (body.locked !== undefined) next.locked = Boolean(body.locked);
  if (body.language !== undefined) {
    if (body.language !== null && !isLanguage(body.language)) throw new HttpError(400, "Unsupported language");
    next.language = body.language === project.language ? null : body.language;
  }
  // Asset tray assignment: one photo becomes the scene's image; several are combined in the
  // browser (one frame, uploaded via /api/uploads/image) or split into sub-scenes.
  if (body.asset_ids !== undefined) {
    if (!Array.isArray(body.asset_ids) || body.asset_ids.length > 4) throw new HttpError(400, "Assign up to 4 photos to a scene.");
    const tray = await repo.listAssets(project.id);
    const picked = [...new Set(body.asset_ids.map(String))].map((aid) => tray.find((a) => a.id === aid));
    if (picked.some((a) => !a)) throw new HttpError(400, "Photo not found in this project's tray.");
    next.asset_ids = picked.map((a) => a!.id);
    const trayUrls = new Set(tray.map((a) => a.url));
    // A new selection shows its first photo until the browser uploads a combined frame.
    if (picked.length >= 1) next.source_image_url = picked[0]!.url;
    else if (beat.asset_ids.length || (next.source_image_url && trayUrls.has(next.source_image_url))) next.source_image_url = null;
  }
  // Images are attached via /api/uploads/image; PATCH can only detach one.
  if (body.source_image_url !== undefined) {
    if (body.source_image_url !== null) throw new HttpError(400, "Upload images via /api/uploads/image; PATCH only accepts source_image_url: null.");
    next.source_image_url = null;
    next.asset_ids = [];
  }

  const wasFlow = beat.model_id === "google_flow";
  if (body.render_mode !== undefined && body.model_id === undefined) {
    next = applyRenderMode(next, oneOf(body.render_mode, RENDER_MODES, "render_mode"), project);
    next.locked = body.locked ?? true; // manual override pins the mode
  }
  if (body.model_id !== undefined) {
    const model = oneOf(body.model_id, MODEL_IDS, "model_id");
    next.render_mode = model === "flux_schnell" ? "still_ken_burns" : "ai_motion";
    next.model_id = model;
    // Honour a requested tier when it can run the model, otherwise fit the nearest valid one.
    const requested = body.gpu_tier !== undefined ? oneOf(body.gpu_tier, GPU_TIERS, "gpu_tier") : next.gpu_tier;
    next.gpu_tier = fitTier(model, requested);
    next.locked = body.locked ?? true;
  }
  if (body.gpu_tier !== undefined && body.model_id === undefined) {
    const tier = oneOf(body.gpu_tier, GPU_TIERS, "gpu_tier");
    if (!tierSupportsModel(tier, next.model_id)) throw new HttpError(400, `${tier} cannot run ${next.model_id} (insufficient VRAM or no GPU).`);
    next.gpu_tier = next.model_id === "google_flow" ? "CPU" : tier;
  }

  // Translations / edits that talk longer than the scene: stretch the scene to fit the voice.
  let fitted = false;
  if (body.narration !== undefined || body.language !== undefined) {
    const need = Math.round((narrationSeconds(next.narration, next.language ?? project.language) + 0.4) * 10) / 10;
    if (need > next.duration_sec && body.duration_sec === undefined) {
      next.duration_sec = Math.min(120, need);
      fitted = true;
    }
  }

  const isFlow = next.model_id === "google_flow";
  const renderChanged = next.model_id !== beat.model_id || next.render_mode !== beat.render_mode;
  if (isFlow && !wasFlow) {
    next.status = "awaiting_upload";
    next.asset_path = null;
  } else if (!isFlow && wasFlow) {
    next.status = "draft";
    next.asset_path = null;
  } else if (usesSourceStill(next)) {
    next.status = "ready"; // the uploaded image is the still — nothing to render
  } else if ((renderChanged || next.source_image_url !== beat.source_image_url) && (beat.status === "ready" || usesSourceStill(beat))) {
    next.status = "draft"; // keep old asset visible until re-rendered
  }

  const patch: BeatPatch = {
    narration: next.narration,
    visual_prompt: next.visual_prompt,
    duration_sec: next.duration_sec,
    camera_motion: next.camera_motion,
    style_preset: next.style_preset,
    seed: next.seed,
    locked: next.locked,
    render_mode: next.render_mode,
    model_id: next.model_id,
    gpu_tier: next.gpu_tier,
    status: next.status,
    asset_path: next.asset_path,
    source_image_url: next.source_image_url,
    ...(body.language !== undefined ? { language: next.language } : {}),
    ...(body.asset_ids !== undefined || body.source_image_url === null ? { asset_ids: next.asset_ids } : {}),
  };
  const saved = await repo.updateBeat(id, patch);
  const { beats } = await hydrate(project, [saved]);
  return json({ beat: beats[0], fitted });
});
