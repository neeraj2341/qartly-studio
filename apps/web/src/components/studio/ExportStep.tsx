"use client";

import { formatDuration } from "@/lib/api-client";
import { getLanguage } from "@/lib/i18n";
import { YPP_DEADLINE, type LintIssue } from "@/lib/linter";
import { formatUsd } from "@/lib/pricing";
import type { Beat, Project, RenderJob, SpendSnapshot } from "@/lib/types";
import { CreditMeter } from "../CreditMeter";
import { downloadHref, fileSlug, jobBadge, jobLabel, TONE_CLASS } from "./ui";

interface Props {
  project: Project;
  beats: Beat[];
  jobs: RenderJob[];
  spend: SpendSnapshot;
  issues: LintIssue[];
  modalConfigured: boolean;
  storageMode: "supabase" | "memory";
  exportFresh: boolean;
  exporting: boolean;
  force: boolean;
  onForce: (v: boolean) => void;
  onPatch: (patch: Partial<Project>) => Promise<void>;
  onJumpToBeat: (index: number) => void;
}

/** Step 3: final player, quality checklist, voice & captions, downloads, activity. */
export function ExportStep(p: Props) {
  const { project } = p;
  const checks = p.issues.filter((i) => i.rule !== "unrendered_beat");
  const blocking = checks.some((i) => i.severity === "error");
  const name = fileSlug(project.title);

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-4">
        <section className="card p-4">
          <div className="mb-3 flex items-baseline justify-between gap-2">
            <h2 className="font-semibold">Your video</h2>
            {project.final_duration_sec != null && <span className="text-xs text-ink-400">{formatDuration(project.final_duration_sec)}</span>}
          </div>
          {project.final_video_url ? (
            <>
              <video
                key={project.final_video_url}
                src={project.final_video_url}
                controls
                playsInline
                className={`w-full rounded-xl bg-black ${project.aspect_ratio === "9:16" ? "mx-auto max-h-[70dvh] w-auto" : ""}`}
              />
              {!p.exportFresh && !p.exporting && (
                <p className="mt-2 text-xs text-amber-300">Scenes changed since this export. Use “Stitch &amp; Export” below for an updated video.</p>
              )}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <a className="btn-ghost" href={downloadHref(project.final_video_url, `${name}.mp4`)} download>⬇ MP4 video</a>
                {project.final_srt_url ? (
                  <a className="btn-ghost" href={downloadHref(project.final_srt_url, `${name}.srt`)} download>⬇ SRT captions</a>
                ) : (
                  <span className="btn-ghost opacity-50">No captions</span>
                )}
              </div>
            </>
          ) : (
            <div className={`grid place-items-center rounded-xl border border-dashed border-ink-600 bg-ink-900 p-6 text-center text-sm text-ink-400 ${project.aspect_ratio === "9:16" ? "mx-auto aspect-[9/16] max-h-[50dvh]" : "aspect-video"}`}>
              {p.exporting ? "Putting your video together… usually under a minute." : "Your finished video appears here after you export."}
            </div>
          )}
        </section>

        <section className="card space-y-3 p-4">
          <h2 className="font-semibold">Voice &amp; captions</h2>
          <div>
            <label className="label" htmlFor="ex-voice">Narrator voice</label>
            <select id="ex-voice" className="input" value={project.voice} onChange={(e) => p.onPatch({ voice: e.target.value })}>
              {getLanguage(project.language).voices.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </select>
          </div>
          <label className="flex min-h-10 items-center gap-3 text-sm">
            <input type="checkbox" checked={project.burn_captions} onChange={(e) => p.onPatch({ burn_captions: e.target.checked })} />
            Show captions on the video <span className="text-xs text-ink-400">(a UTF-8 SRT file is always included)</span>
          </label>
          <p className="text-[11px] text-ink-500">Voices speak {getLanguage(project.language).label}. Change the video language in step 1.</p>
        </section>
      </div>

      <div className="space-y-4">
        <section className="card space-y-2 p-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="font-semibold">Quality check</h2>
            <span className="text-[11px] text-ink-400">YouTube YPP · {YPP_DEADLINE}</span>
          </div>
          {checks.length === 0 ? (
            <p className="rounded-lg bg-emerald-500/10 p-2.5 text-sm text-emerald-300">✓ Looks good. Nothing to fix.</p>
          ) : (
            <ul className="space-y-1.5">
              {checks.map((i) => (
                <li
                  key={i.rule + i.message}
                  className={`rounded-lg p-2.5 text-xs ${i.severity === "error" ? "bg-rose-500/10 text-rose-200" : i.severity === "warning" ? "bg-amber-500/10 text-amber-100" : "bg-sky-500/10 text-sky-100"}`}
                >
                  {i.message}
                  {i.beatIndexes.length > 0 && (
                    <button type="button" className="ml-1 underline" onClick={() => p.onJumpToBeat(i.beatIndexes[0])}>
                      Open scene {i.beatIndexes[0] + 1}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {blocking && (
            <label className="flex items-center gap-2 pt-1 text-xs text-amber-200">
              <input type="checkbox" checked={p.force} onChange={(e) => p.onForce(e.target.checked)} />
              Export anyway, ignoring these warnings
            </label>
          )}
        </section>

        <section className="card p-4">
          <CreditMeter spend={p.spend} compact />
          <p className="mt-2 text-xs text-ink-400">
            This video: <span className="tabular-nums text-ink-100">{formatUsd(p.spend.project_spent_usd ?? 0, (p.spend.project_spent_usd ?? 0) > 0 && (p.spend.project_spent_usd ?? 0) < 0.1 ? 3 : 2)}</span> of your{" "}
            {formatUsd(project.per_video_cap_usd)} limit.
          </p>
          {!p.modalConfigured && <p className="mt-2 text-xs text-amber-300">Cloud rendering isn’t connected, so prices are estimates only.</p>}
          {p.storageMode === "memory" && <p className="mt-2 text-xs text-amber-300">Temporary storage mode: connect Supabase to generate videos.</p>}
        </section>

        {p.jobs.length > 0 && (
          <section className="card p-4">
            <h2 className="mb-2 font-semibold">Activity</h2>
            <ul className="max-h-64 space-y-1 overflow-y-auto text-xs">
              {p.jobs.slice(0, 20).map((j) => {
                const badge = jobBadge(j.status);
                return (
                  <li key={j.id} className="flex items-center justify-between gap-2 border-b border-ink-700 py-1.5 last:border-0" title={j.error ?? undefined}>
                    <span className="truncate">{jobLabel(j, p.beats)}</span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={`chip ${TONE_CLASS[badge.tone]}`}>{badge.label}</span>
                      <span className="w-14 text-right tabular-nums text-ink-300">
                        {j.actual_usd != null ? formatUsd(j.actual_usd, 3) : `~${formatUsd(j.estimated_usd, 3)}`}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
