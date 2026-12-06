"use client";

import { useEffect } from "react";
import { formatCredits, useAccount } from "@/lib/use-account";
import { CurrencySwitcher } from "./CurrencySwitcher";
import { PricingCards } from "./PricingCards";
import { SignInForm } from "./SignInForm";
import { TestModeBadge } from "./TestModeBadge";

export interface UpgradeReason {
  code: "credits_required" | "sign_in_required";
  needed?: number;
  balance?: number;
  message?: string;
}

/** Shown when a paid action is blocked: sign in, or top up credits, without leaving the Studio. */
export function UpgradeModal({ reason, onClose, returnTo }: { reason: UpgradeReason; onClose: () => void; returnTo?: string }) {
  const { account, refresh, update } = useAccount();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const signedIn = Boolean(account?.signed_in);
  const short = reason.needed !== undefined && reason.balance !== undefined ? Math.max(0, reason.needed - reason.balance) : null;

  return (
    <div className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-0 sm:place-items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="upgrade-title" onClick={onClose}>
      <div className="card max-h-[92dvh] w-full max-w-3xl overflow-y-auto rounded-b-none p-5 sm:rounded-b-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="upgrade-title" className="flex items-center gap-2 text-lg font-semibold">
              {!signedIn ? "Sign in to keep creating" : "Add credits to continue"}
              {account && <TestModeBadge mode={account.billing_mode} />}
            </h2>
            <p className="mt-1 text-sm text-ink-300">
              {!signedIn
                ? "Your scenes are saved. Sign in to generate and export — new accounts get free starter credits."
                : short !== null
                  ? `This needs ${formatCredits(reason.needed!)} credits and you have ${formatCredits(reason.balance!)} — ${formatCredits(short)} more to go.`
                  : reason.message ?? "Top up to generate this."}
            </p>
          </div>
          <button type="button" className="btn-ghost -mr-2 -mt-1 min-h-10 min-w-10" aria-label="Close" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="mt-4">
          {!account ? (
            <p className="text-sm text-ink-400">Loading…</p>
          ) : !signedIn ? (
            <div className="mx-auto max-w-sm">
              <SignInForm devHint={account.dev_sign_in} onSignedIn={() => void refresh().then((a) => a && a.balance !== null && reason.needed !== undefined && a.balance >= reason.needed && onClose())} />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  Balance: <span className="font-semibold tabular-nums">{formatCredits(account.balance ?? 0)} credits</span>
                </span>
                <CurrencySwitcher value={account.currency} onChange={(c) => void update({ currency: c })} />
              </div>
              <PricingCards
                compact
                currency={account.currency}
                signedIn
                available={account.available_items}
                billingConfigured={account.billing_configured}
                mode={account.billing_mode}
                returnTo={returnTo}
              />
              <p className="text-xs text-ink-400">
                Credits never pay for failed scenes — they&apos;re returned automatically. <a className="underline" href="/pricing" target="_blank" rel="noreferrer">Pricing &amp; FAQ</a>
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
