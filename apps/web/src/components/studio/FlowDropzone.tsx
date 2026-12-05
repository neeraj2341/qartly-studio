"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { validateFlowClip, FLOW_ACCEPTED_TYPES } from "@/lib/flow";
import type { Beat, FlowClipMeta, Project } from "@/lib/types";

type FrameCbVideo = HTMLVideoElement & {
  requestVideoFrameCallback?: (cb: (now: number, meta: { mediaTime: number; presentedFrames: number }) => void) => number;
};

function readMeta(file: File): Promise<{ width: number; height: number; duration: number; fps: number | null }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video") as FrameCbVideo;
    v.preload = "auto";
    v.muted = true;
    v.playsInline = true;
    v.src = url;
    const done = (fps: number | null) => {
      v.pause();
      URL.revokeObjectURL(url);
      resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration, fps });
    };
    v.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This file can't be decoded by the browser."));
    };
    v.onloadedmetadata = () => {
      if (!v.requestVideoFrameCallback) return done(null);
      // Measure fps from presented frames vs. media time over ~20 frames.
      let first: { t: number; f: number } | null = null;
      let settled = false;
      const timer = setTimeout(() => !settled && ((settled = true), done(null)), 4000);
      const cb = (_n: number, m: { mediaTime: number; presentedFrames: number }) => {
        if (settled) return;
        if (!first) first = { t: m.mediaTime, f: m.presentedFrames };
        const df = m.presentedFrames - first.f;
        const dt = m.mediaTime - first.t;
        if (df >= 20 && dt > 0) {
          settled = true;
          clearTimeout(timer);
          done(Math.round((df / dt) * 100) / 100);
        } else v.requestVideoFrameCallback!(cb);
      };
      v.requestVideoFrameCallback(cb);
      v.play().catch(() => {
        settled = true;
        clearTimeout(timer);
        done(null);
      });
    };
  });
}

function putWithProgress(url: string, file: File, onProgress: (p: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("content-type", file.type || "video/mp4");
    xhr.setRequestHeader("x-upsert", "true");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status}) ${xhr.responseText.slice(0, 200)}`)));
    xhr.onerror = () => reject(new Error("Network error during upload"));
    xhr.send(file);
  });
}

export function FlowDropzone({ beat, project, onUploaded }: { beat: Beat; project: Project; onUploaded: (b: Beat) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [drag, setDrag] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [messages, setMessages] = useState<{ errors: string[]; warnings: string[] }>({ errors: [], warnings: [] });

  const handle = async (file: File) => {
    setMessages({ errors: [], warnings: [] });
    try {
      const m = await readMeta(file);
      const meta: FlowClipMeta = { filename: file.name, width: m.width, height: m.height, fps: m.fps, duration_sec: m.duration };
      const v = validateFlowClip(
        { width: m.width, height: m.height, fps: m.fps, duration_sec: m.duration, size: file.size, type: file.type },
        { aspect: project.aspect_ratio, fps: project.fps, beatDurationSec: beat.duration_sec },
      );
      setMessages({ errors: v.errors, warnings: v.warnings });
      if (!v.ok) return;
      setProgress(0);
      const { path, upload } = await api<{ path: string; upload: { url: string } }>("/api/uploads/flow", {
        body: { beatId: beat.id, filename: file.name, type: file.type, size: file.size, width: m.width, height: m.height, fps: m.fps, duration_sec: m.duration },
      });
      await putWithProgress(upload.url, file, setProgress);
      const { beat: saved } = await api<{ beat: Beat }>("/api/uploads/flow/complete", { body: { beatId: beat.id, path, meta } });
      onUploaded(saved);
    } catch (err) {
      setMessages((s) => ({ ...s, errors: [(err as Error).message] }));
    } finally {
      setProgress(null);
    }
  };

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void handle(f);
        }}
        className={`grid min-h-24 cursor-pointer place-items-center rounded-lg border-2 border-dashed p-3 text-center text-xs transition-colors ${drag ? "border-motion-400 bg-motion-400/10" : "border-ink-600 hover:border-ink-400"}`}
      >
        {progress !== null ? (
          <div className="w-full">
            <div className="mb-1">Uploading… {Math.round(progress * 100)}%</div>
            <div className="h-1.5 overflow-hidden rounded bg-ink-700">
              <div className="h-full bg-motion-400" style={{ width: `${progress * 100}%` }} />
            </div>
          </div>
        ) : (
          <span>
            <strong className="text-ink-100">Drop Google Flow clip</strong> or tap to choose
            <br />
            <span className="text-ink-400">
              {project.aspect_ratio} · ≥720p · {project.fps} fps preferred · {beat.duration_sec}s beat
            </span>
          </span>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={FLOW_ACCEPTED_TYPES.join(",")}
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
