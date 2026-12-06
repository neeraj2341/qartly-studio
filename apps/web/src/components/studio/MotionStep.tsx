"use client";

import { useEffect, useRef, useState } from "react";
import { actualMotionRatio } from "@/lib/motion";
import type { PlanEstimate } from "@/lib/pricing";
import { usesSourceStill } from "@/lib/source-image";
import type { Beat, Project } from "@/lib/types";
import { MediaPreview } from "./PhotoSlot";
import { MotionToggle, RerollPanel, type RerollOpts } from "./SceneControls";
import { isBusy } from "./ui";

interface Props {
  project: Project;
  beats: Beat[];
  locked: boolean;
  onPatchProject: (patch: Partial<Project>) => Promise<void>;
  onPatchBeat: (id: string, patch: Partial<Beat>) => Promise<void>;
  onRerollEstimate: (id: string, opts: RerollOpts) => Promise<PlanEstimate>;
  onReroll: (id: string, opts: RerollOpts) => Promise<void>;
  onEditScene: (index: number) => void;
}

/** Step 2: watch scenes come in, pick still vs motion, nudge the overall motion mix. */
export function MotionStep({ project, beats, locked, onPatchProject, onPatchBeat, onRerollEstimate, onReroll, onEditScene }: Props) {
  const [ratio, setRatio] = useState(project.motion_ratio);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setRatio(project.motion_ratio), [project.motion_ratio]);
  const actual = actualMotionRatio(beats);

  const commitRatio = (v: number) => {
    setRatio(v);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void onPatchProject({ motion_ratio: v }), 450);
  };

  const vertical = project.aspect_ratio === "9:16";
  return (
    <div className="space-y-4">
      <section className="card space-y-3 p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-semibold">How much AI motion?</h2>
            <p className="text-xs text-ink-400">More motion looks livelier but costs more. Photos with a smooth pan/zoom are free or nearly free.</p>
          </div>
          <span className="text-sm font-semibold tabular-nums text-motion-400">{Math.round(ratio * 100)}%</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={ratio}
          disabled={locked}
          onChange={(e) => commitRatio(Number(e.target.value))}
          className="w-full"
          aria-label="AI motion mix"
        />
        <div className="flex justify-between text-[11px] text-ink-400">
          <span>🖼 All photos · cheapest</span>
          <span>Now: {Math.round(actual.byCount * 100)}% of scenes move</span>
          <span>✨ All motion</span>
        </div>
        {locked && <p className="text-[11px] text-amber-300">The mix can be changed once generation finishes.</p>}
      </section>

      <div className={`grid gap-3 ${vertical ? "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4" : "grid-cols-1 sm:grid-cols-2 xl:grid-cols-3"}`}>
        {beats.map((b) => (
          <SceneTile
            key={b.id}
            beat={b}
            project={project}
            onPatch={onPatchBeat}
            onRerollEstimate={onRerollEstimate}
            onReroll={onReroll}
            onEdit={() => onEditScene(b.index)}
          />
        ))}
      </div>
    </div>
  );
}

function SceneTile({
  beat,
  project,
  onPatch,
  onRerollEstimate,
  onReroll,
  onEdit,
}: {
  beat: Beat;
  project: Project;
  onPatch: (id: string, patch: Partial<Beat>) => Promise<void>;
  onRerollEstimate: (id: string, opts: RerollOpts) => Promise<PlanEstimate>;
  onReroll: (id: string, opts: RerollOpts) => Promise<void>;
  onEdit: () => void;
}) {
  const [retry, setRetry] = useState(false);
  const busy = isBusy(beat);
  const isFlow = beat.model_id === "google_flow";
  const canRetry = !isFlow && !usesSourceStill(beat) && (beat.status === "ready" || beat.status === "failed");
  return (
    <article className="card flex flex-col gap-2 p-2">
      <MediaPreview beat={beat} project={project} />
      <div className="flex items-center justify-between gap-2 px-1 text-xs">
        <span className="font-semibold">Scene {beat.index + 1}</span>
        <span className="tabular-nums text-ink-400">{beat.duration_sec}s</span>
      </div>
      {beat.narration.trim() && <p className="line-clamp-2 px-1 text-xs text-ink-300">{beat.narration}</p>}
      {!isFlow && <MotionToggle beat={beat} project={project} disabled={busy} size="sm" onChange={(mode) => onPatch(beat.id, { render_mode: mode })} />}
      {retry ? (
        <RerollPanel beat={beat} onEstimate={onRerollEstimate} onReroll={onReroll} onDone={() => setRetry(false)} />
      ) : (
        <div className="mt-auto flex gap-1.5">
          <button type="button" className="btn-ghost min-h-9 flex-1 px-2 text-xs" onClick={onEdit}>✎ Edit</button>
          {canRetry && (
            <button type="button" className="btn-ghost min-h-9 flex-1 px-2 text-xs" disabled={busy} onClick={() => setRetry(true)}>
              🎲 Try again
            </button>
          )}
        </div>
      )}
    </article>
  );
}
