import { getRepo } from "@/lib/db";
import { planBeats } from "@/lib/gemini";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { requireOwnedProject } from "@/lib/entitlements";
import { draftsFromPlan, loadBundle } from "@/lib/services";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

interface PlanBody {
  projectId: string;
  script?: string;
  targetDurationSec?: number;
}

/** Script → ordered Beat[] via Gemini (structured JSON), replacing the project's timeline. */
export const POST = route(async (req: Request) => {
  const body = await readJson<PlanBody>(req);
  const project = await requireOwnedProject(requireString(body.projectId, "projectId"));
  const script = (body.script ?? project.script ?? "").trim();
  if (script.length < 10) throw new HttpError(400, "Script is too short to plan.");
  if (script.length > 60_000) throw new HttpError(400, "Script is too long (max 60k characters).");

  const active = (await getRepo().listBeats(project.id)).some((b) => b.status === "queued" || b.status === "rendering");
  if (active) throw new HttpError(409, "Beats are rendering — wait for them to finish before re-planning.");

  const target = Number(body.targetDurationSec) > 0 ? Number(body.targetDurationSec) : undefined;
  const plan = await planBeats(script, project, target);
  const repo = getRepo();
  await repo.updateProject(project.id, { script, status: "planned", final_video_path: null, final_srt_path: null, final_duration_sec: null });
  await repo.replaceBeats(project.id, draftsFromPlan(plan.beats, { ...project, script }));

  return json({ ...(await loadBundle(project.id)), plan: { source: plan.source, model: plan.model, warning: plan.warning } });
});
