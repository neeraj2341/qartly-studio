import { getRepo, isSupabaseConfigured } from "@/lib/db";
import { BUCKET } from "@/lib/db/supabase-repo";
import { getViewer, paywallEnabled, projectScope, requireOwnedProject } from "@/lib/entitlements";
import { HttpError, json, route } from "@/lib/http";

export const dynamic = "force-dynamic";

export interface MediaRow {
  project_id: string;
  title: string;
  updated_at: string;
  status: string;
  duration_sec: number | null;
  video_url: string | null;
  srt_url: string | null;
  asset_count: number;
  spent_usd: number;
}

/** Exports + uploaded photos per project, with fresh signed download links. */
export const GET = route(async () => {
  if (paywallEnabled() && !(await getViewer()).account) throw new HttpError(401, "Sign in to see your media.", { code: "sign_in_required" });
  const repo = getRepo();
  const projects = await repo.listProjects(await projectScope());
  const paths = projects.flatMap((p) => [p.final_video_path, p.final_srt_path]).filter((x): x is string => !!x);
  const urls = paths.length ? await repo.signUrls(paths, 3600) : {};
  const counts = await Promise.all(projects.map((p) => repo.listAssets(p.id).then((a) => a.length)));
  const rows: MediaRow[] = projects.map((p, i) => ({
    project_id: p.id,
    title: p.title,
    updated_at: p.updated_at,
    status: p.status,
    duration_sec: p.final_duration_sec,
    video_url: p.final_video_path ? urls[p.final_video_path] ?? null : null,
    srt_url: p.final_srt_path ? urls[p.final_srt_path] ?? null : null,
    asset_count: counts[i],
    spent_usd: p.spent_usd,
  }));
  return json({ rows, storage: isSupabaseConfigured() ? "supabase" : "memory" });
});

/** Deletes a project's exported MP4 + SRT (the project and its scenes stay). */
export const DELETE = route(async (req: Request) => {
  const projectId = new URL(req.url).searchParams.get("projectId");
  if (!projectId) throw new HttpError(400, "projectId is required");
  const project = await requireOwnedProject(projectId);
  if (project.status === "stitching") throw new HttpError(409, "An export is running — wait for it to finish.");
  const repo = getRepo();
  await repo.removeObjects([project.final_video_path, project.final_srt_path].filter((x): x is string => !!x), BUCKET);
  await repo.updateProject(project.id, {
    final_video_path: null,
    final_srt_path: null,
    final_duration_sec: null,
    status: project.status === "exported" ? "planned" : project.status,
  });
  return json({ ok: true });
});
