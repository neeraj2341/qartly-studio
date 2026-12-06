"use client";

import { useState } from "react";
import { CATALOG, formatMoney, type Currency } from "@/lib/billing/catalog";
import { formatCredits, startCheckout } from "@/lib/use-account";
import { TestModeBadge } from "./TestModeBadge";

interface Props {
  currency: Currency;
  signedIn: boolean;
  available: string[];
  billingConfigured: boolean;
  returnTo?: string;
  onNeedSignIn?: () => void;
  compact?: boolean;
  mode?: "test" | "live";
}

/** Packs + plan at fixed, clean price points per currency. */
export function PricingCards({ currency, signedIn, available, billingConfigured, returnTo, onNeedSignIn, compact, mode }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const buy = async (id: string) => {
    if (!signedIn) return onNeedSignIn?.();
    setBusy(id);
    setError(null);
    try {
      await startCheckout(id, currency, returnTo);
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  };

  return (
    <div>
      {mode !== "live" && (
        <p className="mb-2 flex items-center gap-2 text-xs text-ink-400">
          <TestModeBadge mode={mode} /> Checkout runs in Dodo test mode — use a test card; nothing is really charged.
        </p>
      )}
      <div className={`grid gap-3 ${compact ? "sm:grid-cols-3" : "md:grid-cols-3"}`}>
        {CATALOG.map((item) => {
          const price = item.prices[currency];
          const perHundred = (price / item.credits) * 100;
          const sellable = billingConfigured && available.includes(item.id);
          return (
            <div key={item.id} className={`card flex flex-col p-4 ${item.highlight ? "border-brand-400 ring-1 ring-brand-400/40" : ""}`}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">{item.name}</h3>
                {item.highlight && <span className="chip bg-brand-500/20 text-brand-200">Popular</span>}
              </div>
              <div className="mt-2 text-2xl font-semibold tabular-nums">
                {formatMoney(price, currency)}
                {item.kind === "subscription" && <span className="text-sm font-normal text-ink-400"> / month</span>}
              </div>
              <div className="text-sm text-ink-300">
                {formatCredits(item.credits)} credits{item.kind === "subscription" ? " every month" : ""}
              </div>
              {!compact && <p className="mt-1 text-xs text-ink-400">{item.blurb}</p>}
              <p className="mt-1 text-[11px] text-ink-500">≈ {formatMoney(perHundred, currency, { exact: true })} per 100 credits</p>
              <button
                type="button"
                className={`mt-3 min-h-11 ${item.highlight ? "btn-primary" : "btn"}`}
                disabled={busy !== null || (signedIn && !sellable)}
                onClick={() => buy(item.id)}
              >
                {busy === item.id ? "Opening checkout…" : !signedIn ? "Sign in to buy" : sellable ? (item.kind === "subscription" ? "Subscribe" : "Buy credits") : "Coming soon"}
              </button>
            </div>
          );
        })}
      </div>
      {error && <p className="mt-2 text-sm text-rose-400">{error}</p>}
      {signedIn && !billingConfigured && <p className="mt-2 text-xs text-ink-400">Billing checkout is in test setup mode — purchases open once products are configured.</p>}
    </div>
  );
}
