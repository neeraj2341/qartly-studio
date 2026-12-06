import "server-only";
import { randomInt } from "node:crypto";
import { evaluateCaps, currentMonth } from "./caps";
import { getStylePreset, outputDims } from "./catalog";
import { getRepo, isSupabaseConfigured, type BeatDraft } from "./db";
import { creditsForUsd } from "./billing/catalog";
import { BUCKET } from "./db/supabase-repo";
import { assertCredits, chargeContextForAccount, debitJob, NO_CHARGE, refundJob, type ChargeContext } from "./entitlements";
import { getLanguage, voiceFor } from "./i18n";
import type { PlannedBeat } from "./gemini";
import { HttpError } from "./http";
import { hasBlockingIssues, lintBeats } from "./linter";
import { isModalConfigured, submitToModal, webhookUrl, type StitchPayload } from "./modal";
import { applyRenderMode, assignRenderModes } from "./motion";
import {
  effectiveModel,
  estimateBeats,
  estimateStitch,
  frameCount,
  MODEL_PROFILES,
  nativeDims,
  orderForDispatch,
  type PlanEstimate,
} from "./pricing";
import { MONTHLY_CREDIT_USD, MONTHLY_GPU_CAP_USD } from "./pricing";
import { hasVisual, I2V_NEGATIVE, I2V_PROMPT_SUFFIX, I2V_STRENGTH, usesImageToVideo, usesSourceStill } from "./source-image";
import type { Beat, JobKind, Project, ProjectBundle, SpendSnapshot } from "./types";

export const newSeed = () => randomInt(1, 2_147_483_647);
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export async function requireProject(id: string): Promise<Project> {
  const p = await getRepo().getProject(id);
  if (!p) throw new HttpError(404, "Project not found");
  return p;
}

export async function requireBeat(id: string): Promise<Beat> {
  const b = await getRepo().getBeat(id);
  if (!b) throw new HttpError(404, "Beat not found");
  return b;
}

export async function spendSnapshot(projectId?: string): Promise<SpendSnapshot> {
  const repo = getRepo();
  const month = currentMonth();
  const [monthly, project] = await Promise.all([repo.monthlySpend(month), projectId ? repo.projectSpend(projectId) : Promise.resolve(undefined)]);
  return {
    month,
    monthly_spent_usd: round6(monthly),
    monthly_cap_usd: MONTHLY_GPU_CAP_USD,
    monthly_credit_usd: MONTHLY_CREDIT_USD,
    project_spent_usd: project === undefined ? undefined : round6(project),
  };
}

/** Attaches short-lived signed URLs for assets and final exports. */
export async function hydrate(project: Project, beats: Beat[]): Promise<{ project: Project; beats: Beat[] }> {
  const paths = [project.final_video_path, project.final_srt_path, ...beats.map((b) => b.asset_path)].filter((p): p is string => !!p);
  const urls = await getRepo().signUrls(paths, 3600);
  return {
    project: {
      ...project,
      final_video_url: project.final_video_path ? urls[project.final_video_path] ?? null : null,
      final_srt_url: project.final_srt_path ? urls[project.final_srt_path] ?? null : null,
    },
    beats: beats.map((b) => ({ ...b, asset_url: b.asset_path ? urls[b.asset_path] ?? null : null })),
  };
}

export async function loadBundle(id: string): Promise<ProjectBundle> {
  const repo = getRepo();
  const project = await requireProject(id);
  const [beats, jobs, spend, assets] = await Promise.all([repo.listBeats(id), repo.listJobs(id, 40), spendSnapshot(id), repo.listAssets(id)]);
  const h = await hydrate(project, beats);
  return {
    ...h,
    assets,
    jobs,
    spend,
    modal_configured: isModalConfigured(),
    storage_mode: isSupabaseConfigured() ? "supabase" : "memory",
  };
}

