"use client";

import { memo, useState } from "react";
import { CAMERA_MOTION_LABELS, narrationSeconds, STYLE_PRESETS } from "@/lib/catalog";
import type { LintIssue } from "@/lib/linter";
import { GPU_LABELS, MODEL_PROFILES, tierSupportsModel, type PlanEstimate } from "@/lib/pricing";
import { getLanguage, LANGUAGES } from "@/lib/i18n";
import { usesSourceStill } from "@/lib/source-image";
import { CAMERA_MOTIONS, GPU_TIERS, MODEL_IDS, type Beat, type GpuTier, type ModelId, type Project, type ProjectAsset, type ProjectBundle } from "@/lib/types";
import { FlowDropzone } from "./FlowDropzone";
import { MediaPreview, PhotoSlot } from "./PhotoSlot";
import { MotionToggle, RerollPanel, type RerollOpts } from "./SceneControls";
import { ScenePhotos } from "./ScenePhotos";
import { DURATION_OPTIONS, isBusy } from "./ui";

export type { RerollOpts } from "./SceneControls";

interface Props {
  beat: Beat;
  project: Project;
  issues: LintIssue[];
  onPatch: (id: string, patch: Partial<Beat>) => Promise<void>;
  onReplace: (b: Beat) => void;
  onRerollEstimate: (id: string, opts: RerollOpts) => Promise<PlanEstimate>;
  onReroll: (id: string, opts: RerollOpts) => Promise<void>;
  assets: ProjectAsset[];
  onBundle: (b: ProjectBundle) => void;
}

