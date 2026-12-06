import { outputDims } from "@/lib/catalog";
import { getRepo } from "@/lib/db";
import { UPLOADS_BUCKET } from "@/lib/db/supabase-repo";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { requireOwnedBeat, requireOwnedProject } from "@/lib/entitlements";
import { sourceImageExt, validateSourceImage } from "@/lib/source-image";

export const dynamic = "force-dynamic";

interface ImageUploadBody {
  beatId: string;
  type: string;
  size: number;
  width: number;
  height: number;
}

/** Step 1 of a per-beat image upload: validate metadata, hand back a signed upload URL (qartly-uploads). */
export const POST = route(async (req: Request) => {
  const body = await readJson<ImageUploadBody>(req);
  const beat = await requireOwnedBeat(requireString(body.beatId, "beatId"));
  if (beat.status === "queued" || beat.status === "rendering") throw new HttpError(409, "Beat is rendering — wait for it to finish.");
  if (beat.model_id === "google_flow") throw new HttpError(400, "Google Flow beats take a video clip, not an image.");
  const project = await requireOwnedProject(beat.project_id);

  const v = validateSourceImage(
    { width: Number(body.width), height: Number(body.height), size: Number(body.size), type: String(body.type ?? "") },
    outputDims(project.aspect_ratio, project.resolution),
  );
  if (!v.ok) throw new HttpError(422, v.errors.join(" "), v);

  const path = `projects/${project.id}/beats/${beat.id}/source-${Date.now()}.${sourceImageExt(body.type)}`;
  const upload = await getRepo().createUploadUrl(path, UPLOADS_BUCKET);
  return json({ path, upload, validation: v });
});