/** Turns planner output into persisted beat drafts, then applies the motion ratio. */
export function draftsFromPlan(planned: PlannedBeat[], project: Project): BeatDraft[] {
  const drafts: BeatDraft[] = planned.map((p, index) => ({
    index,
    duration_sec: p.duration_sec,
    narration: p.narration,
    visual_prompt: p.visual_prompt,
    style_preset: project.style_preset,
    camera_motion: p.camera_motion,
    render_mode: "still_ken_burns",
    model_id: "flux_schnell",
    gpu_tier: project.default_still_gpu,
    seed: newSeed(),
    status: "draft",
    asset_path: null,
    cost_usd: 0,
    locked: false,
    motion_priority: p.motion_priority,
    error: null,
    flow_meta: null,
    source_image_url: null,
    language: null,
    asset_ids: [],
  }));
  return assignRenderModes(drafts, project.motion_ratio, project).map((d) =>
    d.model_id === "google_flow" ? { ...d, status: "awaiting_upload" as const } : d,
  );
}

/** Re-applies the project's motion ratio to existing beats, persisting only changed beats. */
export async function rebalanceMotion(project: Project): Promise<Beat[]> {
  const repo = getRepo();
  const beats = await repo.listBeats(project.id);
  const next = assignRenderModes(beats, project.motion_ratio, project);
  const out: Beat[] = [];
  for (let i = 0; i < beats.length; i++) {
    const a = beats[i];
    const b = next[i];
    if (a.render_mode !== b.render_mode || a.model_id !== b.model_id || a.gpu_tier !== b.gpu_tier) {
      const renderChanged = a.render_mode !== b.render_mode || a.model_id !== b.model_id;
      // A still with an uploaded image needs no render; leaving that mode needs one.
      const status = usesSourceStill(b) ? ("ready" as const) : renderChanged && (a.status === "ready" || usesSourceStill(a)) ? ("draft" as const) : undefined;
      out.push(
        await repo.updateBeat(a.id, {
          render_mode: b.render_mode,
          model_id: b.model_id,
          gpu_tier: b.gpu_tier,
          ...(status ? { status } : {}),
        }),
      );
    } else out.push(a);
  }
  return out;
}

export async function estimateWithCaps(
  project: Project,
  beats: Beat[],
  opts: { includeStitch?: boolean; allBeats?: Beat[] } = {},
): Promise<PlanEstimate> {
  const est = estimateBeats(beats, project, opts);
  const spend = await spendSnapshot(project.id);
  est.caps = evaluateCaps({
    estimateUsd: est.total_usd,
    usesGpu: est.gpu_usd > 0,
    projectSpentUsd: spend.project_spent_usd ?? 0,
    monthlySpentUsd: spend.monthly_spent_usd,
    perVideoCapUsd: project.per_video_cap_usd,
  });
  return est;
}

function assertDispatchable(est: PlanEstimate) {
  if (est.blocking.length) throw new HttpError(422, "Fix blocking issues before dispatch", { blocking: est.blocking, estimate: est });
  if (est.caps && !est.caps.allowed) throw new HttpError(402, est.caps.reasons[0] ?? "Spend cap reached", { reasons: est.caps.reasons, estimate: est });
}

function outputExt(beat: Beat) {
  return MODEL_PROFILES[effectiveModel(beat)].kind === "image" ? "png" : "mp4";
}

/**
 * Dispatches GPU renders for the given beats after a fresh estimate + cap check.
 * Each job reserves its estimate in the credit ledger; the webhook settles actual cost.
 */
