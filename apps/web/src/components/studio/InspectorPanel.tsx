"use client";

import { useState } from "react";
import { formatDuration } from "@/lib/api-client";
import { hasBlockingIssues, YPP_DEADLINE, type LintIssue } from "@/lib/linter";
import { estimateBeats, estimateStitch, formatUsd } from "@/lib/pricing";
import { usesSourceStill } from "@/lib/source-image";
import type { Beat, Project, RenderJob, SpendSnapshot } from "@/lib/types";
import { CreditMeter } from "../CreditMeter";

interface Props {
  project: Project;
  beats: Beat[];
  jobs: RenderJob[];
  spend: SpendSnapshot;
  issues: LintIssue[];
  modalConfigured: boolean;
  storageMode: "supabase" | "memory";
  estimating: boolean;
  stitching: boolean;
  onEstimate: (includeReady: boolean) => void;
  onStitch: (force: boolean) => Promise<void>;
  onJumpToBeat: (index: number) => void;
}

const SEVERITY_STYLE = {
  error: "border-rose-500/30 bg-rose-500/10 text-rose-200",
  warning: "border-amber-500/30 bg-amber-500/10 text-amber-100",
  info: "border-sky-500/30 bg-sky-500/10 text-sky-100",
} as const;

export function InspectorPanel(p: Props) {
  const [force, setForce] = useState(false);
  const total = p.beats.reduce((s, b) => s + b.duration_sec, 0);
  const pending = p.beats.filter(
    (b) => b.status !== "ready" && b.model_id !== "google_flow" && !usesSourceStill(b) && b.status !== "queued" && b.status !== "rendering",
  );
  const ready = p.beats.filter((b) => b.status === "ready").length;
  const active = p.beats.filter((b) => b.status === "queued" || b.status === "rendering").length;
  const fullEstimate = estimateBeats(p.beats.filter((b) => b.model_id !== "google_flow"), p.project);
  const stitchEst = estimateStitch(p.beats, p.project);
  const blocking = hasBlockingIssues(p.issues);
  const onlyUnrendered = p.issues.every((i) => i.severity !== "error" || i.rule === "unrendered_beat");
  const stitchActive = p.jobs.some((j) => j.kind === "stitch" && (j.status === "queued" || j.status === "submitted" || j.status === "running"));
  const projectSpent = p.spend.project_spent_usd ?? 0;
  const capPct = Math.min(100, (projectSpent / Math.max(0.01, p.project.per_video_cap_usd)) * 100);

  return (
    <div className="space-y-4">
      <CreditMeter spend={p.spend} />

      <section className="card space-y-3 p-3">
        <div className="flex items-baseline justify-between">
          <span className="label">This video</span>
          <span className="text-sm tabular-nums">
            ${projectSpent.toFixed(2)} <span className="text-ink-400">/ ${p.project.per_video_cap_usd.toFixed(2)} cap</span>
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded bg-ink-700">
          <div className={`h-full ${capPct > 90 ? "bg-rose-500" : "bg-brand-400"}`} style={{ width: `${capPct}%` }} />
        </div>
        <dl className="grid grid-cols-3 gap-2 text-center text-xs">
          <div className="rounded-lg bg-ink-800 p-2"><dt className="text-ink-400">Length</dt><dd className="font-semibold">{formatDuration(total)}</dd></div>
          <div className="rounded-lg bg-ink-800 p-2"><dt className="text-ink-400">Ready</dt><dd className="font-semibold">{ready}/{p.beats.length}</dd></div>
          <div className="rounded-lg bg-ink-800 p-2"><dt className="text-ink-400">Full render</dt><dd className="font-semibold">{formatUsd(fullEstimate.gpu_usd)}</dd></div>
        </dl>
        {!p.modalConfigured && <p className="text-xs text-amber-300">Modal isn’t configured — estimates work, dispatch is disabled.</p>}
        {p.storageMode === "memory" && <p className="text-xs text-amber-300">Memory store: GPU renders need Supabase configured.</p>}
        <button className="btn-primary w-full" disabled={p.estimating || !p.beats.length || pending.length === 0} onClick={() => p.onEstimate(false)}>
          {p.estimating ? "Estimating…" : active ? `Rendering ${active} beat(s)…` : `Pre-flight & render ${pending.length} beat(s)`}
        </button>
        <button className="btn-ghost w-full text-xs" disabled={p.estimating || !p.beats.length} onClick={() => p.onEstimate(true)}>
          Re-render everything (incl. ready beats)
        </button>
      </section>

      <section className="card space-y-2 p-3">
        <div className="flex items-baseline justify-between">
          <span className="label">YouTube quality check</span>
          <span className="text-[11px] text-ink-400">YPP standards · {YPP_DEADLINE}</span>
        </div>
        {p.issues.length === 0 ? (
          <p className="text-sm text-emerald-300">✓ No issues found.</p>
        ) : (
          <ul className="space-y-1.5">
            {p.issues.map((i) => (
              <li key={i.rule + i.message} className={`rounded-lg border p-2 text-xs ${SEVERITY_STYLE[i.severity]}`}>
                {i.message}
                {i.beatIndexes.length > 0 && (
                  <button className="ml-1 underline" onClick={() => p.onJumpToBeat(i.beatIndexes[0])}>
                    Go to beat {i.beatIndexes[0] + 1}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card space-y-3 p-3">
        <span className="label">Export · MP4 + SRT</span>
        <p className="text-xs text-ink-400">
          CPU stitch: edge-tts narration, Ken Burns on stills, FPS/resolution normalize, audio mix, captions. Est. {formatUsd(stitchEst.usd, 4)} (~{formatDuration(stitchEst.wall_seconds)}).
        </p>
        {blocking && onlyUnrendered === false && (
          <label className="flex items-center gap-2 text-xs text-amber-200">
            <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
            Export anyway (ignore quality errors)
          </label>
        )}
        <button
          className="btn-primary w-full"
          disabled={p.stitching || stitchActive || !p.beats.length || ready < p.beats.length || (blocking && !onlyUnrendered && !force)}
          onClick={() => p.onStitch(force)}
        >
          {stitchActive || p.project.status === "stitching" ? "Stitching on Modal…" : p.stitching ? "Dispatching…" : "Stitch & export"}
        </button>
        {p.project.final_video_url && (
          <div className="space-y-2">
            <video
              src={p.project.final_video_url}
              controls
              playsInline
              className={`w-full rounded-lg bg-black ${p.project.aspect_ratio === "9:16" ? "mx-auto max-h-96 w-auto" : ""}`}
            />
            <div className="grid grid-cols-2 gap-2">
              <a className="btn-ghost" href={p.project.final_video_url} download target="_blank" rel="noreferrer">⬇ MP4</a>
              {p.project.final_srt_url && <a className="btn-ghost" href={p.project.final_srt_url} download target="_blank" rel="noreferrer">⬇ SRT</a>}
            </div>
            {p.project.final_duration_sec && <p className="text-center text-xs text-ink-400">Final length {formatDuration(p.project.final_duration_sec)}</p>}
          </div>
        )}
      </section>

      {p.jobs.length > 0 && (
        <section className="card p-3">
          <span className="label">Recent jobs</span>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto text-xs">
            {p.jobs.slice(0, 25).map((j) => (
              <li key={j.id} className="flex justify-between gap-2 border-b border-ink-700 py-1 last:border-0">
                <span className="truncate">
                  {j.kind}
                  {j.beat_id ? ` · beat ${(p.beats.find((b) => b.id === j.beat_id)?.index ?? -1) + 1}` : ""} · {j.gpu_tier} ·{" "}
                  <span className={j.status === "failed" ? "text-rose-400" : j.status === "succeeded" ? "text-emerald-300" : "text-amber-300"}>{j.status}</span>
                </span>
                <span className="shrink-0 tabular-nums text-ink-300">
                  {j.actual_usd != null ? formatUsd(j.actual_usd, 4) : `~${formatUsd(j.estimated_usd, 4)}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
