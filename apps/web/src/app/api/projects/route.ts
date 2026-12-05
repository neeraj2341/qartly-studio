import { getRepo } from "@/lib/db";
import { HttpError, json, oneOf, readJson, route } from "@/lib/http";
import { spendSnapshot } from "@/lib/services";
import { ASPECT_RATIOS, FORMATS, FPS_OPTIONS, RESOLUTIONS, type AspectRatio, type Fps, type ResolutionTier, type VideoFormat } from "@/lib/types";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [projects, spend] = await Promise.all([getRepo().listProjects(), spendSnapshot()]);
  return json({ projects, spend });
});

interface CreateBody {
  title?: string;
  format?: VideoFormat;
  aspect_ratio?: AspectRatio;
  resolution?: ResolutionTier;
  fps?: Fps;
  script?: string;
}

export const POST = route(async (req: Request) => {
  const body = await readJson<CreateBody>(req);
  const title = (body.title ?? "").trim() || "Untitled video";
  if (title.length > 200) throw new HttpError(400, "Title too long");
  const project = await getRepo().createProject({
    title,
    format: body.format ? oneOf(body.format, FORMATS, "format") : undefined,
    aspect_ratio: body.aspect_ratio ? oneOf(body.aspect_ratio, ASPECT_RATIOS, "aspect_ratio") : undefined,
    resolution: body.resolution ? oneOf(body.resolution, RESOLUTIONS, "resolution") : undefined,
    fps: body.fps ? oneOf(Number(body.fps) as Fps, FPS_OPTIONS, "fps") : undefined,
    script: typeof body.script === "string" ? body.script : undefined,
  });
  return json({ project }, 201);
});
