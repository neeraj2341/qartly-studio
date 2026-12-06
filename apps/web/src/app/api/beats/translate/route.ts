import { narrationSeconds } from "@/lib/catalog";
import { getRepo } from "@/lib/db";
import { requireOwnedProject } from "@/lib/entitlements";
import { translateNarrations } from "@/lib/gemini";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";
import { getLanguage, isLanguage, voiceFor } from "@/lib/i18n";
import { loadBundle } from "@/lib/services";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/**
 * Switches a planned video to another language: translates every scene's narration (scenes
 * and visuals stay), picks a matching voice, and re-fits scene lengths to the new pace —
 * longer translations stretch the scene, much shorter ones trim dead air.
 * Free: Gemini text only, no GPU.
 */
export const POST = route(async (req: Request) => {
  const body = await readJson<{ projectId: string; language: string }>(req);
  const project = await requireOwnedProject(requireString(body.projectId, "projectId"));
  if (!isLanguage(body.language)) throw new HttpError(400, "Unsupported language");
  const repo = getRepo();
  const beats = await repo.listBeats(project.id);
  if (beats.some((b) => b.status === "queued" || b.status === "rendering")) throw new HttpError(409, "Scenes are rendering — wait for them to finish.");

  const lang = getLanguage(body.language);
  await repo.updateProject(project.id, { language: lang.code, voice: voiceFor(lang.code, project.voice) });
  if (!beats.length) return json({ ...(await loadBundle(project.id)), translate: { source: "none" } });

  const tr = await translateNarrations(beats.map((b) => b.narration), lang.code, project.format);
  let changed = 0;
  if (tr.source === "gemini") {
    for (let i = 0; i < beats.length; i++) {
      const b = beats[i];
      const narration = tr.narrations[i];
      const speech = narrationSeconds(narration, lang.code);
      // Grow to fit the voice; trim only silence beyond ~1.5 s (never below 1.5 s total).
      const fit = Math.max(speech + 0.4, Math.min(b.duration_sec, speech + 1.5), 1.5);
      const duration_sec = Math.round(Math.min(120, fit) * 10) / 10;
      if (duration_sec !== b.duration_sec) changed++;
      await repo.updateBeat(b.id, { narration, language: null, duration_sec });
    }
  }
  const before = beats.reduce((s, b) => s + b.duration_sec, 0);
  const bundle = await loadBundle(project.id);
  const after = bundle.beats.reduce((s, b) => s + b.duration_sec, 0);
  return json({
    ...bundle,
    translate: { source: tr.source, model: tr.model, warning: tr.warning, retimed: changed, before_sec: before, after_sec: after },
  });
});
