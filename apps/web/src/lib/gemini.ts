import "server-only";
import { GoogleGenAI, Type } from "@google/genai";
import { FORMAT_INFO, narrationSeconds, WORDS_PER_SECOND } from "./catalog";
import { CAMERA_MOTIONS, type CameraMotion, type Project } from "./types";

export interface PlannedBeat {
  duration_sec: number;
  narration: string;
  visual_prompt: string;
  camera_motion: CameraMotion;
  motion_priority: number;
}

export interface PlanResult {
  beats: PlannedBeat[];
  source: "gemini" | "heuristic";
  model?: string;
  warning?: string;
}

const responseSchema = {
  type: Type.OBJECT,
  properties: {
    beats: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          narration: { type: Type.STRING, description: "Exact voiceover text for this beat." },
          visual_prompt: { type: Type.STRING, description: "Concrete text-to-image/video prompt. No on-screen text." },
          duration_sec: { type: Type.NUMBER },
          camera_motion: { type: Type.STRING, enum: [...CAMERA_MOTIONS] },
          motion_priority: { type: Type.NUMBER, description: "0..1 how much this beat needs real motion." },
        },
        required: ["narration", "visual_prompt", "duration_sec", "camera_motion", "motion_priority"],
        propertyOrdering: ["narration", "visual_prompt", "duration_sec", "camera_motion", "motion_priority"],
      },
    },
  },
  required: ["beats"],
};

function buildPrompt(script: string, project: Project, targetSec?: number): string {
  const info = FORMAT_INFO[project.format];
  const [minB, maxB] = info.beatRange;
  return [
    `You are a senior video editor turning a script into a beat sheet for an AI-generated ${info.label} video (${project.aspect_ratio}, ${project.fps}fps).`,
    `Format notes: ${info.description}`,
    `Rules:`,
    `- Cover the ENTIRE script in order. If it is a full script, keep the author's wording for narration (light cleanup only). If it is only a topic or outline, write the narration yourself.`,
    `- There is NO fixed length: the story decides. ${targetSec ? `The user would like roughly ${Math.round(targetSec)} seconds total.` : "Do not pad or truncate."}`,
    `- Each beat is ${minB}-${maxB} seconds. duration_sec must be >= narration words / ${WORDS_PER_SECOND} + 0.4.`,
    `- One beat = one visual idea. Never let a single image carry more than 12 seconds.`,
    `- visual_prompt: concrete subject, setting, lighting, lens/composition; consistent characters and locations across beats; NO text, captions, logos or UI in the image. Compose for ${project.aspect_ratio === "9:16" ? "vertical 9:16 (subject centered, headroom)" : "horizontal 16:9"}.`,
    `- camera_motion: a Ken Burns move for the still version; vary it — never the same move 3 times in a row.`,
    `- motion_priority: near 1.0 for action, transformation, physical processes, the opening hook, and emotional peaks; near 0 for talking points, maps, objects at rest.`,
    `- Make the first beat a strong visual hook.`,
    ``,
    `SCRIPT:`,
    script.trim(),
  ].join("\n");
}

function sanitize(raw: unknown[], project: Project): PlannedBeat[] {
  const [minB, maxB] = FORMAT_INFO[project.format].beatRange;
  return raw
    .map((r) => r as Partial<PlannedBeat>)
    .filter((r) => typeof r.narration === "string" && typeof r.visual_prompt === "string")
    .map((r) => {
      const narration = r.narration!.trim();
      const needed = narrationSeconds(narration) + 0.4;
      const dur = Math.max(Number(r.duration_sec) || 0, needed, Math.min(minB, 2));
      return {
        narration,
        visual_prompt: r.visual_prompt!.trim(),
        duration_sec: Math.round(Math.min(Math.max(dur, 1.5), Math.max(maxB, needed)) * 10) / 10,
        camera_motion: (CAMERA_MOTIONS as readonly string[]).includes(r.camera_motion as string)
          ? (r.camera_motion as CameraMotion)
          : "zoom_in",
        motion_priority: Math.min(1, Math.max(0, Number(r.motion_priority) || 0)),
      };
    });
}

/** Offline fallback: sentence-split the script into beats of the format's typical length. */
export function heuristicPlan(script: string, project: Project): PlannedBeat[] {
  const [, maxB] = FORMAT_INFO[project.format].beatRange;
  const sentences = script
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?…])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const beats: PlannedBeat[] = [];
  let buf = "";
  const motions: CameraMotion[] = ["zoom_in", "pan_right", "zoom_out", "pan_left", "pan_up", "pan_down"];
  const push = () => {
    if (!buf) return;
    const i = beats.length;
    beats.push({
      narration: buf,
      visual_prompt: buf.replace(/["“”]/g, "").slice(0, 300),
      duration_sec: Math.round((narrationSeconds(buf) + 0.6) * 10) / 10,
      camera_motion: motions[i % motions.length],
      motion_priority: i === 0 ? 1 : /\b(explod|run|fly|grow|build|crash|move|race|fight|transform|pour|burn|flow)/i.test(buf) ? 0.8 : 0.3,
    });
    buf = "";
  };
  for (const s of sentences) {
    const candidate = buf ? `${buf} ${s}` : s;
    if (buf && narrationSeconds(candidate) + 0.6 > maxB) push();
    buf = buf ? `${buf} ${s}` : s;
  }
  push();
  return beats;
}

export async function planBeats(script: string, project: Project, targetSec?: number): Promise<PlanResult> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) {
    return { beats: heuristicPlan(script, project), source: "heuristic", warning: "GEMINI_API_KEY not set — used offline sentence splitter." };
  }
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const ai = new GoogleGenAI({ apiKey });
  try {
    const res = await ai.models.generateContent({
      model,
      contents: buildPrompt(script, project, targetSec),
      config: { responseMimeType: "application/json", responseSchema, temperature: 0.6 },
    });
    const parsed = JSON.parse(res.text ?? "{}") as { beats?: unknown[] };
    const beats = sanitize(parsed.beats ?? [], project);
    if (!beats.length) throw new Error("Gemini returned no beats");
    return { beats, source: "gemini", model };
  } catch (err) {
    return {
      beats: heuristicPlan(script, project),
      source: "heuristic",
      warning: `Gemini planning failed (${(err as Error).message}); used offline sentence splitter.`,
    };
  }
}
