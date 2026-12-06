import type { ActivityItem } from "@/lib/billing/catalog";
import { getAccountStore } from "@/lib/billing/store";
import { getRepo } from "@/lib/db";
import { requireViewer } from "@/lib/entitlements";
import { json, route } from "@/lib/http";

export const dynamic = "force-dynamic";

const REASON: Record<string, string> = {
  signup_bonus: "Welcome credits",
  purchase: "Credits purchased",
  subscription_grant: "Monthly plan credits",
  dispatch: "Used",
  refund: "Returned",
  adjust: "Adjustment",
};
const JOB: Record<string, string> = { beat: "Scene render", reroll: "Scene re-try", stitch: "Video export" };

/** Usage history: wallet movements + render/export jobs, newest first. */
export const GET = route(async () => {
  const v = await requireViewer();
  const repo = getRepo();
  const [txns, jobs, projects] = await Promise.all([
    getAccountStore().transactions(v.account.id, 60),
    repo.listAccountJobs(v.account.id, 60),
    repo.listProjects(v.account.id),
  ]);
  const title = new Map(projects.map((p) => [p.id, p.title]));
  const items: ActivityItem[] = [
    ...txns.map((t) => ({
      id: `t-${t.id}`,
      at: t.created_at,
      kind: "credit" as const,
      title: REASON[t.reason] ?? t.reason,
      detail: [t.note, t.project_id ? title.get(t.project_id) : null].filter(Boolean).join(" · "),
      credits: t.delta,
      project_id: t.project_id,
    })),
    ...jobs.map((j) => ({
      id: `j-${j.id}`,
      at: j.created_at,
      kind: "job" as const,
      title: JOB[j.kind] ?? j.kind,
      detail: title.get(j.project_id) ?? "Deleted project",
      credits: null,
      project_id: j.project_id,
      status: j.status,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return json({ items: items.slice(0, 100) });
});
