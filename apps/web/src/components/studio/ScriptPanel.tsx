"use client";

import { useEffect, useRef, useState } from "react";
import { formatDuration } from "@/lib/api-client";
import { FORMAT_INFO, narrationSeconds, STYLE_PRESETS, VOICES } from "@/lib/catalog";
import { actualMotionRatio } from "@/lib/motion";
import { GPU_LABELS, MODEL_PROFILES, tierSupportsModel } from "@/lib/pricing";
import { FORMATS, GPU_TIERS, MOTION_MODEL_IDS, type Beat, type Project } from "@/lib/types";

interface Props {
  project: Project;
  beats: Beat[];
  planning: boolean;
  locked: boolean;
  onPatch: (patch: Partial<Project>) => Promise<void>;
  onPlan: (script: string, targetSec?: number) => Promise<void>;
}

export function ScriptPanel({ project, beats, planning, locked, onPatch, onPlan }: Props) {
  const [script, setScript] = useState(project.script);
  const [target, setTarget] = useState<string>("");
  const [ratio, setRatio] = useState(project.motion_ratio);
  const ratioTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => setRatio(project.motion_ratio), [project.motion_ratio]);

  const commitRatio = (v: number) => {
    setRatio(v);
    if (ratioTimer.current) clearTimeout(ratioTimer.current);
    ratioTimer.current = setTimeout(() => void onPatch({ motion_ratio: v }), 450);
  };

  const actual = actualMotionRatio(beats);
  const estSec = narrationSeconds(script);

  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-3">
        <input
          className="input text-base font-semibold"
          defaultValue={project.title}
          key={project.id + project.title}
          onBlur={(e) => e.target.value !== project.title && onPatch({ title: e.target.value })}
          aria-label="Project title"
        />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label" htmlFor="sp-format">Format</label>
            <select id="sp-format" className="input" value={project.format} onChange={(e) => onPatch({ format: e.target.value as Project["format"] })}>
              {FORMATS.map((f) => (
                <option key={f} value={f}>{FORMAT_INFO[f].label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sp-style">Style</label>
            <select id="sp-style" className="input" value={project.style_preset} onChange={(e) => onPatch({ style_preset: e.target.value })}>
              {STYLE_PRESETS.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sp-aspect">Aspect</label>
            <select id="sp-aspect" className="input" value={project.aspect_ratio} onChange={(e) => onPatch({ aspect_ratio: e.target.value as Project["aspect_ratio"] })}>
              <option value="16:9">16:9</option>
              <option value="9:16">9:16</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sp-res">Output</label>
            <select
              id="sp-res"
              className="input"
              value={`${project.resolution}@${project.fps}`}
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
        </div>
      </section>

      <section className="card space-y-3 p-3">
        <div className="flex items-baseline justify-between">
          <label className="label" htmlFor="sp-ratio">Motion ratio</label>
          <span className="text-sm font-semibold tabular-nums">{Math.round(ratio * 100)}% AI motion</span>
        </div>
        <input
          id="sp-ratio"
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={ratio}
          disabled={locked}
          onChange={(e) => commitRatio(Number(e.target.value))}
          className="w-full"
        />
        <div className="flex justify-between text-[11px] text-ink-400">
          <span>All stills (cheapest)</span>
          <span>
            Actual: {Math.round(actual.byCount * 100)}% beats · {Math.round(actual.byTime * 100)}% time
          </span>
          <span>All motion</span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="label" htmlFor="sp-mm">Motion model</label>
            <select
              id="sp-mm"
              className="input"
              value={project.default_motion_model}
              onChange={(e) => onPatch({ default_motion_model: e.target.value as Project["default_motion_model"] })}
            >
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
            <label className="label" htmlFor="sp-sg">Still GPU (Flux)</label>
            <select id="sp-sg" className="input" value={project.default_still_gpu} onChange={(e) => onPatch({ default_still_gpu: e.target.value as Project["default_still_gpu"] })}>
              {GPU_TIERS.filter((t) => tierSupportsModel(t, "flux_schnell")).map((t) => (
                <option key={t} value={t}>{GPU_LABELS[t]}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="sp-cap">Per-video cap $</label>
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
        </div>
        <p className="text-[11px] text-ink-400">Default motion/still settings apply to newly planned or rebalanced beats. Override any beat on its card.</p>
      </section>

      <section className="card space-y-3 p-3">
        <div className="flex items-baseline justify-between">
          <label className="label" htmlFor="sp-script">Script → Beats</label>
          <span className="text-[11px] text-ink-400">~{formatDuration(estSec)} narrated</span>
        </div>
        <textarea
          id="sp-script"
          className="input min-h-56 resize-y font-mono text-[13px] leading-relaxed"
          value={script}
          onChange={(e) => setScript(e.target.value)}
          onBlur={() => script !== project.script && onPatch({ script })}
          placeholder="Paste a full script, or just a topic/outline — Gemini will plan story-driven beats of any length (15s Short → 20+ min documentary)."
        />
        <div className="flex gap-2">
          <input
            className="input w-28"
            type="number"
            min={0}
            placeholder="Target s"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            aria-label="Optional target duration in seconds"
          />
          <button className="btn-primary flex-1" disabled={planning || locked || script.trim().length < 10} onClick={() => onPlan(script, Number(target) || undefined)}>
            {planning ? "Planning with Gemini…" : beats.length ? "Re-plan beats" : "Generate beats"}
          </button>
        </div>
        {beats.length > 0 && <p className="text-[11px] text-ink-400">Re-planning replaces all {beats.length} beats (rendered assets are discarded).</p>}
      </section>

      <section className="card space-y-2 p-3">
        <label className="label" htmlFor="sp-voice">Narration voice (edge-tts)</label>
        <select id="sp-voice" className="input" value={project.voice} onChange={(e) => onPatch({ voice: e.target.value })}>
          {VOICES.map((v) => (
            <option key={v.id} value={v.id}>{v.label}</option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={project.burn_captions} onChange={(e) => onPatch({ burn_captions: e.target.checked })} />
          Burn captions into the MP4 (SRT is always exported)
        </label>
      </section>
    </div>
  );
}
