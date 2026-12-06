"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { FORMAT_INFO } from "@/lib/catalog";
import { LANGUAGES } from "@/lib/i18n";
import { FORMATS, type AspectRatio, type Fps, type Project, type VideoFormat } from "@/lib/types";

export function NewProjectForm({ defaultLanguage = "en" }: { defaultLanguage?: string }) {
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<VideoFormat>("documentary");
  const [aspect, setAspect] = useState<AspectRatio>("16:9");
  const [fps, setFps] = useState<Fps>(24);
  const [language, setLanguage] = useState(defaultLanguage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickFormat = (f: VideoFormat) => {
    setFormat(f);
    setAspect(FORMAT_INFO[f].defaultAspect);
    setFps(FORMAT_INFO[f].defaultFps);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { project } = await api<{ project: Project }>("/api/projects", {
        body: { title: title || `${FORMAT_INFO[format].label} video`, format, aspect_ratio: aspect, fps, language },
      });
      router.push(`/studio/${project.id}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="card space-y-4 p-4">
      <h2 className="font-semibold">New video</h2>
      <div>
        <label className="label" htmlFor="np-title">Title</label>
        <input id="np-title" className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The secret life of octopuses" />
      </div>
      <div>
        <span className="label">Format</span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {FORMATS.map((f) => (
            <button
              type="button"
              key={f}
              onClick={() => pickFormat(f)}
              className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${format === f ? "border-brand-400 bg-brand-500/15" : "border-ink-600 hover:bg-ink-800"}`}
            >
              <div className="font-medium">{FORMAT_INFO[f].label}</div>
              <div className="text-[11px] leading-tight text-ink-400">{FORMAT_INFO[f].description}</div>
            </button>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="np-aspect">Aspect</label>
          <select id="np-aspect" className="input" value={aspect} onChange={(e) => setAspect(e.target.value as AspectRatio)}>
            <option value="16:9">16:9 · YouTube</option>
            <option value="9:16">9:16 · Shorts / Reels</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="np-fps">Frame rate</label>
          <select id="np-fps" className="input" value={fps} onChange={(e) => setFps(Number(e.target.value) as Fps)}>
            <option value={24}>24 fps</option>
            <option value={30}>30 fps</option>
          </select>
        </div>
      </div>
      <div>
        <label className="label" htmlFor="np-lang">Video language</label>
        <select id="np-lang" className="input" value={language} onChange={(e) => setLanguage(e.target.value)}>
          {LANGUAGES.map((l) => (
            <option key={l.code} value={l.code}>
              {l.native} · {l.label}
            </option>
          ))}
        </select>
        <p className="mt-1 text-[11px] text-ink-400">Narration, voice and captions use this language. You can translate later.</p>
      </div>
      {error && <p className="text-sm text-rose-400">{error}</p>}
      <button className="btn-primary w-full" disabled={busy}>
        {busy ? "Creating…" : "Create & open Studio"}
      </button>
    </form>
  );
}
