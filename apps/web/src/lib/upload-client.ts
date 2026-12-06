"use client";
// Browser helpers for image uploads (signed PUT → Supabase / local media) and the
// zero-GPU canvas compositor used for "model + product in one frame".
import { api } from "./api-client";
import type { AssetKind, Beat, ProjectAsset } from "./types";

export function readImageSize(file: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve({ width: img.naturalWidth, height: img.naturalHeight });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("This image can't be opened. Try a JPG or PNG."));
    };
    img.src = url;
  });
}

export function putWithProgress(url: string, file: Blob, onProgress: (p: number) => void = () => {}): Promise<void> {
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

/** Uploads an image as a beat's source image (same flow as the photo slot). */
export async function uploadBeatImage(beatId: string, file: Blob, onProgress?: (p: number) => void): Promise<Beat> {
  const { width, height } = await readImageSize(file);
  const { path, upload } = await api<{ path: string; upload: { url: string } }>("/api/uploads/image", {
    body: { beatId, type: file.type, size: file.size, width, height },
  });
  await putWithProgress(upload.url, file, onProgress);
  const { beat } = await api<{ beat: Beat }>("/api/uploads/image/complete", { body: { beatId, path } });
  return beat;
}

/** Adds a photo to the project's asset tray. */
export async function uploadAsset(projectId: string, file: File, kind: AssetKind, onProgress?: (p: number) => void): Promise<ProjectAsset> {
  const { width, height } = await readImageSize(file);
  const label = file.name.replace(/\.[^.]+$/, "").slice(0, 60);
  const { path, upload } = await api<{ path: string; upload: { url: string } }>(`/api/projects/${projectId}/assets`, {
    body: { type: file.type, size: file.size, width, height },
  });
  await putWithProgress(upload.url, file, onProgress);
  const { asset } = await api<{ asset: ProjectAsset }>(`/api/projects/${projectId}/assets/complete`, {
    body: { path, kind, label, width, height },
  });
  return asset;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Couldn't load a photo for the combined frame."));
    img.src = src;
  });
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const sw = w / s;
  const sh = h / s;
  ctx.drawImage(img, (img.naturalWidth - sw) / 2, (img.naturalHeight - sh) / 2, sw, sh, x, y, w, h);
}

function drawContain(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number) {
  const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
  const dw = img.naturalWidth * s;
  const dh = img.naturalHeight * s;
  ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Builds ONE frame from several tray photos so a single image-to-video render (or a $0
 * pan/zoom still) can show them together — no extra GPU jobs.
 *  - model + product: model fills the frame, product sits on a clean card in the lower corner.
 *  - otherwise: an even split (side by side for 16:9, stacked for 9:16).
 */
export async function composeAssets(assets: ProjectAsset[], size: { width: number; height: number }): Promise<Blob> {
  if (assets.length < 2) throw new Error("Pick at least two photos to combine.");
  const { width: W, height: H } = size;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#0b0d12";
  ctx.fillRect(0, 0, W, H);
  const imgs = await Promise.all(assets.slice(0, 4).map((a) => loadImage(a.url)));

  const modelIdx = assets.findIndex((a) => a.kind === "model");
  const productIdx = assets.findIndex((a) => a.kind === "product");
  if (assets.length === 2 && modelIdx >= 0 && productIdx >= 0) {
    drawCover(ctx, imgs[modelIdx], 0, 0, W, H);
    const vertical = H > W;
    const cardW = Math.round((vertical ? 0.46 : 0.3) * W);
    const cardH = Math.round(cardW * 1.1);
    const m = Math.round(Math.min(W, H) * 0.045);
    const x = W - cardW - m;
    const y = H - cardH - m - (vertical ? Math.round(H * 0.12) : 0); // keep clear of captions
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = m;
    roundRect(ctx, x, y, cardW, cardH, m * 0.6);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.restore();
    ctx.save();
    roundRect(ctx, x, y, cardW, cardH, m * 0.6);
    ctx.clip();
    drawContain(ctx, imgs[productIdx], x + m * 0.4, y + m * 0.4, cardW - m * 0.8, cardH - m * 0.8);
    ctx.restore();
  } else {
    const n = imgs.length;
    const vertical = H > W;
    const gap = Math.round(Math.min(W, H) * 0.01);
    imgs.forEach((img, i) => {
      const cw = vertical ? W : (W - gap * (n - 1)) / n;
      const ch = vertical ? (H - gap * (n - 1)) / n : H;
      drawCover(ctx, img, vertical ? 0 : i * (cw + gap), vertical ? i * (ch + gap) : 0, cw, ch);
    });
  }
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't build the combined frame."))), "image/jpeg", 0.92),
  );
}
