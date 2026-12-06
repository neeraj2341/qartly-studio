import { getRepo } from "@/lib/db";
import { HttpError, json, oneOf, readJson, route } from "@/lib/http";
import { getViewer, paywallEnabled, projectScope } from "@/lib/entitlements";
import { isLanguage, voiceFor } from "@/lib/i18n";
import { spendSnapshot } from "@/lib/services";
import { ASPECT_RATIOS, FORMATS, FPS_OPTIONS, RESOLUTIONS, type AspectRatio, type Fps, type ResolutionTier, type VideoFormat } from "@/lib/types";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const [projects, spend] = await Promise.all([getRepo().listProjects(await projectScope()), spendSnapshot()]);
  return json({ projects, spend });
});

interface CreateBody {
  title?: string;
  format?: VideoFormat;
  aspect_ratio?: AspectRatio;
  resolution?: ResolutionTier;
  fps?: Fps;
  script?: string;
  language?: string;
}

export const POST = route(async (req: Request) => {
  const body = await readJson<CreateBody>(req);
  const title = (body.title ?? "").trim() || "Untitled video";
  if (title.length > 200) throw new HttpError(400, "Title too long");
  const viewer = await getViewer();
  if (paywallEnabled() && !viewer.account) throw new HttpError(401, "Sign in to create a video.", { code: "sign_in_required" });
  const prefs = viewer.account;
  const language = isLanguage(body.language) ? body.language : prefs?.preferred_language && isLanguage(prefs.preferred_language) ? prefs.preferred_language : "en";
  const project = await getRepo().createProject({
    account_id: viewer.account?.id ?? null,
    language,
    voice: voiceFor(language),
    title,
    format: body.format ? oneOf(body.format, FORMATS, "format") : prefs?.default_format ?? undefined,
    aspect_ratio: body.aspect_ratio ? oneOf(body.aspect_ratio, ASPECT_RATIOS, "aspect_ratio") : prefs?.default_aspect ?? undefined,
    resolution: body.resolution ? oneOf(body.resolution, RESOLUTIONS, "resolution") : undefined,
    fps: body.fps ? oneOf(Number(body.fps) as Fps, FPS_OPTIONS, "fps") : undefined,
    script: typeof body.script === "string" ? body.script : undefined,
  });
  return json({ project }, 201);
});
