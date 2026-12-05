"use client";

import { useEffect } from "react";
import { GPU_LABELS, MODEL_PROFILES, formatUsd, type PlanEstimate } from "@/lib/pricing";

interface Props {
  title: string;
  estimate: PlanEstimate;
  beatCount: number;
  flowPending?: number[];
  busy: boolean;
  error: string | null;
  onConfirm: () => void;
  onClose: () => void;
}

export function CostModal({ title, estimate, beatCount, flowPending = [], busy, error, onConfirm, onClose }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const caps = estimate.caps;
  const allowed = (caps?.allowed ?? true) && estimate.blocking.length === 0 && beatCount > 0;
  const byGroup = new Map<string, { count: number; usd: number; seconds: number }>();
  for (const l of estimate.lines) {
    if (l.usd === 0 && l.gpu_seconds === 0) continue;
    const k = `${MODEL_PROFILES[l.model_id].label} · ${GPU_LABELS[l.gpu_tier]}`;
    const g = byGroup.get(k) ?? { count: 0, usd: 0, seconds: 0 };
    g.count++;
    g.usd += l.usd;
    g.seconds += l.gpu_seconds;
    byGroup.set(k, g);
  }
  const cold = estimate.lines.reduce((s, l) => s + l.cold_start_usd, 0);

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-0 sm:place-items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="card max-h-[92dvh] w-full max-w-2xl overflow-y-auto rounded-b-none p-5 sm:rounded-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-lg font-semibold">{title}</h2>
            <p className="text-sm text-ink-400">Pre-flight estimate for {beatCount} beat(s). Nothing is sent to Modal until you confirm.</p>
          </div>
          <button className="btn-ghost min-h-8 px-2" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <table className="mt-4 w-full text-sm">
          <thead className="text-left text-xs text-ink-400">
            <tr>
              <th className="py-1 font-medium">Model · GPU</th>
              <th className="py-1 text-right font-medium">Beats</th>
              <th className="py-1 text-right font-medium">GPU-s</th>
              <th className="py-1 text-right font-medium">USD</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-700">
            {[...byGroup.entries()].map(([k, g]) => (
              <tr key={k}>
                <td className="py-1.5">{k}</td>
                <td className="py-1.5 text-right tabular-nums">{g.count}</td>
                <td className="py-1.5 text-right tabular-nums">{Math.round(g.seconds)}</td>
                <td className="py-1.5 text-right tabular-nums">{formatUsd(g.usd, 4)}</td>
              </tr>
            ))}
            <tr className="text-ink-400">
              <td className="py-1.5" colSpan={3}>incl. cold starts, weight loads & 20s scaledown</td>
              <td className="py-1.5 text-right tabular-nums">{formatUsd(cold, 4)}</td>
            </tr>
            {estimate.stitch && (
              <tr>
                <td className="py-1.5" colSpan={2}>CPU stitch (TTS + FFmpeg, {estimate.stitch.cpu_cores} cores) — at export</td>
                <td className="py-1.5 text-right tabular-nums">{estimate.stitch.core_seconds}</td>
                <td className="py-1.5 text-right tabular-nums">{formatUsd(estimate.stitch.usd, 4)}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-ink-600 font-semibold">
              <td className="pt-2" colSpan={3}>Estimated total</td>
              <td className="pt-2 text-right tabular-nums">{formatUsd(estimate.total_usd, 4)}</td>
            </tr>
          </tfoot>
        </table>

        {caps && (
          <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-ink-800 p-3">
              <div className="text-ink-400">This video</div>
              <div className="tabular-nums">
                ${caps.project_spent_usd.toFixed(2)} spent + {formatUsd(estimate.total_usd, 4)} → cap ${caps.per_video_cap_usd.toFixed(2)}
              </div>
            </div>
            <div className="rounded-lg bg-ink-800 p-3">
              <div className="text-ink-400">This month</div>
              <div className="tabular-nums">
                ${caps.monthly_spent_usd.toFixed(2)} + {formatUsd(estimate.total_usd, 4)} → cap ${caps.monthly_cap_usd.toFixed(2)}
              </div>
            </div>
          </div>
        )}

        {[...(caps?.reasons ?? []), ...estimate.blocking].map((r) => (
          <p key={r} className="mt-2 rounded-lg bg-rose-500/10 p-2 text-sm text-rose-300">⛔ {r}</p>
        ))}
        {flowPending.length > 0 && (
          <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-sm text-amber-200">
            Google Flow beats {flowPending.join(", ")} still need a clip upload before export.
          </p>
        )}
        {error && <p className="mt-2 text-sm text-rose-400">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!allowed || busy} onClick={onConfirm}>
            {busy ? "Dispatching…" : `Confirm & render · ${formatUsd(estimate.gpu_usd, 4)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
