// Per-beat source images (shared by the browser dropzone, API routes and the cost engine).
import type { Beat, ModelId } from "./types";

export const SOURCE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const SOURCE_IMAGE_MAX_BYTES = 25 * 1024 * 1024;
/** Image-to-video is wired for these motion models (ComfyUI LTXVImgToVideo). */
export const I2V_MODELS: readonly ModelId[] = ["ltx_video"];
/**
 * How strongly the first frame is pinned to the uploaded image (LTXVImgToVideo strength).
 * 1.0 = the node's default; lower values let LTX drift away from the photo (warping).
 */
export const I2V_STRENGTH = 1.0;
/** Added to image-to-video prompts: animate the photo gently instead of reinventing it. */
export const I2V_PROMPT_SUFFIX = "subtle natural motion, steady camera, the product keeps its exact shape, sharp focus";
export const I2V_NEGATIVE = "morphing, warping, melting, distorted shapes, sudden zoom, camera shake, motion blur, blurry, changing text";

type BeatLike = Pick<Beat, "render_mode" | "model_id" | "source_image_url">;

/** Still beat that shows the uploaded image instead of rendering a Flux still ($0 GPU). */
export function usesSourceStill(b: BeatLike): boolean {
  return b.render_mode === "still_ken_burns" && !!b.source_image_url;
}

/** Motion beat rendered image-to-video from the uploaded image. */
export function usesImageToVideo(b: BeatLike): boolean {
  return b.render_mode === "ai_motion" && !!b.source_image_url && I2V_MODELS.includes(b.model_id);
}

/** True when the stitcher has a visual for this beat. */
export function hasVisual(b: BeatLike & Pick<Beat, "status" | "asset_path">): boolean {
  if (usesSourceStill(b)) return true;
  return b.status === "ready" && !!b.asset_path;
}

export interface SourceImageValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export function validateSourceImage(
  meta: { width: number; height: number; size?: number; type?: string },
  target: { width: number; height: number },
): SourceImageValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (meta.type && !(SOURCE_IMAGE_TYPES as readonly string[]).includes(meta.type)) {
    errors.push(`Unsupported image type ${meta.type || "unknown"}. Use JPG, PNG or WebP.`);
  }
  if (meta.size && meta.size > SOURCE_IMAGE_MAX_BYTES) errors.push("Image is larger than 25 MB.");
  if (!meta.width || !meta.height) errors.push("Could not read image dimensions.");
  else {
    if (Math.min(meta.width, meta.height) < 512) errors.push(`Image is too small (${meta.width}×${meta.height}); use at least 512px on the short side.`);
    else if (meta.width < target.width * 0.75 && meta.height < target.height * 0.75) {
      warnings.push(`Image (${meta.width}×${meta.height}) is smaller than the ${target.width}×${target.height} output; it will be upscaled.`);
    }
    const ratio = meta.width / meta.height;
    const want = target.width / target.height;
    if (Math.abs(ratio - want) / want > 0.15) {
      warnings.push("Aspect ratio differs from the project: stills get a blurred fill behind the image; image-to-video center-crops it.");
    }
  }
  return { ok: errors.length === 0, errors, warnings };
}

export function sourceImageExt(type: string): "jpg" | "png" | "webp" {
  return type === "image/png" ? "png" : type === "image/webp" ? "webp" : "jpg";
}
