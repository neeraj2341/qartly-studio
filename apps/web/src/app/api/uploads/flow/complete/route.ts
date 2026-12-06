import { getRepo } from "@/lib/db";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { requireOwnedBeat, requireOwnedProject } from "@/lib/entitlements";
import { hydrate } from "@/lib/services";
import type { FlowClipMeta } from "@/lib/types";

export const dynamic = "force-dynamic";

interface CompleteBody {
  beatId: string;
  path: string;
  meta: FlowClipMeta;
}

/** Step 2: the browser finished uploading — attach the clip to the beat ($0 GPU cost). */
export const POST = route(async (req: Request) => {
  const body = await readJson<CompleteBody>(req);
  const beat = await requireOwnedBeat(requireString(body.beatId, "beatId"));
  const path = requireString(body.path, "path");
  if (!path.startsWith(`projects/${beat.project_id}/flow/${beat.id}-`)) throw new HttpError(400, "Path does not belong to this beat.");
  const project = await requireOwnedProject(beat.project_id);
  const saved = await getRepo().updateBeat(beat.id, {
    asset_path: path,
    status: "ready",
    cost_usd: 0,
    error: null,
    gpu_tier: "CPU",
    render_mode: "ai_motion",
    flow_meta: body.meta ?? null,
  });
  const { beats } = await hydrate(project, [saved]);
  return json({ beat: beats[0] });
});
