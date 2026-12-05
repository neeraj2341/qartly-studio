"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, formatDuration } from "@/lib/api-client";
import { lintBeats, type LintIssue } from "@/lib/linter";
import type { PlanEstimate } from "@/lib/pricing";
import type { Beat, Project, ProjectBundle } from "@/lib/types";
import { BeatCard, type RerollOpts } from "./BeatCard";
import { CostModal } from "./CostModal";
import { InspectorPanel } from "./InspectorPanel";
import { ScriptPanel } from "./ScriptPanel";

type Tab = "script" | "beats" | "export";
interface Toast {
  kind: "error" | "info";
  text: string;
}
interface PendingDispatch {
  estimate: PlanEstimate;
  beatCount: number;
  flowPending: number[];
  includeReady: boolean;
}

export function Studio({ projectId }: { projectId: string }) {
  const [bundle, setBundle] = useState<ProjectBundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("beats");
  const [toast, setToast] = useState<Toast | null>(null);
  const [planning, setPlanning] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [pending, setPending] = useState<PendingDispatch | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [stitching, setStitching] = useState(false);

  const notify = useCallback((t: Toast) => {
    setToast(t);
    setTimeout(() => setToast((cur) => (cur === t ? null : cur)), t.kind === "error" ? 9000 : 4000);
  }, []);
  const fail = useCallback((e: unknown) => notify({ kind: "error", text: (e as Error).message }), [notify]);

  const refresh = useCallback(async () => {
    try {
      setBundle(await api<ProjectBundle>(`/api/projects/${projectId}`));
      setLoadError(null);
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const active = useMemo(() => {
    if (!bundle) return false;
    return (
      bundle.beats.some((b) => b.status === "queued" || b.status === "rendering") ||
      bundle.project.status === "stitching" ||
      bundle.jobs.some((j) => j.status === "queued" || j.status === "submitted" || j.status === "running")
    );
  }, [bundle]);

  // Poll while Modal is working.
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => document.visibilityState === "visible" && void refresh(), 4000);
    return () => clearInterval(t);
  }, [active, refresh]);

  const issues: LintIssue[] = useMemo(() => (bundle ? lintBeats(bundle.beats) : []), [bundle]);
  const issuesByBeat = useMemo(() => {
    const m = new Map<number, LintIssue[]>();
    for (const i of issues) {
      if (i.rule === "unrendered_beat") continue;
      for (const idx of i.beatIndexes) m.set(idx, [...(m.get(idx) ?? []), i]);
    }
    return m;
  }, [issues]);

  const replaceBeat = useCallback((b: Beat) => {
    setBundle((cur) => (cur ? { ...cur, beats: cur.beats.map((x) => (x.id === b.id ? b : x)) } : cur));
  }, []);

  const patchProject = useCallback(
    async (patch: Partial<Project>) => {
      try {
        setBundle(await api<ProjectBundle>(`/api/projects/${projectId}`, { method: "PATCH", body: patch }));
      } catch (e) {
        fail(e);
      }
    },
    [projectId, fail],
  );

  const patchBeat = useCallback(
    async (id: string, patch: Partial<Beat>) => {
      try {
        const { beat } = await api<{ beat: Beat }>(`/api/beats/${id}`, { method: "PATCH", body: patch });
        replaceBeat(beat);
      } catch (e) {
        fail(e);
      }
    },
    [replaceBeat, fail],
  );

  const plan = useCallback(
    async (script: string, targetDurationSec?: number) => {
      if (bundle?.beats.length && !window.confirm(`Replace all ${bundle.beats.length} beats with a fresh plan?`)) return;
      setPlanning(true);
      try {
        const res = await api<ProjectBundle & { plan: { source: string; warning?: string; model?: string } }>("/api/beats/plan", {
          body: { projectId, script, targetDurationSec },
        });
        setBundle(res);
        setTab("beats");
        notify(
          res.plan.warning
            ? { kind: "error", text: res.plan.warning }
            : { kind: "info", text: `Planned ${res.beats.length} beats with ${res.plan.model ?? res.plan.source}.` },
        );
      } catch (e) {
        fail(e);
      } finally {
        setPlanning(false);
      }
    },
    [bundle?.beats.length, projectId, notify, fail],
  );

  const openEstimate = useCallback(
    async (includeReady: boolean) => {
      setEstimating(true);
      setDispatchError(null);
      try {
        const res = await api<{ estimate: PlanEstimate; beat_count: number; flow_pending: number[] }>("/api/jobs/dispatch", {
          body: { projectId, dryRun: true, includeReady },
        });
        setPending({ estimate: res.estimate, beatCount: res.beat_count, flowPending: res.flow_pending, includeReady });
      } catch (e) {
        fail(e);
      } finally {
        setEstimating(false);
      }
    },
    [projectId, fail],
  );

  const confirmDispatch = useCallback(async () => {
    if (!pending) return;
    setDispatching(true);
    setDispatchError(null);
    try {
      const res = await api<{ bundle: ProjectBundle; results: { ok: boolean; error?: string }[] }>("/api/jobs/dispatch", {
        body: { projectId, includeReady: pending.includeReady, confirmedTotalUsd: pending.estimate.gpu_usd },
      });
      setBundle(res.bundle);
      setPending(null);
      const failed = res.results.filter((r) => !r.ok);
      notify(
        failed.length
          ? { kind: "error", text: `${failed.length} beat(s) failed to dispatch: ${failed[0].error}` }
          : { kind: "info", text: `Dispatched ${res.results.length} beat(s) to Modal.` },
      );
    } catch (e) {
      const err = e as ApiError;
      const details = err.details as { estimate?: PlanEstimate } | undefined;
      if (details?.estimate) setPending((p) => (p ? { ...p, estimate: details.estimate! } : p));
      setDispatchError(err.message);
    } finally {
      setDispatching(false);
    }
  }, [pending, projectId, notify]);

  const rerollEstimate = useCallback(
    async (beatId: string, opts: RerollOpts) =>
      (await api<{ estimate: PlanEstimate }>("/api/jobs/reroll", { body: { beatId, ...opts, dryRun: true } })).estimate,
    [],
  );

  const reroll = useCallback(
    async (beatId: string, opts: RerollOpts) => {
      const res = await api<{ bundle: ProjectBundle }>("/api/jobs/reroll", { body: { beatId, ...opts } });
      setBundle(res.bundle);
      notify({ kind: "info", text: "Re-roll dispatched. Only this beat re-renders; the CPU stitch re-runs when it lands." });
    },
    [notify],
  );

  const stitch = useCallback(
    async (force: boolean) => {
      setStitching(true);
      try {
        const res = await api<{ bundle: ProjectBundle }>("/api/jobs/stitch", { body: { projectId, force } });
        setBundle(res.bundle);
        notify({ kind: "info", text: "Stitch dispatched to Modal (CPU)." });
      } catch (e) {
        fail(e);
      } finally {
        setStitching(false);
      }
    },
    [projectId, notify, fail],
  );

  const jumpToBeat = useCallback((index: number) => {
    setTab("beats");
    requestAnimationFrame(() => document.getElementById(`beat-${index}`)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }, []);

  if (loadError && !bundle) {
    return (
      <main className="grid min-h-[60dvh] place-items-center p-6 text-center">
        <div>
          <p className="text-rose-400">{loadError}</p>
          <Link href="/" className="btn-ghost mt-4">← Dashboard</Link>
        </div>
      </main>
    );
  }
  if (!bundle) return <main className="grid min-h-[60dvh] place-items-center text-ink-400">Loading studio…</main>;

  const { project, beats } = bundle;
  const total = beats.reduce((s, b) => s + b.duration_sec, 0);
  const pane = (t: Tab) => (tab === t ? "block" : "hidden") + " lg:block lg:h-full lg:overflow-y-auto";

  return (
    <main className="mx-auto max-w-[1800px] pb-20 lg:h-[calc(100dvh-3.5rem)] lg:pb-0">
      <div className="lg:grid lg:h-full lg:grid-cols-[340px_minmax(0,1fr)_360px] lg:gap-4 lg:p-4">
        <aside className={`${pane("script")} p-3 lg:p-0`}>
          <ScriptPanel project={project} beats={beats} planning={planning} locked={active} onPatch={patchProject} onPlan={plan} />
        </aside>

        <section className={`${pane("beats")} p-3 lg:p-0 lg:pr-1`}>
          <div className="sticky top-0 z-10 -mx-1 mb-3 flex items-center justify-between bg-ink-900/95 px-1 py-2 backdrop-blur">
            <div>
              <h1 className="font-semibold">Timeline</h1>
              <p className="text-xs text-ink-400">
                {beats.length} beats · {formatDuration(total)} · {beats.filter((b) => b.render_mode === "ai_motion").length} motion /{" "}
                {beats.filter((b) => b.render_mode === "still_ken_burns").length} still
              </p>
            </div>
            {active && <span className="chip bg-amber-500/15 text-amber-300">● Modal working…</span>}
          </div>
          {beats.length === 0 ? (
            <div className="card grid place-items-center p-10 text-center text-sm text-ink-400">
              <p>
                Paste a script in the <button className="underline lg:no-underline" onClick={() => setTab("script")}>Script</button> panel and
                generate beats.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {/* Mini timeline strip */}
              <div className="flex h-3 overflow-hidden rounded-full bg-ink-800" aria-hidden>
                {beats.map((b) => (
                  <button
                    key={b.id}
                    title={`Beat ${b.index + 1} · ${b.duration_sec}s · ${b.render_mode}`}
                    onClick={() => jumpToBeat(b.index)}
                    style={{ flexGrow: b.duration_sec }}
                    className={`border-r border-ink-900 last:border-0 ${
                      b.model_id === "google_flow" ? "bg-violet-400" : b.render_mode === "ai_motion" ? "bg-motion-400" : "bg-still-400"
                    } ${b.status === "ready" ? "" : "opacity-40"}`}
                  />
                ))}
              </div>
              {beats.map((b) => (
                <BeatCard
                  key={b.id}
                  beat={b}
                  project={project}
                  issues={issuesByBeat.get(b.index) ?? []}
                  onPatch={patchBeat}
                  onReplace={replaceBeat}
                  onRerollEstimate={rerollEstimate}
                  onReroll={reroll}
                />
              ))}
            </div>
          )}
        </section>

        <aside className={`${pane("export")} p-3 lg:p-0`}>
          <InspectorPanel
            project={project}
            beats={beats}
            jobs={bundle.jobs}
            spend={bundle.spend}
            issues={issues}
            modalConfigured={bundle.modal_configured}
            storageMode={bundle.storage_mode}
            estimating={estimating}
            stitching={stitching}
            onEstimate={openEstimate}
            onStitch={stitch}
            onJumpToBeat={jumpToBeat}
          />
        </aside>
      </div>

      {/* Mobile / tablet-portrait tab bar */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-3 border-t border-ink-700 bg-ink-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {(["script", "beats", "export"] as Tab[]).map((t) => (
          <button key={t} onClick={() => setTab(t)} className={`min-h-14 text-sm font-medium capitalize ${tab === t ? "text-brand-400" : "text-ink-400"}`}>
            {t === "script" ? "✍ Script" : t === "beats" ? `🎞 Beats (${beats.length})` : `💲 Cost & Export${issues.some((i) => i.severity === "error") ? " •" : ""}`}
          </button>
        ))}
      </nav>

      {pending && (
        <CostModal
          title={pending.includeReady ? "Re-render all beats" : "Pre-flight cost breakdown"}
          estimate={pending.estimate}
          beatCount={pending.beatCount}
          flowPending={pending.flowPending}
          busy={dispatching}
          error={dispatchError}
          onConfirm={confirmDispatch}
          onClose={() => setPending(null)}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 left-1/2 z-50 w-[min(92vw,560px)] -translate-x-1/2 rounded-xl border p-3 text-sm shadow-xl lg:bottom-6 ${
            toast.kind === "error" ? "border-rose-500/40 bg-rose-950 text-rose-100" : "border-emerald-500/40 bg-emerald-950 text-emerald-100"
          }`}
          onClick={() => setToast(null)}
        >
          {toast.text}
        </div>
      )}
    </main>
  );
}
