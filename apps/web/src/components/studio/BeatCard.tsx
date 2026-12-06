"use client";

import { memo, useState } from "react";
import { CAMERA_MOTION_LABELS, narrationSeconds, STYLE_PRESETS } from "@/lib/catalog";
import type { LintIssue } from "@/lib/linter";
import {
  effectiveModel,
  estimateBeats,
  formatUsd,
  GPU_LABELS,
  MODEL_PROFILES,
  tierSupportsModel,
  type PlanEstimate,
} from "@/lib/pricing";
import { CAMERA_MOTIONS, GPU_TIERS, MODEL_IDS, type Beat, type BeatStatus, type GpuTier, type ModelId, type Project } from "@/lib/types";
import { usesImageToVideo, usesSourceStill } from "@/lib/source-image";
import { FlowDropzone } from "./FlowDropzone";
import { ImageDropzone } from "./ImageDropzone";

const STATUS_TONE: Record<BeatStatus, string> = {
  draft: "bg-ink-700 text-ink-300",
  queued: "bg-sky-500/15 text-sky-300",
  rendering: "bg-amber-500/15 text-amber-300 animate-pulse",
  ready: "bg-emerald-500/15 text-emerald-300",
  failed: "bg-rose-500/15 text-rose-300",
  awaiting_upload: "bg-violet-500/15 text-violet-300",
};

export interface RerollOpts {
  newSeed: boolean;
  model_id?: ModelId;
  gpu_tier?: GpuTier;
}

interface Props {
  beat: Beat;
  project: Project;
  issues: LintIssue[];
  onPatch: (id: string, patch: Partial<Beat>) => Promise<void>;
  onReplace: (b: Beat) => void;
  onRerollEstimate: (id: string, opts: RerollOpts) => Promise<PlanEstimate>;
  onReroll: (id: string, opts: RerollOpts) => Promise<void>;
}

