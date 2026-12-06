"use client";

import { useRef, useState } from "react";
import { api } from "@/lib/api-client";
import { SOURCE_IMAGE_TYPES } from "@/lib/source-image";
import type { AssetKind, Project, ProjectAsset } from "@/lib/types";
import { uploadAsset } from "@/lib/upload-client";

export const ASSET_KIND_LABEL: Record<AssetKind, string> = { model: "Model", product: "Product", other: "Photo" };
const KIND_TONE: Record<AssetKind, string> = {
  model: "bg-sky-500/80 text-white",
  product: "bg-emerald-500/80 text-white",
  other: "bg-ink-700/90 text-ink-100",
};

interface Props {
  project: Project;
  assets: ProjectAsset[];
  locked: boolean;
  onChange: (assets: ProjectAsset[]) => void;
}

/**
 * Project photo tray: upload model / product shots once, then assign them to any scene.
 * Photos are stored in the public qartly-uploads bucket; using one costs no GPU.
 */
export function AssetTray({ project, assets, locked, onChange }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<AssetKind>("product");
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const add = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    let list = assets;
    const all = [...files].slice(0, 12);
    try {
      for (let i = 0; i < all.length; i++) {
        setProgress(`Uploading ${i + 1} of ${all.length}…`);
        const a = await uploadAsset(project.id, all[i], kind, (p) => setProgress(`Uploading ${i + 1} of ${all.length} · ${Math.round(p * 100)}%`));
        list = [...list, a];
        onChange(list);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProgress(null);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const retag = async (a: ProjectAsset, next: AssetKind) => {
    try {
      const { asset } = await api<{ asset: ProjectAsset }>(`/api/assets/${a.id}`, { method: "PATCH", body: { kind: next } });
      onChange(assets.map((x) => (x.id === a.id ? asset : x)));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const remove = async (a: ProjectAsset) => {
    if (!window.confirm("Remove this photo from the tray and from any scenes using it?")) return;
    try {
      await api(`/api/assets/${a.id}`, { method: "DELETE" });
      onChange(assets.filter((x) => x.id !== a.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <section className="card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold">Photos</h2>
          <p className="text-xs text-ink-400">Model and product shots for this video. Assign them to scenes below — photo scenes cost no GPU.</p>
        </div>
        <div className="flex items-center gap-2">
          <div role="radiogroup" aria-label="Photo type" className="inline-flex rounded-lg border border-ink-600 p-0.5">
            {(["model", "product", "other"] as AssetKind[]).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={`min-h-9 rounded-md px-2.5 text-xs font-medium ${kind === k ? "bg-ink-700 text-ink-100" : "text-ink-400"}`}
              >
                {ASSET_KIND_LABEL[k]}
              </button>
            ))}
          </div>
          <button type="button" className="btn-primary min-h-10" disabled={locked || progress !== null} onClick={() => inputRef.current?.click()}>
            + Add {ASSET_KIND_LABEL[kind].toLowerCase()} photos
          </button>
          <input ref={inputRef} type="file" accept={SOURCE_IMAGE_TYPES.join(",")} multiple hidden onChange={(e) => void add(e.target.files)} />
        </div>
      </div>

      {progress && <p className="mt-2 text-xs text-brand-300">{progress}</p>}
      {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}

      {assets.length > 0 ? (
        <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-8">
          {assets.map((a) => (
            <li key={a.id} className="group relative overflow-hidden rounded-lg border border-ink-700 bg-ink-900">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={a.url} alt={a.label ?? ASSET_KIND_LABEL[a.kind]} className="aspect-square w-full object-cover" loading="lazy" />
              <select
                aria-label="Photo type"
                value={a.kind}
                disabled={locked}
                onChange={(e) => void retag(a, e.target.value as AssetKind)}
                className={`absolute left-1 top-1 rounded-md border-0 px-1 py-0.5 text-[10px] font-semibold ${KIND_TONE[a.kind]}`}
              >
                {(["model", "product", "other"] as AssetKind[]).map((k) => (
                  <option key={k} value={k}>{ASSET_KIND_LABEL[k]}</option>
                ))}
              </select>
              <button
                type="button"
                aria-label="Remove photo"
                disabled={locked}
                onClick={() => void remove(a)}
                className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-md bg-black/60 text-xs text-white opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <button
          type="button"
          className="mt-3 grid w-full place-items-center rounded-lg border border-dashed border-ink-600 p-5 text-sm text-ink-400 hover:border-ink-400"
          onClick={() => inputRef.current?.click()}
          disabled={locked}
        >
          Drop in your model and product photos (JPG, PNG or WebP)
        </button>
      )}
    </section>
  );
}
