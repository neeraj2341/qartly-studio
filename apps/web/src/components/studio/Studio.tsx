"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UpgradeModal, type UpgradeReason } from "@/components/billing/UpgradeModal";
import { api, ApiError, formatDuration } from "@/lib/api-client";
import { creditsForUsd, estimateCredits } from "@/lib/billing/catalog";
import { getLanguage } from "@/lib/i18n";
import { useAccount } from "@/lib/use-account";
import { lintBeats, type LintIssue } from "@/lib/linter";
import { estimateBeats, estimateStitch, formatUsd, type PlanEstimate } from "@/lib/pricing";
import { hasVisual } from "@/lib/source-image";
import type { Beat, Project, ProjectAsset, ProjectBundle } from "@/lib/types";
import { ActionBar, type Cta, type MenuItem } from "./ActionBar";
import { AssetTray } from "./AssetTray";
import { BeatCard, type RerollOpts } from "./BeatCard";
import { CostModal } from "./CostModal";
import { ExportStep } from "./ExportStep";
import { MotionStep } from "./MotionStep";
import { ScriptStep } from "./ScriptStep";
import { StudioHeader, type Step } from "./StudioHeader";
import { beatsToGenerate, downloadHref, fileSlug, isBusy, type CreditQuote } from "./ui";

interface Toast {
  kind: "error" | "info";
  text: string;
}
interface PendingDispatch {
  estimate: PlanEstimate;
  beatCount: number;
  flowPending: number[];
  includeReady: boolean;
  credits: CreditQuote | null;
}

/** 401/402 from paid routes carry {code} → open the upgrade modal instead of a toast. */
function upgradeReason(e: unknown): UpgradeReason | null {
  if (!(e instanceof ApiError)) return null;
  const d = e.details as { code?: string; needed?: number; balance?: number } | undefined;
  if (d?.code === "credits_required" || d?.code === "sign_in_required") return { code: d.code, needed: d.needed, balance: d.balance, message: e.message };
  return null;
}

const JOB_ACTIVE = new Set(["queued", "submitted", "running"]);

