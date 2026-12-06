import { getRepo } from "@/lib/db";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { estimateCredits } from "@/lib/billing/catalog";
import { chargeContext, creditQuote, quoteContext, requireOwnedProject } from "@/lib/entitlements";
import { dispatchBeats, estimateWithCaps, loadBundle } from "@/lib/services";
import { usesSourceStill } from "@/lib/source-image";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface DispatchBody {
  projectId: string;
  /** true → return the pre-flight cost breakdown only. */
  dryRun?: boolean;
  /** Optional subset; defaults to every beat that still needs rendering. */
  beatIds?: string[];
  /** Include beats that are already rendered (full re-render). */
  includeReady?: boolean;
  /** Client echoes the total it showed the user; refuse if the price moved up >10%. */
  confirmedTotalUsd?: number;
}

export const POST = route(async (req: Request) => {
  const body = await readJson<DispatchBody>(req);
  const project = await requireOwnedProject(requireString(body.projectId, "projectId"));
  const all = await getRepo().listBeats(project.id);
  if (!all.length) throw new HttpError(400, "Plan beats first.");

  const wanted = body.beatIds?.length ? all.filter((b) => body.beatIds!.includes(b.id)) : all;
  const targets = wanted.filter(
    (b) => b.status !== "queued" && b.status !== "rendering" && (body.includeReady || b.status !== "ready") && b.model_id !== "google_flow" && !usesSourceStill(b),
  );
  const flowPending = all.filter((b) => b.model_id === "google_flow" && !b.asset_path).map((b) => b.index + 1);

  const estimate = await estimateWithCaps(project, targets, { includeStitch: true, allBeats: all });
  if (body.dryRun) {
    const credits = await creditQuote(await quoteContext(), estimateCredits({ lines: estimate.lines }).total);
    return json({ estimate, beat_count: targets.length, flow_pending: flowPending, credits });
  }
  if (!targets.length) throw new HttpError(400, "Nothing to render — all beats are ready or rendering.");
  if (typeof body.confirmedTotalUsd === "number" && estimate.gpu_usd > body.confirmedTotalUsd * 1.1 + 0.0001) {
    throw new HttpError(409, "Estimate changed since you confirmed — review the new breakdown.", { estimate });
  }

  const result = await dispatchBeats(project, targets, "beat", await chargeContext());
  return json({ ...result, bundle: await loadBundle(project.id) });
});