function BeatCardImpl({ beat, project, issues, onPatch, onReplace, onRerollEstimate, onReroll, assets, onBundle }: Props) {
  const [rerollOpen, setRerollOpen] = useState(false);
  const busy = isBusy(beat);
  const isFlow = beat.model_id === "google_flow";
  const isMotion = beat.render_mode === "ai_motion";
  const lang = beat.language ?? project.language;
  const narrSec = narrationSeconds(beat.narration, lang);
  const tooShort = narrSec + 0.3 > beat.duration_sec;
  const durations = DURATION_OPTIONS.includes(beat.duration_sec) ? DURATION_OPTIONS : [...DURATION_OPTIONS, beat.duration_sec].sort((a, b) => a - b);
  const canRetry = !isFlow && !usesSourceStill(beat);
  const errors = issues.filter((i) => i.severity === "error");

  const commitText = (field: "narration" | "visual_prompt", value: string) => {
    if (value !== beat[field]) void onPatch(beat.id, { [field]: value });
  };

  return (
    <article id={`beat-${beat.index}`} className={`card scroll-mt-40 p-3 sm:p-4 ${errors.length ? "border-rose-500/40" : ""}`}>
      <div className="grid gap-4 md:grid-cols-[minmax(0,240px)_minmax(0,1fr)] lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)]">
        {/* Visual */}
        <div className={project.aspect_ratio === "9:16" ? "mx-auto w-full max-w-[240px] md:max-w-none" : ""}>
          {isFlow ? (
            <div className="space-y-2">
              <MediaPreview beat={beat} project={project} />
              <FlowDropzone beat={beat} project={project} onUploaded={onReplace} />
            </div>
          ) : (
            <PhotoSlot
              beat={beat}
              project={project}
              disabled={busy}
              onUploaded={onReplace}
              onRemove={() => onPatch(beat.id, { source_image_url: null })}
            />
          )}
          {!isFlow && (
            <div className="mt-2">
              <ScenePhotos beat={beat} project={project} assets={assets} disabled={busy} onPatch={onPatch} onReplace={onReplace} onBundle={onBundle} />
            </div>
          )}
        </div>

        {/* Words, length & type */}
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-center gap-2">
            <span className="grid h-7 min-w-7 place-items-center rounded-lg bg-brand-500/15 px-1.5 text-xs font-semibold text-brand-400 tabular-nums">
              {beat.index + 1}
            </span>
            <h3 className="font-semibold">Scene {beat.index + 1}</h3>
            {beat.language && beat.language !== project.language && (
              <span className="chip bg-ink-700 text-ink-200">{getLanguage(beat.language).native}</span>
            )}
          </div>

          <div>
            <label className="label" htmlFor={`n-${beat.id}`}>Narration</label>
            <textarea
              id={`n-${beat.id}`}
              key={`n-${beat.id}`}
              className="input min-h-24 resize-y text-[15px] leading-relaxed"
              defaultValue={beat.narration}
              disabled={busy}
              onBlur={(e) => commitText("narration", e.target.value)}
              placeholder="What the voiceover says in this scene (leave empty for a silent scene)"
            />
          </div>

          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="label" htmlFor={`d-${beat.id}`}>Length</label>
              <select
                id={`d-${beat.id}`}
                className="input w-28"
                value={beat.duration_sec}
                disabled={busy}
                onChange={(e) => onPatch(beat.id, { duration_sec: Number(e.target.value) })}
              >
                {durations.map((d) => (
                  <option key={d} value={d}>{d} sec</option>
                ))}
              </select>
            </div>
            <p className={`pb-2.5 text-xs ${tooShort ? "text-amber-300" : "text-ink-400"}`}>
              {beat.narration.trim() ? `Voiceover ≈ ${narrSec.toFixed(1)}s${tooShort ? " · scene will stretch to fit" : ""}` : "Silent scene"}
            </p>
          </div>

          {!isFlow && (
            <div>
              <span className="label">Scene type</span>
              <MotionToggle beat={beat} project={project} disabled={busy} onChange={(mode) => onPatch(beat.id, { render_mode: mode })} />
            </div>
          )}

          {issues.map((i) => (
            <p key={i.rule + i.message} className={`rounded-lg px-2.5 py-1.5 text-xs ${i.severity === "error" ? "bg-rose-500/10 text-rose-300" : "bg-amber-500/10 text-amber-200"}`}>
              {i.message}
            </p>
          ))}
          {beat.error && <p className="rounded-lg bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-300">Generation failed: {beat.error}</p>}

          {canRetry && (beat.status === "ready" || beat.status === "failed") && !rerollOpen && (
            <button type="button" className="btn-ghost self-start" disabled={busy} onClick={() => setRerollOpen(true)}>
              🎲 Try again
            </button>
          )}
          {rerollOpen && <RerollPanel beat={beat} onEstimate={onRerollEstimate} onReroll={onReroll} onDone={() => setRerollOpen(false)} />}

          <details className="group rounded-xl border border-ink-700 bg-ink-900/60 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between px-3 text-xs font-medium text-ink-300 select-none">
              Advanced settings
              <span className="transition group-open:rotate-180" aria-hidden>⌄</span>
            </summary>
            <div className="space-y-3 border-t border-ink-700 p-3">
              <div>
                <label className="label" htmlFor={`v-${beat.id}`}>AI visual description</label>
                <textarea
                  id={`v-${beat.id}`}
                  key={`v-${beat.id}`}
                  className="input min-h-16 resize-y"
                  defaultValue={beat.visual_prompt}
                  disabled={busy}
                  onBlur={(e) => commitText("visual_prompt", e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                <div>
                  <label className="label" htmlFor={`c-${beat.id}`}>Camera move</label>
                  <select id={`c-${beat.id}`} className="input" value={beat.camera_motion} disabled={busy} onChange={(e) => onPatch(beat.id, { camera_motion: e.target.value as Beat["camera_motion"] })}>
                    {CAMERA_MOTIONS.map((m) => (
                      <option key={m} value={m}>{CAMERA_MOTION_LABELS[m]}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`s-${beat.id}`}>Style</label>
                  <select id={`s-${beat.id}`} className="input" value={beat.style_preset} disabled={busy} onChange={(e) => onPatch(beat.id, { style_preset: e.target.value })}>
                    {STYLE_PRESETS.map((s) => (
                      <option key={s.id} value={s.id}>{s.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`m-${beat.id}`}>Model</label>
                  <select id={`m-${beat.id}`} className="input" value={beat.model_id} disabled={busy} onChange={(e) => onPatch(beat.id, { model_id: e.target.value as ModelId })}>
                    {MODEL_IDS.filter((m) => (isMotion ? m !== "flux_schnell" : true)).map((m) => (
                      <option key={m} value={m}>{MODEL_PROFILES[m].label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="label" htmlFor={`g-${beat.id}`}>GPU</label>
                  <select id={`g-${beat.id}`} className="input" value={beat.gpu_tier} disabled={busy || isFlow} onChange={(e) => onPatch(beat.id, { gpu_tier: e.target.value as GpuTier })}>
                    {GPU_TIERS.map((t) => (
                      <option key={t} value={t} disabled={!tierSupportsModel(t, beat.model_id)}>
                        {GPU_LABELS[t]}
                        {!tierSupportsModel(t, beat.model_id) ? " (too small)" : ""}
                      </option>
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
                <div>
                <label className="label" htmlFor={`lang-${beat.id}`}>Narration language</label>
                <select
                  id={`lang-${beat.id}`}
                  className="input"
                  value={beat.language ?? project.language}
                  disabled={busy}
                  onChange={(e) => onPatch(beat.id, { language: e.target.value })}
                >
                  {LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code}>
                      {l.native}{l.code === project.language ? " (video)" : ""}
                    </option>
                  ))}
                </select>
              </div>
                <div>
                  <span className="label">Auto-balance</span>
                  <label className="flex min-h-10 items-center gap-2 text-sm">
                    <input type="checkbox" checked={beat.locked} disabled={busy} onChange={() => onPatch(beat.id, { locked: !beat.locked })} />
                    Lock scene type
                  </label>
                </div>
              </div>
              <p className="text-[11px] text-ink-400">
                {MODEL_PROFILES[beat.model_id].description} Locked scenes keep their type when you change the AI motion mix. A different
                narration language uses a matching voice for this scene only — write the narration in that language.
              </p>
            </div>
          </details>
        </div>
      </div>
    </article>
  );
}

export const BeatCard = memo(BeatCardImpl);
