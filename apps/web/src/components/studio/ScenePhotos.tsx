"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";
import { outputDims } from "@/lib/catalog";
import { I2V_MODELS } from "@/lib/source-image";
import type { Beat, Project, ProjectAsset, ProjectBundle } from "@/lib/types";
import { composeAssets, uploadBeatImage } from "@/lib/upload-client";
import { ASSET_KIND_LABEL } from "./AssetTray";

interface Props {
  beat: Beat;
  project: Project;
  assets: ProjectAsset[];
  disabled: boolean;
  onPatch: (id: string, patch: Partial<Beat>) => Promise<void>;
  onReplace: (b: Beat) => void;
  onBundle: (b: ProjectBundle) => void;
}

/**
 * Per-scene photo picker from the tray. With 2+ photos the user chooses:
 *  - Combine: one frame built in the browser (model + product card) → one still ($0) or one
 *    image-to-video clip — never one GPU job per photo.
 *  - Split: one $0 photo scene per image, narration divided between them.
 */
export function ScenePhotos({ beat, project, assets, disabled, onPatch, onReplace, onBundle }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!assets.length) return null;

  const picked = beat.asset_ids;
  const trayUrls = new Set(assets.map((a) => a.url));
  const combined = picked.length > 1 && !!beat.source_image_url && !trayUrls.has(beat.source_image_url);
  const selected = picked.map((id) => assets.find((a) => a.id === id)).filter((a): a is ProjectAsset => !!a);

  const toggle = (id: string) => {
    const next = picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id].slice(-4);
    void onPatch(beat.id, { asset_ids: next });
  };

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const combine = () =>
    run("combine", async () => {
      const blob = await composeAssets(selected, outputDims(project.aspect_ratio, project.resolution));
      onReplace(await uploadBeatImage(beat.id, blob));
    });

  const split = () =>
    run("split", async () => {
      if (!window.confirm(`Split scene ${beat.index + 1} into ${selected.length} photo scenes? The narration is divided between them.`)) return;
      onBundle(await api<ProjectBundle>(`/api/beats/${beat.id}/split`, { body: {} }));
    });

  const motionNote =
    beat.render_mode === "ai_motion"
      ? I2V_MODELS.includes(beat.model_id)
        ? "AI Motion animates the combined frame (one clip)."
        : "Switch the model to LTX-Video to animate from your photo."
      : "Photo scenes use a smooth pan/zoom — no GPU.";

  return (
    <div className="rounded-xl border border-ink-700 bg-ink-900/60 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-ink-300">Use tray photos</span>
        {picked.length > 0 && (
          <button type="button" className="text-xs text-ink-400 hover:text-ink-200" disabled={disabled} onClick={() => void onPatch(beat.id, { asset_ids: [] })}>
            Clear
          </button>
        )}
      </div>
      <div className="flex gap-1.5 overflow-x-auto pb-1">
        {assets.map((a) => {
          const on = picked.includes(a.id);
          return (
            <button
              key={a.id}
              type="button"
              disabled={disabled}
              onClick={() => toggle(a.id)}
              aria-pressed={on}
              title={`${ASSET_KIND_LABEL[a.kind]}${a.label ? ` · ${a.label}` : ""}`}
              className={`relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 ${on ? "border-brand-400" : "border-transparent opacity-70 hover:opacity-100"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a.url} alt="" className="h-full w-full object-cover" loading="lazy" />
              {on && <span className="absolute right-0.5 top-0.5 grid h-4 w-4 place-items-center rounded-full bg-brand-500 text-[9px] text-white">{picked.indexOf(a.id) + 1}</span>}
            </button>
          );
        })}
      </div>
      {selected.length > 1 && (
        <div className="mt-2 space-y-1.5">
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn min-h-10 text-sm" disabled={disabled || busy !== null} onClick={() => void combine()}>
              {busy === "combine" ? "Combining…" : combined ? "↻ Re-combine into one frame" : "Combine into one frame"}
            </button>
            <button type="button" className="btn-ghost min-h-10 text-sm" disabled={disabled || busy !== null} onClick={() => void split()}>
              {busy === "split" ? "Splitting…" : `Split into ${selected.length} scenes`}
            </button>
          </div>
          <p className="text-[11px] text-ink-400">
            {combined ? "Showing the combined frame. " : `Showing photo 1 until you combine. `}
            {motionNote}
          </p>
        </div>
      )}
      {error && <p className="mt-1 text-xs text-rose-400">{error}</p>}
    </div>
  );
}
