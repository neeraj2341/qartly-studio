import { getRepo } from "@/lib/db";
import { json, readJson, requireString, route } from "@/lib/http";
import { lintBeats } from "@/lib/linter";
import { estimateStitch } from "@/lib/pricing";
import { creditsForUsd } from "@/lib/billing/catalog";
import { chargeContext, creditQuote, quoteContext, requireOwnedProject } from "@/lib/entitlements";
import { dispatchStitch, loadBundle } from "@/lib/services";

export const dynamic = "force-dynamic";

interface StitchBody {
  projectId: string;
  force?: boolean;
  dryRun?: boolean;
}

/** Fast CPU pass: edge-tts narration, Ken Burns, normalize, mix, MP4 + SRT. */
export const POST = route(async (req: Request) => {
  const body = await readJson<StitchBody>(req);
  const project = await requireOwnedProject(requireString(body.projectId, "projectId"));
  if (body.dryRun) {
    const beats = await getRepo().listBeats(project.id);
    const estimate = estimateStitch(beats, project);
    return json({ estimate, issues: lintBeats(beats), credits: await creditQuote(await quoteContext(), creditsForUsd(estimate.usd)) });
  }
  const result = await dispatchStitch(project, { force: body.force, charge: await chargeContext() });
  return json({ ...result, bundle: await loadBundle(project.id) });
});