function triggerDownload(href: string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = "";
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function Studio({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [bundle, setBundle] = useState<ProjectBundle | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(1);
  const stepChosen = useRef(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const [planning, setPlanning] = useState(false);
  const [estimating, setEstimating] = useState(false);
  const [pending, setPending] = useState<PendingDispatch | null>(null);
  const [dispatching, setDispatching] = useState(false);
  const [dispatchError, setDispatchError] = useState<string | null>(null);
  const [stitching, setStitching] = useState(false);
  const [force, setForce] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [upgrade, setUpgrade] = useState<UpgradeReason | null>(null);
  const { account, refresh: refreshAccount } = useAccount();
  const paywall = Boolean(account?.paywall && !account.founder);

  const notify = useCallback((t: Toast) => {
    setToast(t);
    setTimeout(() => setToast((cur) => (cur === t ? null : cur)), t.kind === "error" ? 9000 : 4000);
  }, []);
  const fail = useCallback(
    (e: unknown) => {
      const up = upgradeReason(e);
      if (up) setUpgrade(up);
      else notify({ kind: "error", text: (e as Error).message });
    },
    [notify],
  );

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
    return bundle.beats.some(isBusy) || bundle.project.status === "stitching" || bundle.jobs.some((j) => JOB_ACTIVE.has(j.status));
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

  /** The export is current if nothing changed after the last successful stitch finished. */
  const exportFresh = useMemo(() => {
    if (!bundle?.project.final_video_url || bundle.project.status !== "exported") return false;
    const last = bundle.jobs.find((j) => j.kind === "stitch" && j.status === "succeeded" && j.completed_at);
    if (!last?.completed_at) return true;
    const done = Date.parse(last.completed_at);
    return !bundle.beats.some((b) => Date.parse(b.updated_at) > done) && Date.parse(bundle.project.updated_at) <= done + 10_000;
  }, [bundle]);

  // Land on the step that matches where the project is.
  useEffect(() => {
    if (!bundle || stepChosen.current) return;
    stepChosen.current = true;
    const { beats, project } = bundle;
    if (!beats.length) setStep(1);
    else if (project.final_video_url && exportFresh) setStep(3);
    else if (beats.some((b) => b.asset_path || isBusy(b))) setStep(2);
    else setStep(1);
  }, [bundle, exportFresh]);

  // A new step starts at the top (jumpToBeat scrolls to its scene right after).
  useEffect(() => {
    window.scrollTo({ top: 0 });
  }, [step]);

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
      if (bundle?.beats.length && !window.confirm(`Replace all ${bundle.beats.length} scenes (including uploaded photos) with new ones?`)) return;
      setPlanning(true);
      try {
        const res = await api<ProjectBundle & { plan: { source: string; warning?: string; model?: string } }>("/api/beats/plan", {
          body: { projectId, script, targetDurationSec },
        });
        setBundle(res);
        setStep(1);
        notify(
          res.plan.warning
            ? { kind: "error", text: res.plan.warning }
            : { kind: "info", text: `Created ${res.beats.length} scenes. Add product photos, then tap Generate Video.` },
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
        const res = await api<{ estimate: PlanEstimate; beat_count: number; flow_pending: number[]; credits?: CreditQuote }>("/api/jobs/dispatch", {
          body: { projectId, dryRun: true, includeReady },
        });
        setPending({ estimate: res.estimate, beatCount: res.beat_count, flowPending: res.flow_pending, includeReady, credits: res.credits ?? null });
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
      setStep(2);
      void refreshAccount();
      const failed = res.results.filter((r) => !r.ok);
      notify(
        failed.length
          ? { kind: "error", text: `${failed.length} scene(s) couldn't start: ${failed[0].error}` }
          : { kind: "info", text: `Generating ${res.results.length} scene(s). This page updates by itself.` },
      );
    } catch (e) {
      const up = upgradeReason(e);
      if (up) {
        setPending(null);
        setUpgrade(up);
        return;
      }
      const err = e as ApiError;
      const details = err.details as { estimate?: PlanEstimate } | undefined;
      if (details?.estimate) setPending((p) => (p ? { ...p, estimate: details.estimate! } : p));
      setDispatchError(err.message);
    } finally {
      setDispatching(false);
    }
  }, [pending, projectId, notify, refreshAccount]);

  const rerollEstimate = useCallback(
    async (beatId: string, opts: RerollOpts) =>
      (await api<{ estimate: PlanEstimate }>("/api/jobs/reroll", { body: { beatId, ...opts, dryRun: true } })).estimate,
    [],
  );

  const reroll = useCallback(
    async (beatId: string, opts: RerollOpts) => {
      try {
        const res = await api<{ bundle: ProjectBundle }>("/api/jobs/reroll", { body: { beatId, ...opts } });
        setBundle(res.bundle);
        void refreshAccount();
        notify({ kind: "info", text: "Trying that scene again. Your video re-exports automatically when it's done." });
      } catch (e) {
        const up = upgradeReason(e);
        if (!up) throw e;
        setUpgrade(up);
      }
    },
    [notify, refreshAccount],
  );

  const stitch = useCallback(
    async (withForce: boolean) => {
      setStitching(true);
      try {
        const res = await api<{ bundle: ProjectBundle }>("/api/jobs/stitch", { body: { projectId, force: withForce } });
        setBundle(res.bundle);
        setStep(3);
        void refreshAccount();
        notify({ kind: "info", text: "Putting your video together: voiceover, captions and transitions." });
      } catch (e) {
        fail(e);
      } finally {
        setStitching(false);
      }
    },
    [projectId, notify, fail, refreshAccount],
  );

  /** Switch language: translate existing scenes (free, text only) or just set it. */
  const changeLanguage = useCallback(
    async (lang: string) => {
      if (!bundle) return;
      const label = getLanguage(lang).label;
      if (!bundle.beats.length) return patchProject({ language: lang });
      if (!window.confirm(`Translate all ${bundle.beats.length} scenes to ${label}? Visuals stay; narration, voice and scene timing update.`)) return;
      setTranslating(true);
      try {
        const res = await api<ProjectBundle & { translate: { source: string; warning?: string; retimed?: number; before_sec?: number; after_sec?: number } }>(
          "/api/beats/translate",
          { body: { projectId, language: lang } },
        );
        setBundle(res);
        const t = res.translate;
        notify(
          t.warning
            ? { kind: "error", text: `${t.warning} Language set to ${label}; edit the narration by hand.` }
            : {
                kind: "info",
                text: `Translated to ${label}.${t.retimed ? ` ${t.retimed} scene(s) re-timed (${formatDuration(t.before_sec ?? 0)} → ${formatDuration(t.after_sec ?? 0)}).` : ""}`,
              },
        );
      } catch (e) {
        fail(e);
      } finally {
        setTranslating(false);
      }
    },
    [bundle, projectId, patchProject, notify, fail],
  );

  const setAssets = useCallback((assets: ProjectAsset[]) => {
    setBundle((cur) => (cur ? { ...cur, assets } : cur));
    // Removing a photo can change scenes that used it.
    void refresh();
  }, [refresh]);

  const jumpToBeat = useCallback((index: number) => {
    setStep(1);
    setTimeout(() => document.getElementById(`beat-${index}`)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }, []);

  if (loadError && !bundle) {
    return (
      <main className="grid min-h-[60dvh] place-items-center p-6 text-center">
        <div>
          <p className="text-rose-400">{loadError}</p>
          <div className="mt-4 flex justify-center gap-2">
            {/sign in/i.test(loadError) && (
              <Link href="/account" className="btn-primary inline-flex min-h-11 items-center">Sign in</Link>
            )}
            <Link href="/" className="btn-ghost inline-flex min-h-11 items-center">← Back to projects</Link>
          </div>
        </div>
      </main>
    );
  }
  if (!bundle) return <main className="grid min-h-[60dvh] place-items-center text-ink-400">Loading your project…</main>;

  const { project, beats, jobs } = bundle;
  const total = beats.reduce((s, b) => s + b.duration_sec, 0);
  const toGenerate = beatsToGenerate(beats);
  const generating = beats.filter(isBusy);
  const flowMissing = beats.filter((b) => b.model_id === "google_flow" && !b.asset_path);
  const allVisual = beats.length > 0 && beats.every(hasVisual);
  const readyCount = beats.filter(hasVisual).length;
  const stitchActive = stitching || project.status === "stitching" || jobs.some((j) => j.kind === "stitch" && JOB_ACTIVE.has(j.status));
  const blockingChecks = issues.filter((i) => i.rule !== "unrendered_beat" && i.severity === "error");
  const spent = bundle.spend.project_spent_usd ?? 0;
  const stitchUsd = estimateStitch(beats, project).usd;
  const name = fileSlug(project.title);

  // ---- One primary action, driven by where the project is ----
  let barTitle = "";
  let barDetail: string | undefined;
  let progress: number | null = null;
  let cta: Cta;
  if (!beats.length) {
    barTitle = "Start with your script";
    barDetail = "Step 1 · paste a script and tap “Create scenes”";
    cta = { label: "Create scenes", onClick: () => setStep(1), disabled: step === 1 };
  } else if (generating.length) {
    barTitle = "Generating your scenes…";
    barDetail = `${readyCount} of ${beats.length} ready · updates automatically`;
    progress = readyCount / beats.length;
    cta = { label: "Generating…", busy: true };
  } else if (toGenerate.length) {
    const est = estimateBeats(toGenerate, project);
    const usd = est.gpu_usd;
    barTitle = `${toGenerate.length} scene${toGenerate.length > 1 ? "s" : ""} to generate`;
    if (paywall) {
      const cr = estimateCredits({ lines: est.lines }).total;
      barDetail = `${cr} credits now + ${creditsForUsd(stitchUsd)} to export · balance ${account?.balance ?? 0}`;
      cta = { label: `Generate Video · ${cr} cr`, onClick: () => openEstimate(false), busy: estimating };
    } else {
      barDetail = `Est. ${formatUsd(usd, 3)} now + ${formatUsd(stitchUsd, 4)} to export · ${formatUsd(spent, 3)} of ${formatUsd(project.per_video_cap_usd)} used`;
      cta = { label: `Generate Video · ~${formatUsd(usd, 2)}`, onClick: () => openEstimate(false), busy: estimating };
    }
  } else if (flowMissing.length) {
    barTitle = `Scene ${flowMissing[0].index + 1} needs your Google Flow clip`;
    barDetail = "Upload it on the scene card to continue";
    cta = { label: "Upload clip", onClick: () => jumpToBeat(flowMissing[0].index) };
  } else if (stitchActive) {
    barTitle = "Exporting your video…";
    barDetail = "Adding voiceover, captions and transitions · usually under a minute";
    cta = { label: "Exporting…", busy: true };
  } else if (allVisual && !exportFresh) {
    if (blockingChecks.length && !force) {
      barTitle = `${blockingChecks.length} thing${blockingChecks.length > 1 ? "s" : ""} to check before export`;
      barDetail = "Fix them, or tick “Export anyway” in step 3";
      cta = { label: "Review issues", onClick: () => setStep(3), disabled: step === 3 };
    } else {
      barTitle = project.final_video_url ? "Scenes changed since your last export" : "All scenes ready ✓";
      barDetail = `${formatDuration(total)} video · export ${paywall ? `${creditsForUsd(stitchUsd)} credits` : `est. ${formatUsd(stitchUsd, 4)}`}`;
      cta = { label: "Stitch & Export", onClick: () => stitch(force) };
    }
  } else if (project.final_video_url) {
    barTitle = "Your video is ready 🎉";
    barDetail = `${formatDuration(project.final_duration_sec ?? total)} · ${getLanguage(project.language).native}${paywall ? "" : ` · total spent ${formatUsd(spent, 3)}`}`;
    cta = {
      label: project.final_srt_url ? "Download MP4 & SRT" : "Download MP4",
      onClick: () => {
        triggerDownload(downloadHref(project.final_video_url!, `${name}.mp4`));
        if (project.final_srt_url) setTimeout(() => triggerDownload(downloadHref(project.final_srt_url!, `${name}.srt`)), 900);
      },
    };
  } else {
    barTitle = "Almost there";
    barDetail = `${readyCount} of ${beats.length} scenes ready`;
    cta = { label: "Stitch & Export", onClick: () => stitch(force), disabled: !allVisual };
  }

  const menu: MenuItem[] = [
    { label: "Re-render all scenes…", hint: "Regenerate every AI scene (priced first)", onClick: () => openEstimate(true), disabled: active || !beats.length || estimating },
    { label: "Re-export video", hint: "Run the final stitch again", onClick: () => stitch(force), disabled: active || !allVisual },
    { label: "Edit script", onClick: () => setStep(1) },
    { label: "Back to projects", onClick: () => router.push("/") },
  ];

  const done: Record<Step, boolean> = { 1: beats.length > 0, 2: allVisual, 3: exportFresh };

  return (
    <main className="pb-32">
      <StudioHeader project={project} spend={bundle.spend} step={step} done={done} working={active} onStep={setStep} onRename={(title) => void patchProject({ title })} />

      <div className="mx-auto max-w-6xl space-y-4 px-3 py-4 sm:px-4 sm:py-6">
        {step === 1 && (
          <>
            <ScriptStep
              project={project}
              beats={beats}
              planning={planning}
              locked={active}
              onPatch={patchProject}
              onPlan={plan}
              onLanguage={changeLanguage}
              translating={translating}
            />
            <AssetTray project={project} assets={bundle.assets ?? []} locked={active} onChange={setAssets} />
            {beats.length > 0 && (
              <>
                <div className="flex flex-wrap items-baseline justify-between gap-2 px-1 pt-2">
                  <h2 className="text-lg font-semibold">Scenes</h2>
                  <p className="text-xs text-ink-400">
                    {beats.length} scenes · {formatDuration(total)} · add a photo to any scene to use it instead of an AI image
                  </p>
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
                    assets={bundle.assets ?? []}
                    onBundle={setBundle}
                  />
                ))}
              </>
            )}
          </>
        )}

        {step === 2 &&
          (beats.length ? (
            <MotionStep
              project={project}
              beats={beats}
              locked={active}
              onPatchProject={patchProject}
              onPatchBeat={patchBeat}
              onRerollEstimate={rerollEstimate}
              onReroll={reroll}
              onEditScene={jumpToBeat}
            />
          ) : (
            <EmptyStep text="Create scenes from your script first." onBack={() => setStep(1)} />
          ))}

        {step === 3 && (
          <ExportStep
            project={project}
            beats={beats}
            jobs={jobs}
            spend={bundle.spend}
            issues={issues}
            modalConfigured={bundle.modal_configured}
            storageMode={bundle.storage_mode}
            exportFresh={exportFresh}
            exporting={stitchActive}
            force={force}
            onForce={setForce}
            onPatch={patchProject}
            onJumpToBeat={jumpToBeat}
          />
        )}
      </div>

      <ActionBar title={barTitle} detail={barDetail} progress={progress} cta={cta} menu={menu} />

      {pending && (
        <CostModal
          title={pending.includeReady ? "Re-render all scenes" : "Ready to generate"}
          estimate={pending.estimate}
          beatCount={pending.beatCount}
          flowPending={pending.flowPending}
          busy={dispatching}
          error={dispatchError}
          onConfirm={confirmDispatch}
          onClose={() => setPending(null)}
          credits={pending.credits}
          onTopUp={() => {
            const c = pending.credits;
            setPending(null);
            setUpgrade({ code: "credits_required", needed: c?.needed, balance: c?.balance ?? 0 });
          }}
        />
      )}

      {upgrade && (
        <UpgradeModal
          reason={upgrade}
          returnTo={`/studio/${projectId}`}
          onClose={() => {
            setUpgrade(null);
            void refreshAccount();
          }}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`fixed bottom-24 left-1/2 z-50 w-[min(92vw,560px)] -translate-x-1/2 rounded-xl border p-3 text-sm shadow-xl ${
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

function EmptyStep({ text, onBack }: { text: string; onBack: () => void }) {
  return (
    <div className="card grid place-items-center gap-3 p-10 text-center text-sm text-ink-400">
      <p>{text}</p>
      <button type="button" className="btn-ghost" onClick={onBack}>← Go to step 1</button>
    </div>
  );
}
