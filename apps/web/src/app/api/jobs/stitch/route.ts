import { getRepo } from "@/lib/db";
import { json, readJson, requireString, route } from "@/lib/http";
import { lintBeats } from "@/lib/linter";
import { estimateStitch } from "@/lib/pricing";
import { dispatchStitch, loadBundle, requireProject } from "@/lib/services";

export const dynamic = "force-dynamic";

interface StitchBody {
  projectId: string;
  force?: boolean;
  dryRun?: boolean;
}

/** Fast CPU pass: edge-tts narration, Ken Burns, normalize, mix, MP4 + SRT. */
export const POST = route(async (req: Request) => {
  const body = await readJson<StitchBody>(req);
  const project = await requireProject(requireString(body.projectId, "projectId"));
  if (body.dryRun) {
    const beats = await getRepo().listBeats(project.id);
    return json({ estimate: estimateStitch(beats, project), issues: lintBeats(beats) });
  }
  const result = await dispatchStitch(project, { force: body.force });
  return json({ ...result, bundle: await loadBundle(project.id) });
});
