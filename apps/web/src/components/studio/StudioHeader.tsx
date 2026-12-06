"use client";

import Link from "next/link";
import { formatUsd } from "@/lib/pricing";
import type { Project, SpendSnapshot } from "@/lib/types";

export type Step = 1 | 2 | 3;

export const STEPS: { id: Step; title: string; short: string }[] = [
  { id: 1, title: "Script & Photos", short: "Script" },
  { id: 2, title: "Preview & Motion", short: "Preview" },
  { id: 3, title: "Export Video", short: "Export" },
];

interface Props {
  project: Project;
  spend: SpendSnapshot;
  step: Step;
  done: Record<Step, boolean>;
  working: boolean;
  onStep: (s: Step) => void;
  onRename: (title: string) => void;
}

export function StudioHeader({ project, spend, step, done, working, onStep, onRename }: Props) {
  const spent = spend.project_spent_usd ?? 0;
  const pct = Math.min(100, (spent / Math.max(0.01, project.per_video_cap_usd)) * 100);
  const tone = pct >= 100 ? "text-rose-300 border-rose-500/40" : pct > 80 ? "text-amber-300 border-amber-500/40" : "text-ink-100 border-ink-600";

  return (
    <div className="sticky top-14 z-20 border-b border-ink-700 bg-ink-900/95 backdrop-blur">
      <div className="mx-auto max-w-6xl px-3 sm:px-4">
        <div className="flex items-center gap-2 py-2.5 sm:gap-3">
          <Link href="/" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-ink-400 hover:bg-ink-800 hover:text-ink-100" aria-label="Back to projects">
            ←
          </Link>
          <input
            key={project.id + project.title}
            defaultValue={project.title}
            onBlur={(e) => {
              const t = e.target.value.trim();
              if (t && t !== project.title) onRename(t);
              else e.target.value = project.title;
            }}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            aria-label="Project title"
            className="min-w-0 flex-1 truncate rounded-lg border border-transparent bg-transparent px-2 py-1 text-base font-semibold hover:border-ink-700 focus:border-brand-400 focus:bg-ink-900 focus:outline-none sm:text-lg"
          />
          <span className="chip shrink-0 border border-ink-600 bg-ink-800 text-ink-300 max-sm:hidden">
            {project.aspect_ratio === "9:16" ? "▯" : "▭"} {project.aspect_ratio} · {project.resolution}
          </span>
          <span className="chip shrink-0 border border-ink-600 bg-ink-800 text-ink-300 sm:hidden">{project.aspect_ratio}</span>
          <span
            className={`relative shrink-0 overflow-hidden rounded-full border px-3 py-1 text-xs font-medium tabular-nums ${tone}`}
            title={`This month: $${spend.monthly_spent_usd.toFixed(2)} of $${spend.monthly_cap_usd.toFixed(2)} cloud credit`}
          >
            <span className="absolute inset-y-0 left-0 bg-brand-500/20 transition-all" style={{ width: `${pct}%` }} aria-hidden />
            <span className="relative">
              {formatUsd(spent, spent > 0 && spent < 0.1 ? 3 : 2)} <span className="text-ink-400">/ {formatUsd(project.per_video_cap_usd)}</span>
            </span>
          </span>
        </div>

        <nav className="-mb-px grid grid-cols-3 gap-1" aria-label="Steps">
          {STEPS.map((s) => {
            const active = s.id === step;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onStep(s.id)}
                aria-current={active ? "step" : undefined}
                className={`flex min-h-11 items-center justify-center gap-2 border-b-2 px-1 text-sm transition ${
                  active ? "border-brand-400 font-semibold text-ink-100" : "border-transparent text-ink-400 hover:text-ink-100"
                }`}
              >
                <span
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${
                    done[s.id] ? "bg-emerald-500/20 text-emerald-300" : active ? "bg-brand-500 text-white" : "bg-ink-700 text-ink-300"
                  }`}
                >
                  {done[s.id] ? "✓" : s.id}
                </span>
                <span className="max-sm:hidden">{s.title}</span>
                <span className="sm:hidden">{s.short}</span>
                {s.id === 2 && working && <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" aria-label="Generating" />}
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}
