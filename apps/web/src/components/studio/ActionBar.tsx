"use client";

import { useEffect, useRef, useState } from "react";

export interface Cta {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  busy?: boolean;
}

export interface MenuItem {
  label: string;
  hint?: string;
  onClick: () => void;
  disabled?: boolean;
}

interface Props {
  title: string;
  detail?: string;
  progress?: number | null;
  cta: Cta;
  menu: MenuItem[];
}

/** Sticky bottom bar: live status/cost on the left, ONE primary action, secondary actions in ⋯. */
export function ActionBar({ title, detail, progress, cta, menu }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t border-ink-700 bg-ink-900/95 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_30px_rgba(0,0,0,0.35)] backdrop-blur">
      {progress != null && (
        <div className="h-0.5 bg-ink-800">
          <div className="h-full bg-brand-400 transition-all duration-700" style={{ width: `${Math.max(4, progress * 100)}%` }} />
        </div>
      )}
      <div className="mx-auto flex max-w-6xl items-center gap-2 px-3 py-2.5 sm:gap-3 sm:px-4">
        <div className="min-w-0 flex-1" aria-live="polite">
          <div className="truncate text-sm font-semibold">{title}</div>
          {detail && <div className="truncate text-xs text-ink-400 tabular-nums">{detail}</div>}
        </div>

        <div className="relative" ref={ref}>
          <button
            type="button"
            className="grid h-11 w-11 place-items-center rounded-xl border border-ink-600 bg-ink-800 text-lg text-ink-300 hover:bg-ink-700"
            aria-label="More actions"
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            ⋯
          </button>
          {open && (
            <div role="menu" className="absolute bottom-full right-0 mb-2 w-64 overflow-hidden rounded-xl border border-ink-600 bg-ink-850 py-1 shadow-2xl">
              {menu.map((m) => (
                <button
                  key={m.label}
                  type="button"
                  role="menuitem"
                  disabled={m.disabled}
                  onClick={() => {
                    setOpen(false);
                    m.onClick();
                  }}
                  className="block w-full px-4 py-2.5 text-left text-sm hover:bg-ink-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {m.label}
                  {m.hint && <span className="block text-[11px] text-ink-400">{m.hint}</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn-primary min-h-11 shrink-0 rounded-xl px-5 text-[15px] shadow-lg shadow-brand-500/20 max-sm:px-4"
          disabled={cta.disabled || cta.busy}
          onClick={cta.onClick}
        >
          {cta.busy && <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" aria-hidden />}
          {cta.label}
        </button>
      </div>
    </div>
  );
}
