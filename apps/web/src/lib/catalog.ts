// Static catalogs: formats, style presets, voices, camera motions, output dimensions.
import type { AspectRatio, CameraMotion, Fps, MotionModelId, ResolutionTier, VideoFormat } from "./types";

export interface FormatInfo {
  id: VideoFormat;
  label: string;
  description: string;
  defaultAspect: AspectRatio;
  defaultFps: Fps;
  defaultStyle: string;
  defaultMotionModel: MotionModelId;
  /** Typical beat length range (seconds) the planner should aim for. */
  beatRange: [number, number];
}

export const FORMAT_INFO: Record<VideoFormat, FormatInfo> = {
  documentary: {
    id: "documentary",
    label: "Documentary",
    description: "Long-form, story-driven narration with cinematic b-roll.",
    defaultAspect: "16:9",
    defaultFps: 24,
    defaultStyle: "cinematic_doc",
    defaultMotionModel: "ltx_video",
    beatRange: [5, 12],
  },
  "2d_anime": {
    id: "2d_anime",
    label: "2D Anime",
    description: "Cel-shaded anime storytelling.",
    defaultAspect: "16:9",
    defaultFps: 24,
    defaultStyle: "anime_cel",
    defaultMotionModel: "wan2_2",
    beatRange: [3, 8],
  },
  "3d_stylized": {
    id: "3d_stylized",
    label: "3D Stylized",
    description: "Stylized 3D animated look (soft global illumination).",
    defaultAspect: "16:9",
    defaultFps: 24,
    defaultStyle: "stylized_3d",
    defaultMotionModel: "wan2_2",
    beatRange: [3, 8],
  },
  explainer: {
    id: "explainer",
    label: "Explainer",
    description: "Clear, educational visuals with clean compositions.",
    defaultAspect: "16:9",
    defaultFps: 30,
    defaultStyle: "clean_explainer",
    defaultMotionModel: "ltx_video",
    beatRange: [4, 10],
  },
  shorts: {
    id: "shorts",
    label: "Shorts",
    description: "Fast vertical 15–60s hooks for Shorts / Reels.",
    defaultAspect: "9:16",
    defaultFps: 30,
    defaultStyle: "punchy_vertical",
    defaultMotionModel: "ltx_video",
    beatRange: [2, 5],
  },
};

export interface StylePreset {
  id: string;
  label: string;
  suffix: string;
  negative: string;
}

const BASE_NEGATIVE =
  "text, watermark, logo, subtitles, signature, blurry, low quality, jpeg artifacts, deformed hands, extra limbs, distorted face";

export const STYLE_PRESETS: StylePreset[] = [
  {
    id: "cinematic_doc",
    label: "Cinematic documentary",
    suffix: "cinematic documentary still, natural lighting, 35mm film, shallow depth of field, rich detail, realistic",
    negative: BASE_NEGATIVE + ", cartoon, anime",
  },
  {
    id: "anime_cel",
    label: "Anime cel-shaded",
    suffix: "2D anime style, cel shading, clean line art, vibrant colors, detailed background painting, studio quality",
    negative: BASE_NEGATIVE + ", photorealistic, 3d render",
  },
  {
    id: "stylized_3d",
    label: "Stylized 3D",
    suffix: "stylized 3D animation, soft global illumination, subsurface scattering, expressive characters, octane render",
    negative: BASE_NEGATIVE + ", photorealistic photo, flat 2d",
  },
  {
    id: "clean_explainer",
    label: "Clean explainer",
    suffix: "clean modern illustration, minimal composition, soft gradients, high clarity, educational visual",
    negative: BASE_NEGATIVE + ", clutter, gore",
  },
  {
    id: "punchy_vertical",
    label: "Punchy vertical",
    suffix: "bold high-contrast vertical composition, dynamic angle, vivid colors, eye-catching subject centered",
    negative: BASE_NEGATIVE,
  },
  {
    id: "noir",
    label: "Moody noir",
    suffix: "moody film noir, dramatic chiaroscuro lighting, volumetric haze, high contrast",
    negative: BASE_NEGATIVE + ", bright, cheerful",
  },
];

export function getStylePreset(id: string): StylePreset {
  return STYLE_PRESETS.find((s) => s.id === id) ?? STYLE_PRESETS[0];
}

export const VOICES: { id: string; label: string }[] = [
  { id: "en-US-AndrewNeural", label: "Andrew (US, warm male)" },
  { id: "en-US-AvaNeural", label: "Ava (US, expressive female)" },
  { id: "en-US-GuyNeural", label: "Guy (US, documentary male)" },
  { id: "en-US-JennyNeural", label: "Jenny (US, friendly female)" },
  { id: "en-GB-RyanNeural", label: "Ryan (UK male)" },
  { id: "en-GB-SoniaNeural", label: "Sonia (UK female)" },
  { id: "en-IN-PrabhatNeural", label: "Prabhat (India male)" },
  { id: "en-IN-NeerjaNeural", label: "Neerja (India female)" },
  { id: "hi-IN-MadhurNeural", label: "Madhur (Hindi male)" },
  { id: "hi-IN-SwaraNeural", label: "Swara (Hindi female)" },
];

export const CAMERA_MOTION_LABELS: Record<CameraMotion, string> = {
  zoom_in: "Zoom in",
  zoom_out: "Zoom out",
  pan_left: "Pan left",
  pan_right: "Pan right",
  pan_up: "Pan up",
  pan_down: "Pan down",
  static: "Static",
};

/** Final output dimensions for a project. */
export function outputDims(aspect: AspectRatio, res: ResolutionTier): { width: number; height: number } {
  const long = res === "1080p" ? 1920 : 1280;
  const short = res === "1080p" ? 1080 : 720;
  return aspect === "16:9" ? { width: long, height: short } : { width: short, height: long };
}

export function aspectValue(aspect: AspectRatio): number {
  return aspect === "16:9" ? 16 / 9 : 9 / 16;
}

/** Narration pace used for estimating beat length (edge-tts default ≈ 150 wpm). */
export const WORDS_PER_SECOND = 2.5;

export function wordCount(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

export function narrationSeconds(text: string): number {
  return wordCount(text) / WORDS_PER_SECOND;
}
