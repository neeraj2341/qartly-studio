// Pre-export YouTube monetization quality linter (YPP "inauthentic / repetitious content" guard).
import { effectiveModel, MODEL_PROFILES } from "./pricing";
import { hasVisual } from "./source-image";
import type { Beat } from "./types";

export type LintSeverity = "error" | "warning" | "info";

export interface LintIssue {
  rule: "identical_camera_motion" | "static_stretch" | "missing_narration" | "unrendered_beat" | "short_video";
  severity: LintSeverity;
  beatIndexes: number[];
  message: string;
}

export const STATIC_STRETCH_LIMIT_SEC = 12;
export const YPP_DEADLINE = "2027-02-01";

/** Seconds of a beat that show no new visual information. */
export function staticSeconds(beat: Beat): number {
  // A still is one image for its whole duration, even with a Ken Burns move on it.
  if (beat.render_mode === "still_ken_burns") return beat.duration_sec;
  const p = MODEL_PROFILES[effectiveModel(beat)];
  if (p.kind !== "video") return 0;
  // Stitcher slows clips up to 1.5x, then holds the last frame.
  return Math.max(0, beat.duration_sec - p.maxClipSec * 1.5);
}

export function lintBeats(beats: Beat[]): LintIssue[] {
  const issues: LintIssue[] = [];
  const sorted = [...beats].sort((a, b) => a.index - b.index);

  // 1) Consecutive identical camera motions on stills (repetitive slideshow feel).
  let run: Beat[] = [];
  const flushRun = () => {
    if (run.length >= 2) {
      issues.push({
        rule: "identical_camera_motion",
        severity: run.length >= 3 ? "error" : "warning",
        beatIndexes: run.map((b) => b.index),
        message: `${run.length} consecutive still beats use the same "${run[0].camera_motion}" camera move (beats ${run.map((b) => b.index + 1).join(", ")}). Vary the motion or switch one to AI motion.`,
      });
    }
    run = [];
  };
  for (const b of sorted) {
    if (b.render_mode !== "still_ken_burns") {
      flushRun();
      continue;
    }
    if (run.length && run[run.length - 1].camera_motion !== b.camera_motion) flushRun();
    run.push(b);
  }
  flushRun();

  // 2) Static stretches > 12s without visual change.
  for (const b of sorted) {
    const s = staticSeconds(b);
    if (s > STATIC_STRETCH_LIMIT_SEC) {
      issues.push({
        rule: "static_stretch",
        severity: "error",
        beatIndexes: [b.index],
        message: `Beat ${b.index + 1} shows ~${s.toFixed(1)}s without a new visual (limit ${STATIC_STRETCH_LIMIT_SEC}s). Split the beat or switch it to AI motion.`,
      });
    } else if (b.render_mode === "still_ken_burns" && b.camera_motion === "static" && b.duration_sec > 6) {
      issues.push({
        rule: "static_stretch",
        severity: "warning",
        beatIndexes: [b.index],
        message: `Beat ${b.index + 1} is a ${b.duration_sec}s still with a static camera. Add a Ken Burns move.`,
      });
    }
  }

  // 3) Missing narration.
  const silent = sorted.filter((b) => !b.narration.trim());
  if (silent.length) {
    const longSilence = silent.some((b) => b.duration_sec > 6);
    issues.push({
      rule: "missing_narration",
      severity: longSilence || silent.length > Math.max(2, sorted.length * 0.2) ? "error" : "warning",
      beatIndexes: silent.map((b) => b.index),
      message: `${silent.length} beat(s) have no narration (${silent.map((b) => b.index + 1).join(", ")}). YPP reviewers flag un-narrated slideshow segments.`,
    });
  }

  // 4) Unrendered beats.
  const pending = sorted.filter((b) => !hasVisual(b));
  if (pending.length) {
    issues.push({
      rule: "unrendered_beat",
      severity: "error",
      beatIndexes: pending.map((b) => b.index),
      message: `${pending.length} beat(s) have no rendered asset yet (${pending.map((b) => b.index + 1).join(", ")}).`,
    });
  }

  if (sorted.length && sorted.reduce((s, b) => s + b.duration_sec, 0) < 10) {
    issues.push({ rule: "short_video", severity: "info", beatIndexes: [], message: "Video is under 10 seconds." });
  }
  return issues;
}

export function hasBlockingIssues(issues: LintIssue[]): boolean {
  return issues.some((i) => i.severity === "error");
}
