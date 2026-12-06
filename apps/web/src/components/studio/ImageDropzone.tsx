"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { outputDims } from "@/lib/catalog";
import { I2V_MODELS, SOURCE_IMAGE_TYPES, validateSourceImage } from "@/lib/source-image";
import type { Beat, Project } from "@/lib/types";

function readImageSize(file: File): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This image can't be decoded by the browser."));
    };
    img.src = url;
  });
}

function putWithProgress(url: string, file: File, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", file.type);
    xhr.setRequestHeader("x-upsert", "true");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}) ${xhr.responseText.slice(0, 200)}`)));
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(file);
  });
}

interface Props {
  beat: Beat;
  project: Project;
  disabled: boolean;
  onUploaded: (b: Beat) => void;
  onRemove: () => Promise<void>;
}

/** Per-beat source image: a Ken Burns still ($0 GPU) or the first frame for LTX image-to-video. */
export function ImageDropzone({ beat, project, disabled, onUploaded, onRemove }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] });
  const isMotion = beat.render_mode === "ai_motion";
  const i2vCapable = I2V_MODELS.includes(beat.model_id);

  const handle = async (file: File) => {
    if (disabled) return;
    setMessages({ errors: [], warnings: [] });
    try {
      const { width, height } = await readImageSize(file);
      const v = validateSourceImage({ width, height, size: file.size, type: file.type }, outputDims(project.aspect_ratio, project.resolution));
      setMessages({ errors: v.errors, warnings: v.warnings });
      if (!v.ok) return;
      setProgress(0);
      const { path, upload } = await api<{ path: string; upload: { url: string } }>("/api/uploads/image", {
        body: { beatId: beat.id, type: file.type, size: file.size, width, height },
      });
      await putWithProgress(upload.url, file, setProgress);
      const { beat: saved } = await api<{ beat: Beat }>("/api/uploads/image/complete", { body: { beatId: beat.id, path } });
      onUploaded(saved);
    } catch (err) {
      setMessages((s) => ({ ...s, errors: [(err as Error).message] }));
    } finally {
      setProgress(null);
    }
  };

  const hint = isMotion
    ? i2vCapable
      ? "LTX-Video animates from this image"
      : "Only LTX-Video uses the image (image-to-video)"
    : "Used as the still · smooth pan/zoom · $0 GPU";

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-disabled={disabled}
        onClick={() => !disabled && inputRef.current?.click()}
        onKeyDown={(e) => !disabled && (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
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
        className={`grid min-h-14 place-items-center rounded-lg border-2 border-dashed p-2 text-center text-xs transition-colors ${
          disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
        } ${drag ? "border-still-400 bg-still-400/10" : "border-ink-600 hover:border-ink-400"}`}
      >
        {progress !== null ? (
          <div className="w-full">
            <div className="mb-1">Uploading… {Math.round(progress * 100)}%</div>
            <div className="h-1.5 overflow-hidden rounded bg-ink-700">
              <div className="h-full bg-still-400" style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
        ) : (
          <span>
            <strong className="text-ink-100">{beat.source_image_url ? "Replace image" : "Upload image"}</strong> (drop or tap)
            <br />
            <span className={isMotion && !i2vCapable ? "text-amber-300" : "text-ink-400"}>{hint}</span>
          </span>
        )}
      </div>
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
      {beat.source_image_url && progress === null && (
        <button className="mt-1 w-full text-[11px] text-ink-400 underline hover:text-rose-300" disabled={disabled} onClick={() => void onRemove()}>
          Remove image{isMotion ? " (back to text-to-video)" : " (back to Flux still)"}
        </button>
      )}
      {messages.errors.map((m) => (
        <p key={m} className="mt-1 text-xs text-rose-400">✕ {m}</p>
      ))}
      {messages.warnings.map((m) => (
        <p key={m} className="mt-1 text-xs text-amber-300">! {m}</p>
      ))}
    </div>
  );
}
