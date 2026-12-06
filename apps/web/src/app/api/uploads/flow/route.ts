import { getRepo } from "@/lib/db";
import { validateFlowClip } from "@/lib/flow";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { requireOwnedBeat, requireOwnedProject } from "@/lib/entitlements";

export const dynamic = "force-dynamic";

interface FlowUploadBody {
  beatId: string;
  filename: string;
  type: string;
  size: number;
  width: number;
  height: number;
  fps: number | null;
  duration_sec: number;
}

/** Step 1 of a Google Flow drop-in: validate metadata, hand back a direct signed upload URL. */
export const POST = route(async (req: Request) => {
  const body = await readJson<FlowUploadBody>(req);
  const beat = await requireOwnedBeat(requireString(body.beatId, "beatId"));
  const project = await requireOwnedProject(beat.project_id);
  if (beat.model_id !== "google_flow") throw new HttpError(400, "Set this beat's model to Google Flow first.");

  const v = validateFlowClip(
    { width: Number(body.width), height: Number(body.height), fps: body.fps == null ? null : Number(body.fps), duration_sec: Number(body.duration_sec), size: Number(body.size), type: body.type },
    { aspect: project.aspect_ratio, fps: project.fps, beatDurationSec: beat.duration_sec },
  );
  if (!v.ok) throw new HttpError(422, v.errors.join(" "), v);

  const ext = (/\.(mp4|mov|webm)$/i.exec(body.filename)?.[1] ?? "mp4").toLowerCase();
  const path = `projects/${project.id}/flow/${beat.id}-${Date.now()}.${ext}`;
  const upload = await getRepo().createUploadUrl(path);
  return json({ path, upload, validation: v });
});
