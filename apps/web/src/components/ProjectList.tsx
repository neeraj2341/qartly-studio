import Link from "next/link";
import { formatDuration } from "@/lib/api-client";
import { FORMAT_INFO } from "@/lib/catalog";
import type { ProjectStatus, ProjectSummary } from "@/lib/types";

const STATUS_TONE: Record<ProjectStatus, string> = {
  draft: "bg-ink-700 text-ink-300",
  planned: "bg-sky-500/15 text-sky-300",
  rendering: "bg-amber-500/15 text-amber-300",
  stitching: "bg-amber-500/15 text-amber-300",
  exported: "bg-emerald-500/15 text-emerald-300",
  failed: "bg-rose-500/15 text-rose-300",
};

export function ProjectList({ projects }: { projects: ProjectSummary[] }) {
  if (!projects.length) {
    return (
      <div className="card grid place-items-center p-10 text-center text-ink-400">
        <p>No projects yet. Create your first video →</p>
      </div>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
      {projects.map((p) => (
        <li key={p.id}>
          <Link href={`/studio/${p.id}`} className="card block p-4 transition-colors hover:border-brand-400">
            <div className="flex items-start justify-between gap-2">
              <h3 className="line-clamp-2 font-medium">{p.title}</h3>
              <span className={`chip shrink-0 ${STATUS_TONE[p.status]}`}>{p.status}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-400">
              <span>{FORMAT_INFO[p.format].label}</span>
              <span>{p.aspect_ratio}</span>
              <span>{p.fps} fps</span>
              <span>{p.beat_count} beats</span>
              <span>{formatDuration(p.total_duration_sec)}</span>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <span className="text-ink-400">Motion {Math.round(p.motion_ratio * 100)}%</span>
              <span className="tabular-nums">
                ${p.spent_usd.toFixed(2)} <span className="text-ink-400">/ ${p.per_video_cap_usd.toFixed(2)}</span>
              </span>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}
