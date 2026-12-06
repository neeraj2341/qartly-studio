"use client";

import { useState } from "react";
import { formatDuration } from "@/lib/api-client";
import { FORMAT_INFO, narrationSeconds, STYLE_PRESETS } from "@/lib/catalog";
import { getLanguage, LANGUAGES } from "@/lib/i18n";
import { GPU_LABELS, MODEL_PROFILES, tierSupportsModel } from "@/lib/pricing";
import { FORMATS, GPU_TIERS, MOTION_MODEL_IDS, type Beat, type Project } from "@/lib/types";

interface Props {
  project: Project;
  beats: Beat[];
  planning: boolean;
  locked: boolean;
  onPatch: (patch: Partial<Project>) => Promise<void>;
  onPlan: (script: string, targetSec?: number) => Promise<void>;
  onLanguage: (lang: string) => Promise<void>;
  translating: boolean;
}

const LENGTHS: { label: string; sec?: number }[] = [
  { label: "Auto" },
  { label: "15 sec", sec: 15 },
  { label: "30 sec", sec: 30 },
  { label: "1 min", sec: 60 },
  { label: "3 min", sec: 180 },
  { label: "10 min", sec: 600 },
];

/** Step 1 (top): paste a script, get scenes. Technical video defaults stay collapsed. */
export function ScriptStep({ project, beats, planning, locked, onPatch, onPlan, onLanguage, translating }: Props) {
  const [script, setScript] = useState(project.script);
  const [target, setTarget] = useState<number | undefined>(undefined);
  const [open, setOpen] = useState(beats.length === 0);
  const estSec = narrationSeconds(script, project.language);
  const lang = getLanguage(project.language);

  return (
    <section className="card overflow-hidden">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
      >
        <div>
          <h2 className="font-semibold">Your script</h2>
          <p className="text-xs text-ink-400">
            {beats.length ? `${beats.length} scenes created · tap to edit the script or start over` : "Paste a script or a short product description to create scenes"}
          </p>
        </div>
        <span className={`text-ink-400 transition ${open ? "rotate-180" : ""}`} aria-hidden>⌄</span>
      </button>

      {open && (
        <div className="space-y-3 border-t border-ink-700 p-4">
          <textarea
            id="sp-script"
            aria-label="Script"
            className="input min-h-44 resize-y text-[15px] leading-relaxed"
            value={script}
            onChange={(e) => setScript(e.target.value)}
            onBlur={() => script !== project.script && onPatch({ script })}
            placeholder="e.g. Crispy homemade Thekua from Bihar — slow-roasted in pure ghee, packed fresh, delivered across India…"
          />
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-ink-400" htmlFor="sp-lang">Language</label>
            <select
              id="sp-lang"
              className="input min-h-9 w-auto py-1 text-sm"
              value={project.language}
              disabled={locked || translating || planning}
              onChange={(e) => void onLanguage(e.target.value)}
            >
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.native} · {l.label}</option>
              ))}
            </select>
            {translating && <span className="text-xs text-brand-300">Translating scenes…</span>}
            <span className="text-[11px] text-ink-500">
              {beats.length ? "Changing it translates every scene and re-times them." : `Scenes and voiceover will be in ${lang.label}; your script can be in any language.`}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-ink-400">Video length</span>
            {LENGTHS.map((l) => (
              <button
                key={l.label}
                type="button"
                onClick={() => setTarget(l.sec)}
                className={`chip min-h-8 border px-3 text-xs ${target === l.sec ? "border-brand-400 bg-brand-500/15 text-brand-400" : "border-ink-600 text-ink-300 hover:border-ink-400"}`}
              >
                {l.label}
              </button>
            ))}
            <span className="ml-auto text-xs text-ink-400">~{formatDuration(estSec)} of narration</span>
          </div>
          <button
            type="button"
            className="btn-primary w-full min-h-11 text-[15px]"
            disabled={planning || locked || script.trim().length < 10}
            onClick={() => onPlan(script, target)}
          >
            {planning ? "Creating scenes…" : beats.length ? "↻ Re-create scenes from script" : "✨ Create scenes"}
          </button>
          {beats.length > 0 && (
            <p className="text-xs text-amber-200/80">Re-creating replaces all {beats.length} scenes, including uploaded photos and generated clips.</p>
          )}

          <details className="group rounded-xl border border-ink-700 bg-ink-900/60 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex min-h-10 cursor-pointer list-none items-center justify-between px-3 text-xs font-medium text-ink-300 select-none">
              Video settings
              <span className="transition group-open:rotate-180" aria-hidden>⌄</span>
            </summary>
            <div className="grid grid-cols-2 gap-2 border-t border-ink-700 p-3 lg:grid-cols-4">
              <div>
                <label className="label" htmlFor="sp-format">Format</label>
                <select id="sp-format" className="input" value={project.format} onChange={(e) => onPatch({ format: e.target.value as Project["format"] })}>
                  {FORMATS.map((f) => (
                    <option key={f} value={f}>{FORMAT_INFO[f].label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sp-style">Look</label>
                <select id="sp-style" className="input" value={project.style_preset} onChange={(e) => onPatch({ style_preset: e.target.value })}>
                  {STYLE_PRESETS.map((s) => (
                    <option key={s.id} value={s.id}>{s.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sp-aspect">Shape</label>
                <select id="sp-aspect" className="input" value={project.aspect_ratio} disabled={locked} onChange={(e) => onPatch({ aspect_ratio: e.target.value as Project["aspect_ratio"] })}>
                  <option value="9:16">9:16 · Vertical</option>
                  <option value="16:9">16:9 · Landscape</option>
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sp-res">Quality</label>
                <select
                  id="sp-res"
                  className="input"
                  value={`${project.resolution}@${project.fps}`}
                  disabled={locked}
                  onChange={(e) => {
                    const [resolution, fps] = e.target.value.split("@");
                    void onPatch({ resolution: resolution as Project["resolution"], fps: Number(fps) as Project["fps"] });
                  }}
                >
                  {["1080p", "720p"].flatMap((r) =>
                    [24, 30].map((f) => (
                      <option key={`${r}@${f}`} value={`${r}@${f}`}>{r} · {f}fps</option>
                    )),
                  )}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sp-cap">Max spend / video</label>
                <input
                  id="sp-cap"
                  key={`cap-${project.per_video_cap_usd}`}
                  type="number"
                  min={0}
                  max={28}
                  step={0.25}
                  className="input"
                  defaultValue={project.per_video_cap_usd}
                  onBlur={(e) => Number(e.target.value) !== project.per_video_cap_usd && onPatch({ per_video_cap_usd: Number(e.target.value) })}
                />
              </div>
              <div>
                <label className="label" htmlFor="sp-mm">Motion model</label>
                <select id="sp-mm" className="input" value={project.default_motion_model} onChange={(e) => onPatch({ default_motion_model: e.target.value as Project["default_motion_model"] })}>
                  {MOTION_MODEL_IDS.map((m) => (
                    <option key={m} value={m}>{MODEL_PROFILES[m].label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sp-mg">Motion GPU</label>
                <select id="sp-mg" className="input" value={project.default_motion_gpu} onChange={(e) => onPatch({ default_motion_gpu: e.target.value as Project["default_motion_gpu"] })}>
                  {GPU_TIERS.filter((t) => tierSupportsModel(t, project.default_motion_model)).map((t) => (
                    <option key={t} value={t}>{GPU_LABELS[t]}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="label" htmlFor="sp-sg">Still GPU</label>
                <select id="sp-sg" className="input" value={project.default_still_gpu} onChange={(e) => onPatch({ default_still_gpu: e.target.value as Project["default_still_gpu"] })}>
                  {GPU_TIERS.filter((t) => tierSupportsModel(t, "flux_schnell")).map((t) => (
                    <option key={t} value={t}>{GPU_LABELS[t]}</option>
                  ))}
                </select>
              </div>
            </div>
          </details>
        </div>
      )}
    </section>
  );
}