export async function dispatchBeats(project: Project, beats: Beat[], kind: Exclude<JobKind, "stitch">, charge: ChargeContext = NO_CHARGE) {
  const repo = getRepo();
  const renderable = beats.filter((b) => MODEL_PROFILES[effectiveModel(b)].kind !== "external" && !usesSourceStill(b));
  if (!renderable.length) throw new HttpError(400, "No GPU beats to render (Google Flow clips and uploaded stills are not rendered).");
  if (!isModalConfigured()) throw new HttpError(503, "Modal is not configured (set MODAL_SUBMIT_URL and MODAL_DISPATCH_TOKEN).");
  if (!isSupabaseConfigured()) throw new HttpError(503, "Supabase is required for GPU renders (workers upload to Supabase Storage).");

  const est = await estimateWithCaps(project, renderable);
  assertDispatchable(est);
  const creditsFor = (beatId: string) => creditsForUsd(est.lines.find((l) => l.beat_id === beatId)?.usd ?? 0);
  await assertCredits(charge, renderable.reduce((s, b) => s + creditsFor(b.id), 0));
  const hook = webhookUrl();
  const month = currentMonth();
  const style = (b: Beat) => getStylePreset(b.style_preset || project.style_preset);
  const results: { beat_id: string; job_id: string; ok: boolean; error?: string }[] = [];

  await repo.updateProject(project.id, { status: "rendering" });

  for (const beat of orderForDispatch(renderable)) {
    const line = est.lines.find((l) => l.beat_id === beat.id)!;
    const model = effectiveModel(beat);
    const job = await repo.createJob({
      project_id: project.id,
      beat_id: beat.id,
      kind,
      model_id: model,
      gpu_tier: beat.gpu_tier,
      status: "queued",
      estimated_usd: line.usd,
      ...(charge.accountId ? { account_id: charge.accountId } : {}),
    });
    let charged = 0;
    try {
      charged = await debitJob(charge, job, creditsFor(beat.id), `Scene ${beat.index + 1} (${kind === "reroll" ? "try again" : "generate"})`);
    } catch (err) {
      await repo.updateJob(job.id, { status: "cancelled", error: (err as Error).message, completed_at: new Date().toISOString() });
      if (!results.length) await repo.updateProject(project.id, { status: project.status === "rendering" ? "planned" : project.status });
      throw err;
    }
    if (charged) job.credits = (await repo.updateJob(job.id, { credits: charged })).credits ?? charged;
    await repo.addLedgerEntry({ month, project_id: project.id, job_id: job.id, kind: "reserve", amount_usd: line.usd, note: `${kind} beat ${beat.index + 1} (${model} on ${beat.gpu_tier})` });
    await repo.updateBeat(beat.id, { status: "queued", error: null });

    const { width, height } = nativeDims(model, project.aspect_ratio, project);
    const p = style(beat);
    try {
      const { call_id } = await submitToModal({
        kind: "render",
        job_id: job.id,
        job_kind: kind,
        project_id: project.id,
        beat_id: beat.id,
        model_id: model,
        gpu_tier: beat.gpu_tier,
        prompt: usesImageToVideo(beat)
          ? `${beat.visual_prompt.trim()}, ${I2V_PROMPT_SUFFIX}, ${p.suffix}`
          : `${beat.visual_prompt.trim()}, ${p.suffix}`,
        negative_prompt: usesImageToVideo(beat) ? `${p.negative}, ${I2V_NEGATIVE}` : p.negative,
        seed: beat.seed,
        width,
        height,
        frames: frameCount(model, beat.duration_sec),
        fps: MODEL_PROFILES[model].nativeFps || project.fps,
        ...(usesImageToVideo(beat) ? { source_image_url: beat.source_image_url!, i2v_strength: I2V_STRENGTH } : {}),
        output_path: `projects/${project.id}/beats/${beat.id}/${job.id}.${outputExt(beat)}`,
        bucket: BUCKET,
        webhook_url: hook,
      });
      await repo.updateJob(job.id, { status: "submitted", modal_call_id: call_id });
      results.push({ beat_id: beat.id, job_id: job.id, ok: true });
    } catch (err) {
      const msg = (err as Error).message;
      await repo.updateJob(job.id, { status: "failed", error: msg, completed_at: new Date().toISOString() });
      await repo.addLedgerEntry({ month, project_id: project.id, job_id: job.id, kind: "release", amount_usd: -line.usd, note: "submit failed" });
      await refundJob(job, "Couldn't start — credits returned");
      await repo.updateBeat(beat.id, { status: "failed", error: msg });
      results.push({ beat_id: beat.id, job_id: job.id, ok: false, error: msg });
    }
  }
  return { estimate: est, results };
}

