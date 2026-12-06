"use client";

import { CURRENCIES, CURRENCY_INFO, type Currency } from "@/lib/billing/catalog";

export function CurrencySwitcher({ value, onChange, detected }: { value: Currency; onChange: (c: Currency) => void; detected?: string | null }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="radiogroup" aria-label="Currency" className="inline-flex rounded-lg border border-ink-600 p-0.5">
        {CURRENCIES.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={value === c}
            onClick={() => onChange(c)}
            className={`min-h-9 rounded-md px-3 text-sm font-medium transition-colors ${value === c ? "bg-brand-500 text-white" : "text-ink-300 hover:bg-ink-800"}`}
          >
            {CURRENCY_INFO[c].label}
          </button>
        ))}
      </div>
      {detected && <span className="text-xs text-ink-400">Detected: {detected}</span>}
    </div>
  );
}
