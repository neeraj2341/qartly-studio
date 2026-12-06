"use client";

import { useRef, useState } from "react";
import { readImageSize, uploadBeatImage } from "@/lib/upload-client";
import { outputDims } from "@/lib/catalog";
import { I2V_MODELS, SOURCE_IMAGE_TYPES, usesSourceStill, validateSourceImage } from "@/lib/source-image";
import type { Beat, Project } from "@/lib/types";
import { beatBadge, TONE_CLASS } from "./ui";

export interface Preview {
  url: string;
  video: boolean;
}

/** What to show for a scene: an uploaded still beats an older render; a motion scene shows its clip, else its photo. */
export function scenePreview(beat: Beat): Preview | null {
  if (usesSourceStill(beat)) return { url: beat.source_image_url!, video: false };
  if (beat.asset_url) return { url: beat.asset_url, video: /\.(mp4|mov|webm)(\?|$)/i.test(beat.asset_path ?? "") };
  if (beat.source_image_url && beat.model_id !== "google_flow") return { url: beat.source_image_url, video: false };
  return null;
}

export function aspectBox(project: Project) {
  return project.aspect_ratio === "9:16" ? "aspect-[9/16]" : "aspect-video";
}

/** Inline image/video player with a plain-English status badge. */
export function MediaPreview({ beat, project, className = "" }: { beat: Beat; project: Project; className?: string }) {
  const preview = scenePreview(beat);
  const badge = beatBadge(beat);
  const busy = beat.status === "queued" || beat.status === "rendering";
  return (
    <div className={`relative overflow-hidden rounded-xl bg-ink-950 ${aspectBox(project)} ${className}`}>
      {preview ? (
        preview.video ? (
          <video src={preview.url} className="h-full w-full object-cover" muted loop playsInline controls preload="metadata" />
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview.url} alt={`Scene ${beat.index + 1}`} className="h-full w-full object-cover" loading="lazy" />
        )
      ) : (
        <div className="grid h-full place-items-center p-3 text-center text-xs text-ink-400">
          {busy ? "Generating…" : beat.model_id === "google_flow" ? "Waiting for your Flow clip" : "Preview appears after you generate"}
        </div>
      )}
      <span className={`chip absolute left-2 top-2 backdrop-blur ${TONE_CLASS[badge.tone]} ${busy ? "animate-pulse" : ""}`}>{badge.label}</span>
      {busy && <div className="pointer-events-none absolute inset-0 animate-pulse bg-amber-400/5" />}
    </div>
  );
}

interface Props {
  beat: Beat;
  project: Project;
  disabled: boolean;
  onUploaded: (b: Beat) => void;
  onRemove: () => Promise<void>;
}

/**
 * Large product-photo slot: drop or tap to upload (signed URL → qartly-uploads →
 * beats.source_image_url). Shows the scene preview once there is one.
 */
export function PhotoSlot({ beat, project, disabled, onUploaded, onRemove }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] });
  const hasPreview = scenePreview(beat) !== null;
  const isMotion = beat.render_mode === "ai_motion";

  const handle = async (file: File) => {
    if (disabled) return;
    setMessages({ errors: [], warnings: [] });
    try {
      const { width, height } = await readImageSize(file);
      const v = validateSourceImage({ width, height, size: file.size, type: file.type }, outputDims(project.aspect_ratio, project.resolution));
      setMessages({ errors: v.errors, warnings: v.warnings });
      if (!v.ok) return;
      setProgress(0);
      onUploaded(await uploadBeatImage(beat.id, file, setProgress));
    } catch (err) {
      setMessages((s) => ({ ...s, errors: [(err as Error).message] }));
    } finally {
      setProgress(null);
    }
  };

  const pick = () => !disabled && inputRef.current?.click();

  return (
    <div>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled) setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void handle(f);
        }}
        className={`relative rounded-xl transition ${drag ? "ring-2 ring-brand-400 ring-offset-2 ring-offset-ink-850" : ""}`}
      >
        {hasPreview ? (
          <MediaPreview beat={beat} project={project} />
        ) : (
          <button
            type="button"
            onClick={pick}
            disabled={disabled}
            className={`flex w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-ink-600 bg-ink-900 p-4 text-center transition hover:border-brand-400 hover:bg-brand-500/5 disabled:cursor-not-allowed disabled:opacity-50 ${aspectBox(project)}`}
          >
            <span className="grid h-12 w-12 place-items-center rounded-full bg-ink-800 text-2xl" aria-hidden>📷</span>
            <span className="text-sm font-semibold text-ink-100">Add product photo</span>
            <span className="max-w-[16rem] text-xs text-ink-400">Drop an image or tap to choose · JPG, PNG or WebP</span>
          </button>
        )}
        {progress !== null && (
          <div className="absolute inset-0 grid place-items-center rounded-xl bg-ink-950/80 p-4">
            <div className="w-full max-w-48 text-center text-xs">
              <div className="mb-2">Uploading… {Math.round(progress * 100)}%</div>
              <div className="h-1.5 overflow-hidden rounded-full bg-ink-700">
                <div className="h-full bg-brand-400 transition-all" style={{ width: `${progress * 100}%` }} />
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
        {hasPreview && (
          <button type="button" className="btn-ghost min-h-9 flex-1" disabled={disabled || progress !== null} onClick={pick}>
            📷 {beat.source_image_url ? "Replace photo" : "Use my own photo"}
          </button>
        )}
        {beat.source_image_url && (
          <button
            type="button"
            className="min-h-9 px-2 text-ink-400 underline-offset-2 hover:text-rose-300 hover:underline disabled:opacity-50"
            disabled={disabled || progress !== null}
            onClick={() => void onRemove()}
          >
            Remove photo
          </button>
        )}
      </div>
      {beat.source_image_url && isMotion && !I2V_MODELS.includes(beat.model_id) && (
        <p className="mt-1 text-xs text-amber-300">This AI model doesn&apos;t animate photos. Switch the model to LTX-Video in Advanced settings.</p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={SOURCE_IMAGE_TYPES.join(",")}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void handle(f);
        }}
      />
      {messages.errors.map((m) => (
        <p key={m} className="mt-1 text-xs text-rose-400">✕ {m}</p>
      ))}
      {messages.warnings.map((m) => (
        <p key={m} className="mt-1 text-xs text-amber-300">! {m}</p>
      ))}
    </div>
  );
}
