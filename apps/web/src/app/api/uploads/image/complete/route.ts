import { getRepo } from "@/lib/db";
import { UPLOADS_BUCKET } from "@/lib/db/supabase-repo";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { requireOwnedBeat, requireOwnedProject } from "@/lib/entitlements";
import { hydrate } from "@/lib/services";
import { usesSourceStill } from "@/lib/source-image";

export const dynamic = "force-dynamic";

interface CompleteBody {
  beatId: string;
  path: string;
}

/**
 * Step 2: the browser finished uploading — save the public URL on beats.source_image_url.
 * Still beats are ready immediately (the image is the still, $0 GPU); motion beats need a
 * (re-)render so LTX-Video can animate from the image.
 */
export const POST = route(async (req: Request) => {
  const body = await readJson<CompleteBody>(req);
  const beat = await requireOwnedBeat(requireString(body.beatId, "beatId"));
  const path = requireString(body.path, "path");
  if (!/^projects\/[\w-]+\/beats\/[\w-]+\/source-\d+\.(jpg|png|webp)$/.test(path) || !path.startsWith(`projects/${beat.project_id}/beats/${beat.id}/source-`)) {
    throw new HttpError(400, "Path does not belong to this beat.");
  }
  if (beat.status === "queued" || beat.status === "rendering") throw new HttpError(409, "Beat is rendering — wait for it to finish.");
  const project = await requireOwnedProject(beat.project_id);
  const repo = getRepo();
  const source_image_url = repo.publicUrl(path, UPLOADS_BUCKET);
  const next = { ...beat, source_image_url };
  const saved = await repo.updateBeat(beat.id, {
    source_image_url,
    error: null,
    ...(usesSourceStill(next)
      ? { status: "ready" as const, cost_usd: 0 }
      : beat.status === "ready"
        ? { status: "draft" as const } // keep the old clip visible until re-rendered
        : {}),
  });
  const { beats } = await hydrate(project, [saved]);
  return json({ beat: beats[0] });
});
