"use client";

import { useEffect } from "react";
import type { CreditQuote } from "@/components/studio/ui";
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
  credits?: CreditQuote | null;
  onTopUp?: () => void;
}

export function CostModal({ title, estimate, beatCount, flowPending = [], busy, error, onConfirm, onClose, credits, onTopUp }: Props) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const caps = estimate.caps;
  const short = Boolean(credits?.enforced && credits.balance !== null && credits.balance < credits.needed);
  const allowed = (caps?.allowed ?? true) && estimate.blocking.length === 0 && beatCount > 0;
  const showCredits = Boolean(credits && (credits.enforced || credits.founder));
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
            <p className="text-sm text-ink-400">Estimated cost for {beatCount} scene{beatCount === 1 ? "" : "s"}. Nothing is generated or charged until you confirm.</p>
          </div>
          <button className="btn-ghost min-h-8 px-2" onClick={onClose} aria-label="Close">✕</button>
        </div>

        <table className="mt-4 w-full text-sm">
          <thead className="text-left text-xs text-ink-400">
            <tr>
              <th className="py-1 font-medium">AI model · computer</th>
              <th className="py-1 text-right font-medium">Scenes</th>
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
              <td className="py-1.5" colSpan={3}>incl. start-up time for the cloud computers</td>
              <td className="py-1.5 text-right tabular-nums">{formatUsd(cold, 4)}</td>
            </tr>
            {estimate.stitch && (
              <tr>
                <td className="py-1.5" colSpan={2}>Final export (voiceover, captions, joining scenes), charged at export</td>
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

        {showCredits && credits && (
          <div className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg p-3 text-sm ${short ? "bg-amber-500/10 text-amber-100" : "bg-brand-500/10"}`}>
            <span>
              Uses <span className="font-semibold tabular-nums">{credits.needed} credits</span>
              {credits.founder ? " · founder account, not charged" : credits.balance !== null ? ` · you have ${credits.balance}` : ""}
              <span className="block text-xs text-ink-400">Export is charged separately when you export. Failed scenes are refunded.</span>
            </span>
            {short && onTopUp && (
              <button type="button" className="btn-primary min-h-10" onClick={onTopUp}>Add credits</button>
            )}
          </div>
        )}

        {caps && (
          <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg bg-ink-800 p-3">
              <div className="text-ink-400">This video</div>
              <div className="tabular-nums">
                {formatUsd(caps.project_spent_usd, 2)} spent + {formatUsd(estimate.total_usd, 4)} → cap {formatUsd(caps.per_video_cap_usd, 2)}
              </div>
            </div>
            <div className="rounded-lg bg-ink-800 p-3">
              <div className="text-ink-400">This month</div>
              <div className="tabular-nums">
                {formatUsd(caps.monthly_spent_usd, 2)} + {formatUsd(estimate.total_usd, 4)} → cap {formatUsd(caps.monthly_cap_usd, 2)}
              </div>
            </div>
          </div>
        )}

        {[...(caps?.reasons ?? []), ...estimate.blocking].map((r) => (
          <p key={r} className="mt-2 rounded-lg bg-rose-500/10 p-2 text-sm text-rose-300">⛔ {r}</p>
        ))}
        {flowPending.length > 0 && (
          <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-sm text-amber-200">
            Scene{flowPending.length > 1 ? "s" : ""} {flowPending.join(", ")} still need{flowPending.length > 1 ? "" : "s"} a Google Flow clip before export.
          </p>
        )}
        {error && <p className="mt-2 text-sm text-rose-400">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost min-h-11" onClick={onClose}>Cancel</button>
          <button className="btn-primary min-h-11" disabled={!allowed || busy || short} onClick={onConfirm}>
            {busy ? "Starting…" : credits?.enforced ? `Generate · ${credits.needed} credits` : `Generate · ${formatUsd(estimate.gpu_usd, 3)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