function BeatCardImpl({ beat, project, issues, onPatch, onReplace, onRerollEstimate, onReroll }: Props) {
  const [rerollOpen, setRerollOpen] = useState(false);
  const [rr, setRr] = useState<RerollOpts>({ newSeed: true });
  const [rrEst, setRrEst] = useState<PlanEstimate | null>(null);
  const [rrBusy, setRrBusy] = useState(false);
  const [rrErr, setRrErr] = useState<string | null>(null);

  const busy = beat.status === "queued" || beat.status === "rendering";
  const isFlow = beat.model_id === "google_flow";
  const model = effectiveModel(beat);
  const profile = MODEL_PROFILES[model];
  const line = estimateBeats([beat], project).lines[0];
  const narrSec = narrationSeconds(beat.narration);
  const tooShort = narrSec + 0.3 > beat.duration_sec;
  const isMotion = beat.render_mode === "ai_motion";
  const sourceStill = usesSourceStill(beat);
  const i2v = usesImageToVideo(beat);
  // An uploaded still replaces any older Flux render; a motion beat shows its clip, else the source image.
  const preview: { url: string; video: boolean } | null = sourceStill
    ? { url: beat.source_image_url!, video: false }
    : beat.asset_url
      ? { url: beat.asset_url, video: /\.(mp4|mov|webm)(\?|$)/i.test(beat.asset_path ?? "") }
      : beat.source_image_url && !isFlow
        ? { url: beat.source_image_url, video: false }
        : null;

  const commitText = (field: "narration" | "visual_prompt", value: string) => {
    if (value !== beat[field]) void onPatch(beat.id, { [field]: value });
  };

  const refreshEstimate = async (next: RerollOpts) => {
    setRr(next);
    setRrErr(null);
    try {
      setRrEst(await onRerollEstimate(beat.id, next));
    } catch (e) {
      setRrEst(null);
      setRrErr((e as Error).message);
    }
  };

  const modelOptions = MODEL_IDS.filter((m) => (isMotion ? m !== "flux_schnell" : true));

  return (
    <article
      id={`beat-${beat.index}`}
      className={`card overflow-hidden ${issues.some((i) => i.severity === "error") ? "border-rose-500/40" : ""}`}
    >
      <div className="flex flex-wrap items-center gap-2 border-b border-ink-700 px-3 py-2">
        <span className="grid h-6 min-w-6 place-items-center rounded bg-ink-700 px-1 text-xs font-semibold tabular-nums">{beat.index + 1}</span>
        <div className="flex overflow-hidden rounded-lg border border-ink-600 text-xs" role="group" aria-label="Render mode">
          <button
            disabled={busy}
            onClick={() => beat.render_mode !== "still_ken_burns" && onPatch(beat.id, { render_mode: "still_ken_burns" })}
            className={`px-2.5 py-1 ${!isMotion ? "bg-still-400/20 text-still-400" : "text-ink-400 hover:bg-ink-800"}`}
          >
            Still · Ken Burns
          </button>
          <button
            disabled={busy}
            onClick={() => beat.render_mode !== "ai_motion" && onPatch(beat.id, { render_mode: "ai_motion" })}
            className={`px-2.5 py-1 ${isMotion ? "bg-motion-400/20 text-motion-400" : "text-ink-400 hover:bg-ink-800"}`}
          >
            AI Motion
          </button>
        </div>
        <button
          className={`chip ${beat.locked ? "bg-brand-500/20 text-brand-400" : "bg-ink-700 text-ink-400"}`}
          title="Locked beats keep their render mode when the motion ratio changes"
          disabled={busy}
          onClick={() => onPatch(beat.id, { locked: !beat.locked })}
        >
          {beat.locked ? "🔒 locked" : "🔓 auto"}
        </button>
        <span className={`chip ${STATUS_TONE[beat.status]}`}>{beat.status.replace("_", " ")}</span>
        <span className="ml-auto text-xs tabular-nums text-ink-400" title="Estimated cost per render (warm container)">
          {isFlow || sourceStill ? "$0 GPU" : `~${formatUsd(line.render_usd, 4)}/render`}
          {beat.cost_usd > 0 && <span className="text-ink-300"> · last {formatUsd(beat.cost_usd, 4)}</span>}
        </span>
      </div>

      <div className="grid gap-3 p-3 md:grid-cols-[minmax(0,1fr)_220px]">
        <div className="space-y-2">
          <div>
            <label className="label" htmlFor={`n-${beat.id}`}>
              Narration <span className={`normal-case ${tooShort ? "text-amber-300" : "text-ink-400"}`}>· ~{narrSec.toFixed(1)}s spoken</span>
            </label>
            <textarea
              id={`n-${beat.id}`}
              key={`n-${beat.id}`}
              className="input min-h-16 resize-y"
              defaultValue={beat.narration}
              disabled={busy}
              onBlur={(e) => commitText("narration", e.target.value)}
              placeholder="(silent beat)"
            />
          </div>
          <div>
            <label className="label" htmlFor={`v-${beat.id}`}>Visual prompt</label>
            <textarea
              id={`v-${beat.id}`}
              key={`v-${beat.id}`}
              className="input min-h-16 resize-y"
              defaultValue={beat.visual_prompt}
              disabled={busy}
              onBlur={(e) => commitText("visual_prompt", e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div>
              <label className="label" htmlFor={`d-${beat.id}`}>Seconds</label>
              <input
                id={`d-${beat.id}`}
                key={`d-${beat.id}-${beat.duration_sec}`}
                type="number"
                min={1}
                max={120}
                step={0.5}
                className="input"
                defaultValue={beat.duration_sec}
                disabled={busy}
                onBlur={(e) => Number(e.target.value) !== beat.duration_sec && onPatch(beat.id, { duration_sec: Number(e.target.value) })}
              />
            </div>
            <div>
              <label className="label" htmlFor={`c-${beat.id}`}>Camera</label>
              <select
                id={`c-${beat.id}`}
                className="input"
                value={beat.camera_motion}
                disabled={busy}
                onChange={(e) => onPatch(beat.id, { camera_motion: e.target.value as Beat["camera_motion"] })}
              >
                {CAMERA_MOTIONS.map((m) => (
                  <option key={m} value={m}>{CAMERA_MOTION_LABELS[m]}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`m-${beat.id}`}>Model</label>
              <select
                id={`m-${beat.id}`}
                className="input"
                value={beat.model_id}
                disabled={busy}
                onChange={(e) => onPatch(beat.id, { model_id: e.target.value as ModelId })}
              >
                {modelOptions.map((m) => (
                  <option key={m} value={m}>{MODEL_PROFILES[m].label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`g-${beat.id}`}>GPU</label>
              <select
                id={`g-${beat.id}`}
                className="input"
                value={beat.gpu_tier}
                disabled={busy || isFlow}
                onChange={(e) => onPatch(beat.id, { gpu_tier: e.target.value as GpuTier })}
              >
                {GPU_TIERS.map((t) => (
                  <option key={t} value={t} disabled={!tierSupportsModel(t, beat.model_id)}>
                    {GPU_LABELS[t]}
                    {!tierSupportsModel(t, beat.model_id) ? " (too small)" : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="label" htmlFor={`s-${beat.id}`}>Style</label>
              <select
                id={`s-${beat.id}`}
                className="input"
                value={beat.style_preset}
                disabled={busy}
                onChange={(e) => onPatch(beat.id, { style_preset: e.target.value })}
              >
                {STYLE_PRESETS.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor={`seed-${beat.id}`}>Seed</label>
              <input
                id={`seed-${beat.id}`}
                key={`seed-${beat.id}-${beat.seed}`}
                type="number"
                className="input"
                defaultValue={beat.seed}
                disabled={busy || isFlow}
                onBlur={(e) => Number(e.target.value) !== beat.seed && onPatch(beat.id, { seed: Number(e.target.value) })}
              />
            </div>
          </div>
          {!isFlow && line.notes.length > 0 && <p className="text-[11px] text-ink-400">{profile.description}</p>}
          {line.blocking.map((b) => (
            <p key={b} className="text-xs text-rose-400">⛔ {b}</p>
          ))}
          {issues.map((i) => (
            <p key={i.rule + i.message} className={`text-xs ${i.severity === "error" ? "text-rose-400" : "text-amber-300"}`}>
              {i.severity === "error" ? "⛔" : "!"} {i.message}
            </p>
          ))}
          {beat.error && <p className="text-xs text-rose-400">Render error: {beat.error}</p>}
        </div>

        <div className="space-y-2">
          <div className={`relative overflow-hidden rounded-lg bg-ink-900 ${project.aspect_ratio === "9:16" ? "mx-auto aspect-[9/16] max-h-72" : "aspect-video"}`}>
            {preview ? (
              preview.video ? (
                <video src={preview.url} className="h-full w-full object-cover" muted loop playsInline controls preload="metadata" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={preview.url} alt={`Beat ${beat.index + 1}`} className="h-full w-full object-cover" loading="lazy" />
              )
            ) : (
              <div className="grid h-full place-items-center p-2 text-center text-xs text-ink-400">
                {busy ? "Rendering on Modal…" : isFlow ? "Awaiting Flow clip" : "Not rendered"}
              </div>
            )}
            {beat.source_image_url && !isFlow && (
              <span className="chip absolute left-1 top-1 bg-black/60 text-[10px] text-ink-100">
                {sourceStill ? "📷 uploaded still" : i2v ? (beat.asset_url ? "🎞 from image" : "📷 I2V source") : "📷 unused by model"}
              </span>
            )}
          </div>

          {!isFlow && (
            <ImageDropzone
              beat={beat}
              project={project}
              disabled={busy}
              onUploaded={onReplace}
              onRemove={() => onPatch(beat.id, { source_image_url: null })}
            />
          )}

          {isFlow ? (
            <FlowDropzone beat={beat} project={project} onUploaded={onReplace} />
          ) : (
            <>
              <button
                className="btn-ghost w-full"
                disabled={busy || sourceStill}
                title={sourceStill ? "This still is your uploaded image — replace it above, or switch to AI Motion" : undefined}
                onClick={() => {
                  const open = !rerollOpen;
                  setRerollOpen(open);
                  if (open) void refreshEstimate({ newSeed: true });
                }}
              >
                🎲 Re-Roll Beat
              </button>
              {rerollOpen && (
                <div className="space-y-2 rounded-lg border border-ink-600 bg-ink-900 p-2 text-xs">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={rr.newSeed} onChange={(e) => refreshEstimate({ ...rr, newSeed: e.target.checked })} />
                    New seed
                  </label>
                  <select
                    className="input py-1 text-xs"
                    value={rr.model_id ?? ""}
                    onChange={(e) => refreshEstimate({ ...rr, model_id: (e.target.value || undefined) as ModelId | undefined })}
                    aria-label="Re-roll model"
                  >
                    <option value="">Keep model ({MODEL_PROFILES[model].label})</option>
                    {MODEL_IDS.filter((m) => m !== "google_flow" && m !== model).map((m) => (
                      <option key={m} value={m}>Switch → {MODEL_PROFILES[m].label}</option>
                    ))}
                  </select>
                  <select
                    className="input py-1 text-xs"
                    value={rr.gpu_tier ?? ""}
                    onChange={(e) => refreshEstimate({ ...rr, gpu_tier: (e.target.value || undefined) as GpuTier | undefined })}
                    aria-label="Re-roll GPU"
                  >
                    <option value="">Keep GPU ({GPU_LABELS[beat.gpu_tier]})</option>
                    {GPU_TIERS.filter((t) => t !== "CPU" && t !== beat.gpu_tier).map((t) => (
                      <option key={t} value={t}>Upgrade → {GPU_LABELS[t]}</option>
                    ))}
                  </select>
                  {rrEst && (
                    <div className="tabular-nums text-ink-300">
                      Est. {formatUsd(rrEst.gpu_usd, 4)} GPU (+ auto-stitch on CPU)
                      {rrEst.caps?.reasons.map((r) => <p key={r} className="text-rose-400">⛔ {r}</p>)}
                      {rrEst.blocking.map((r) => <p key={r} className="text-rose-400">⛔ {r}</p>)}
                    </div>
                  )}
                  {rrErr && <p className="text-rose-400">{rrErr}</p>}
                  <button
                    className="btn-primary w-full min-h-8"
                    disabled={rrBusy || !rrEst || !(rrEst.caps?.allowed ?? true) || rrEst.blocking.length > 0}
                    onClick={async () => {
                      setRrBusy(true);
                      setRrErr(null);
                      try {
                        await onReroll(beat.id, rr);
                        setRerollOpen(false);
                      } catch (e) {
                        setRrErr((e as Error).message);
                      } finally {
                        setRrBusy(false);
                      }
                    }}
                  >
                    {rrBusy ? "Dispatching…" : "Confirm re-roll"}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </article>
  );
}

export const BeatCard = memo(BeatCardImpl);