export async function dispatchStitch(project: Project, opts: { force?: boolean; charge?: ChargeContext } = {}) {
  const charge = opts.charge ?? NO_CHARGE;
  const repo = getRepo();
  if (!isModalConfigured()) throw new HttpError(503, "Modal is not configured (set MODAL_SUBMIT_URL and MODAL_DISPATCH_TOKEN).");
  if (!isSupabaseConfigured()) throw new HttpError(503, "Supabase is required to stitch (assets live in Supabase Storage).");
  const beats = await repo.listBeats(project.id);
  if (!beats.length) throw new HttpError(400, "Project has no beats");

  const issues = lintBeats(beats);
  const notReady = beats.filter((b) => !hasVisual(b));
  if (notReady.length) throw new HttpError(409, `${notReady.length} beat(s) are not rendered yet`, { issues });
  if (hasBlockingIssues(issues) && !opts.force) {
    throw new HttpError(422, "Quality linter found blocking issues. Fix them or export with force.", { issues });
  }

  const stitch = estimateStitch(beats, project);
  const spend = await spendSnapshot(project.id);
  const caps = evaluateCaps({
    estimateUsd: stitch.usd,
    usesGpu: false,
    projectSpentUsd: spend.project_spent_usd ?? 0,
    monthlySpentUsd: spend.monthly_spent_usd,
    // The stitch is cents; never let the per-video cap strand a fully-rendered video.
    perVideoCapUsd: Math.max(project.per_video_cap_usd, (spend.project_spent_usd ?? 0) + stitch.usd),
  });
  if (!caps.allowed) throw new HttpError(402, caps.reasons[0], { reasons: caps.reasons });
  const stitchCredits = creditsForUsd(stitch.usd);
  await assertCredits(charge, stitchCredits);
  const hook = webhookUrl(); // fail before charging if callbacks can't reach us

  const urls = await repo.signUrls(beats.filter((b) => !usesSourceStill(b)).map((b) => b.asset_path!), 6 * 3600);
  const { width, height } = outputDims(project.aspect_ratio, project.resolution);
  const month = currentMonth();
  const job = await repo.createJob({
    project_id: project.id,
    beat_id: null,
    kind: "stitch",
    model_id: null,
    gpu_tier: "CPU",
    status: "queued",
    estimated_usd: stitch.usd,
    ...(charge.accountId ? { account_id: charge.accountId } : {}),
  });
  let charged = 0;
  try {
    charged = await debitJob(charge, job, stitchCredits, "Export video");
  } catch (err) {
    await repo.updateJob(job.id, { status: "cancelled", error: (err as Error).message, completed_at: new Date().toISOString() });
    throw err;
  }
  if (charged) job.credits = (await repo.updateJob(job.id, { credits: charged })).credits ?? charged;
  await repo.addLedgerEntry({ month, project_id: project.id, job_id: job.id, kind: "reserve", amount_usd: stitch.usd, note: "stitch (CPU)" });
  const lang = getLanguage(project.language);

  const stamp = Date.now();
  const payload: StitchPayload = {
    kind: "stitch",
    job_id: job.id,
    project_id: project.id,
    width,
    height,
    fps: project.fps,
    voice: voiceFor(lang.code, project.voice),
    burn_captions: project.burn_captions,
    caption_font: lang.captionFont,
    caption_no_spaces: Boolean(lang.noSpaces),
    beats: beats.map((b) => ({ ...stitchBeat(b), voice: voiceFor(b.language ?? lang.code, project.voice) })),
    output_video_path: `projects/${project.id}/exports/${stamp}.mp4`,
    output_srt_path: `projects/${project.id}/exports/${stamp}.srt`,
    bucket: BUCKET,
    webhook_url: hook,
  };
  function stitchBeat(b: Beat): Omit<StitchPayload["beats"][number], "voice"> {
    return usesSourceStill(b)
        ? {
            index: b.index,
            duration_sec: b.duration_sec,
            narration: b.narration,
            render_mode: b.render_mode,
            camera_motion: b.camera_motion,
            asset_url: b.source_image_url!,
            asset_kind: "image" as const,
            source: "upload",
          }
        : {
            index: b.index,
            duration_sec: b.duration_sec,
            narration: b.narration,
            render_mode: b.render_mode,
            camera_motion: b.camera_motion,
            asset_url: urls[b.asset_path!],
            asset_kind: /\.(png|jpe?g|webp)$/i.test(b.asset_path!) ? ("image" as const) : ("video" as const),
            source: b.model_id,
          };
  }
  try {
    const { call_id } = await submitToModal(payload);
    await repo.updateJob(job.id, { status: "submitted", modal_call_id: call_id });
    await repo.updateProject(project.id, { status: "stitching" });
  } catch (err) {
    const msg = (err as Error).message;
    await repo.updateJob(job.id, { status: "failed", error: msg, completed_at: new Date().toISOString() });
    await repo.addLedgerEntry({ month, project_id: project.id, job_id: job.id, kind: "release", amount_usd: -stitch.usd, note: "submit failed" });
    await refundJob(job, "Export couldn't start — credits returned");
    throw err;
  }
  return { job_id: job.id, estimate: stitch, issues };
}

