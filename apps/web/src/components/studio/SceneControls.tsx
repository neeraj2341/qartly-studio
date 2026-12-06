"use client";

import { useEffect, useState } from "react";
import { formatUsd, GPU_LABELS, MODEL_PROFILES, effectiveModel, type PlanEstimate } from "@/lib/pricing";
import { usesSourceStill } from "@/lib/source-image";
import { GPU_TIERS, MODEL_IDS, type Beat, type GpuTier, type ModelId, type Project } from "@/lib/types";
import { modePrices, priceLabel } from "./ui";

export interface RerollOpts {
  newSeed: boolean;
  model_id?: ModelId;
  gpu_tier?: GpuTier;
}

/** The one choice most creators make per scene: a free/cheap still or paid AI motion. */
export function MotionToggle({
  beat,
  project,
  disabled,
  onChange,
  size = "md",
}: {
  beat: Beat;
  project: Project;
  disabled: boolean;
  onChange: (mode: Beat["render_mode"]) => void;
  size?: "sm" | "md";
}) {
  const prices = modePrices(beat, project);
  const isMotion = beat.render_mode === "ai_motion";
  const pad = size === "sm" ? "px-2 py-1.5 text-[11px]" : "px-3 py-2 text-xs";
  const opt = (active: boolean, tone: string) =>
    `flex-1 rounded-lg font-medium transition ${pad} ${active ? tone : "text-ink-400 hover:bg-ink-800 hover:text-ink-100"}`;
  return (
    <div className={`flex gap-1 rounded-xl border border-ink-700 bg-ink-900 p-1 ${size === "sm" ? "flex-col" : "max-sm:flex-col"}`} role="radiogroup" aria-label="Scene type">
      <button
        type="button"
        role="radio"
        aria-checked={!isMotion}
        disabled={disabled}
        onClick={() => isMotion && onChange("still_ken_burns")}
        className={opt(!isMotion, "bg-still-400/15 text-still-400 shadow-sm")}
        title={usesSourceStill({ ...beat, render_mode: "still_ken_burns" }) ? "Uses your photo with a smooth pan/zoom" : "AI-generated still image with a smooth pan/zoom"}
      >
        🖼 Still Photo · {priceLabel(prices.still)}
      </button>
      <button
        type="button"
        role="radio"
        aria-checked={isMotion}
        disabled={disabled}
        onClick={() => !isMotion && onChange("ai_motion")}
        className={opt(isMotion, "bg-motion-400/15 text-motion-400 shadow-sm")}
        title={beat.source_image_url ? "AI animates your photo into a video clip" : "AI-generated video clip"}
      >
        ✨ AI Motion · {priceLabel(prices.motion)}
      </button>
    </div>
  );
}

/** "Try again": new seed and/or a better model/GPU, priced before anything is sent. */
export function RerollPanel({
  beat,
  onEstimate,
  onReroll,
  onDone,
}: {
  beat: Beat;
  onEstimate: (id: string, opts: RerollOpts) => Promise<PlanEstimate>;
  onReroll: (id: string, opts: RerollOpts) => Promise<void>;
  onDone: () => void;
}) {
  const [opts, setOpts] = useState<RerollOpts>({ newSeed: true });
  const [est, setEst] = useState<PlanEstimate | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const model = effectiveModel(beat);

  const refresh = async (next: RerollOpts) => {
    setOpts(next);
    setErr(null);
    try {
      setEst(await onEstimate(beat.id, next));
    } catch (e) {
      setEst(null);
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    void refresh({ newSeed: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- price once on open; later changes call refresh directly
  }, [beat.id]);

  const blocked = !est || !(est.caps?.allowed ?? true) || est.blocking.length > 0;
  return (
    <div className="space-y-2 rounded-xl border border-ink-700 bg-ink-900 p-3 text-xs">
      <p className="font-medium text-ink-100">Try this scene again</p>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={opts.newSeed} onChange={(e) => refresh({ ...opts, newSeed: e.target.checked })} />
        Different variation (new seed)
      </label>
      <select
        className="input py-1.5 text-xs"
        value={opts.model_id ?? ""}
        onChange={(e) => refresh({ ...opts, model_id: (e.target.value || undefined) as ModelId | undefined })}
        aria-label="Model for retry"
      >
        <option value="">Same model ({MODEL_PROFILES[model].label})</option>
        {MODEL_IDS.filter((m) => m !== "google_flow" && m !== model).map((m) => (
          <option key={m} value={m}>Switch to {MODEL_PROFILES[m].label}</option>
        ))}
      </select>
      <select
        className="input py-1.5 text-xs"
        value={opts.gpu_tier ?? ""}
        onChange={(e) => refresh({ ...opts, gpu_tier: (e.target.value || undefined) as GpuTier | undefined })}
        aria-label="GPU for retry"
      >
        <option value="">Same GPU ({GPU_LABELS[beat.gpu_tier]})</option>
        {GPU_TIERS.filter((t) => t !== "CPU" && t !== beat.gpu_tier).map((t) => (
          <option key={t} value={t}>Use {GPU_LABELS[t]}</option>
        ))}
      </select>
      {est && (
        <div className="tabular-nums text-ink-300">
          Costs about {formatUsd(est.gpu_usd, 4)}. Your video re-exports automatically afterwards.
          {[...(est.caps?.reasons ?? []), ...est.blocking].map((r) => (
            <p key={r} className="text-rose-400">⛔ {r}</p>
          ))}
        </div>
      )}
      {err && <p className="text-rose-400">{err}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-ghost min-h-9 flex-1" onClick={onDone}>Cancel</button>
        <button
          type="button"
          className="btn-primary min-h-9 flex-1"
          disabled={busy || blocked}
          onClick={async () => {
            setBusy(true);
            setErr(null);
            try {
              await onReroll(beat.id, opts);
              onDone();
            } catch (e) {
              setErr((e as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Sending…" : est ? `Try again · ${formatUsd(est.gpu_usd, 3)}` : "Pricing…"}
        </button>
      </div>
    </div>
  );
}
