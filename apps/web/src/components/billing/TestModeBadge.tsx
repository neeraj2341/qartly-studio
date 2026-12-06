"use client";

/** Subtle marker shown while payments run against Dodo's test environment (no real charges). */
export function TestModeBadge({ mode, className = "" }: { mode?: "test" | "live" | null; className?: string }) {
  if (mode === "live") return null;
  return (
    <span
      className={`chip border border-amber-400/40 bg-amber-500/10 text-[10px] font-semibold uppercase tracking-wide text-amber-200 ${className}`}
      title="Payments use the Dodo test environment — cards aren't really charged."
    >
      Test Mode
    </span>
  );
}