export interface ModalWebhookBody {
  job_id: string;
  status: "started" | "succeeded" | "failed";
  asset_path?: string;
  gpu_seconds?: number;
  cost_usd?: number;
  error?: string;
  outputs?: { video_path?: string; srt_path?: string; duration_sec?: number };
}

export async function handleModalWebhook(body: ModalWebhookBody) {
  const repo = getRepo();
  const job = await repo.getJob(body.job_id);
  if (!job) throw new HttpError(404, "Unknown job");
  if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
    return { ok: true, duplicate: true };
  }

  if (body.status === "started") {
    await repo.updateJob(job.id, { status: "running" });
    if (job.beat_id) await repo.updateBeat(job.beat_id, { status: "rendering" });
    return { ok: true };
  }

  const actual = Math.max(0, Number(body.cost_usd) || 0);
  const month = currentMonth();
  await repo.updateJob(job.id, {
    status: body.status === "succeeded" ? "succeeded" : "failed",
    actual_usd: actual,
    gpu_seconds: Number(body.gpu_seconds) || 0,
    error: body.error ?? null,
    completed_at: new Date().toISOString(),
  });
  await repo.addLedgerEntry({
    month,
    project_id: job.project_id,
    job_id: job.id,
    kind: "settle",
    amount_usd: round6(actual - job.estimated_usd),
    note: `actual $${actual.toFixed(6)} vs est $${job.estimated_usd.toFixed(6)}`,
  });
  if (body.status === "failed") await refundJob(job, job.kind === "stitch" ? "Export failed — credits returned" : "Scene failed — credits returned");

  if (job.kind === "stitch") {
    if (body.status === "succeeded" && body.outputs?.video_path) {
      await repo.updateProject(job.project_id, {
        status: "exported",
        final_video_path: body.outputs.video_path,
        final_srt_path: body.outputs.srt_path ?? null,
        final_duration_sec: body.outputs.duration_sec ?? null,
      });
    } else {
      await repo.updateProject(job.project_id, { status: "failed" });
    }
    return { ok: true };
  }

  if (!job.beat_id) return { ok: true };
  if (body.status === "succeeded" && body.asset_path) {
    await repo.updateBeat(job.beat_id, { status: "ready", asset_path: body.asset_path, cost_usd: round6(actual), error: null });
  } else {
    await repo.updateBeat(job.beat_id, { status: "failed", error: body.error ?? "Render failed", cost_usd: round6(actual) });
  }

  const beats = await repo.listBeats(job.project_id);
  const allReady = beats.every((b) => hasVisual(b));
  const anyActive = beats.some((b) => b.status === "queued" || b.status === "rendering");
  const project = await requireProject(job.project_id);

  // Single-beat re-roll → only the cheap CPU stitch pass re-runs.
  if (job.kind === "reroll" && body.status === "succeeded" && allReady) {
    try {
      await dispatchStitch(project, { force: true, charge: await chargeContextForAccount(job.account_id) });
      return { ok: true, restitched: true };
    } catch (err) {
      console.error("[qartly] auto-stitch after re-roll failed:", (err as Error).message);
    }
  }
  if (!anyActive && project.status === "rendering") {
    await repo.updateProject(project.id, { status: allReady ? "planned" : "failed" });
  }
  return { ok: true };
}

/** Prepares a beat for re-roll: optional model/GPU upgrade and a fresh seed. */
export function rerollPatch(beat: Beat, project: Project, opts: { newSeed?: boolean; model_id?: Beat["model_id"]; gpu_tier?: Beat["gpu_tier"] }) {
  let next: Beat = { ...beat };
  if (opts.model_id && opts.model_id !== beat.model_id) {
    const mode = opts.model_id === "flux_schnell" ? "still_ken_burns" : "ai_motion";
    next = applyRenderMode({ ...next, model_id: opts.model_id }, mode, project);
    next.model_id = opts.model_id;
  }
  if (opts.gpu_tier) next.gpu_tier = opts.gpu_tier;
  if (opts.newSeed !== false) next.seed = newSeed();
  return next;
}
