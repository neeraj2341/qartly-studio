import { getRepo } from "@/lib/db";
import { HttpError, json, oneOf, readJson, requireString, route } from "@/lib/http";
import { tierSupportsModel } from "@/lib/pricing";
import { estimateCredits } from "@/lib/billing/catalog";
import { chargeContext, creditQuote, quoteContext, requireOwnedBeat, requireOwnedProject } from "@/lib/entitlements";
import { dispatchBeats, estimateWithCaps, loadBundle, rerollPatch } from "@/lib/services";
import { usesSourceStill } from "@/lib/source-image";
import { GPU_TIERS, MODEL_IDS, type GpuTier, type ModelId } from "@/lib/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface RerollBody {
  beatId: string;
  newSeed?: boolean;
  model_id?: ModelId;
  gpu_tier?: GpuTier;
  dryRun?: boolean;
}

/**
 * Regenerates ONLY this beat (new seed and/or upgraded model/GPU). When the render
 * lands, the webhook triggers just the CPU stitch pass — other beats are untouched.
 */
export const POST = route(async (req: Request) => {
  const body = await readJson<RerollBody>(req);
  const beat = await requireOwnedBeat(requireString(body.beatId, "beatId"));
  const project = await requireOwnedProject(beat.project_id);
  if (beat.status === "queued" || beat.status === "rendering") throw new HttpError(409, "Beat is already rendering.");
  if (beat.model_id === "google_flow" && (!body.model_id || body.model_id === "google_flow")) {
    throw new HttpError(400, "Google Flow beats are re-rolled by uploading a new clip.");
  }
  const model = body.model_id ? oneOf(body.model_id, MODEL_IDS, "model_id") : undefined;
  if (model === "google_flow") throw new HttpError(400, "Switch to Google Flow from the beat card, then upload a clip.");
  const tier = body.gpu_tier ? oneOf(body.gpu_tier, GPU_TIERS, "gpu_tier") : undefined;

  const next = rerollPatch(beat, project, { newSeed: body.newSeed, model_id: model, gpu_tier: tier });
  if (usesSourceStill(next)) {
    throw new HttpError(400, "This still uses your uploaded image — replace or remove the image, or switch to an LTX-Video motion re-roll.");
  }
  if (!tierSupportsModel(next.gpu_tier, next.model_id)) throw new HttpError(400, `${next.gpu_tier} cannot run ${next.model_id}.`);

  if (body.dryRun) {
    const estimate = await estimateWithCaps(project, [next]);
    return json({ estimate, beat: next, credits: await creditQuote(await quoteContext(), estimateCredits({ lines: estimate.lines }).total) });
  }

  const charge = await chargeContext(); // sign-in check before touching the beat
  const saved = await getRepo().updateBeat(beat.id, {
    seed: next.seed,
    model_id: next.model_id,
    render_mode: next.render_mode,
    gpu_tier: next.gpu_tier,
    locked: model || tier ? true : beat.locked,
  });
  const result = await dispatchBeats(project, [saved], "reroll", charge);
  return json({ ...result, bundle: await loadBundle(project.id) });
});
