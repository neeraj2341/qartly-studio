"use client";

import { useState } from "react";
import { CurrencySwitcher } from "@/components/billing/CurrencySwitcher";
import { PricingCards } from "@/components/billing/PricingCards";
import { creditsToMoney, formatMoney, quickEstimate, type AccountSummary, type Currency, type PriceExample } from "@/lib/billing/catalog";
import { formatCredits, useAccount } from "@/lib/use-account";

const COUNTRY_NAME: Record<string, string> = { IN: "India", JP: "Japan", US: "United States" };

export function PricingView({ initial, examples, faq }: { initial: AccountSummary; examples: PriceExample[]; faq: { q: string; a: string }[] }) {
  const { account: live, update } = useAccount();
  const account = live ?? initial;
  const [currency, setCurrency] = useState<Currency>(initial.currency);
  const [seconds, setSeconds] = useState(60);
  const [motion, setMotion] = useState(30);
  const [photos, setPhotos] = useState(0);
  const [vertical, setVertical] = useState(true);

  const pick = (c: Currency) => {
    setCurrency(c);
    void update({ currency: c }).catch(() => {});
  };

  const est = quickEstimate({ seconds, motionShare: motion / 100, photoShare: photos / 100, vertical });
  const money = (credits: number) => formatMoney(creditsToMoney(credits, currency), currency, { exact: true });
  const balance = account.balance;

  return (
    <main className="mx-auto max-w-5xl space-y-8 p-4 pb-16 lg:p-6">
      <section className="space-y-3">
        <h1 className="text-2xl font-semibold tracking-tight">Simple, pay-for-what-you-render pricing</h1>
        <p className="max-w-2xl text-ink-300">
          Writing scripts, planning scenes and using your own photos is free. Credits only pay for the cloud computers that draw, animate and export
          your video — and you see the exact credits before anything runs.
        </p>
        <CurrencySwitcher value={currency} onChange={pick} detected={account.country ? COUNTRY_NAME[account.country] ?? account.country : null} />
      </section>

      {account.signed_in && balance !== null && (
        <div className="card flex flex-wrap items-center justify-between gap-3 p-4">
          <div>
            <div className="label">Your balance</div>
            <div className="text-2xl font-semibold tabular-nums">{account.founder && account.paywall ? "Unlimited (founder)" : `${formatCredits(balance)} credits`}</div>
          </div>
          {!(account.founder && account.paywall) && <div className="text-sm text-ink-400">≈ {Math.floor(balance / Math.max(1, est))} videos like the estimate below</div>}
        </div>
      )}

      <PricingCards
        currency={currency}
        signedIn={account.signed_in}
        available={account.available_items}
        billingConfigured={account.billing_configured}
        mode={account.billing_mode}
        returnTo="/pricing"
        onNeedSignIn={() => (window.location.href = "/account")}
      />

      <section className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
        <div className="card space-y-4 p-4">
          <h2 className="font-semibold">Estimate a video</h2>
          <div>
            <label className="label" htmlFor="est-len">Length · {seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, "0")}s`}</label>
            <input id="est-len" type="range" min={15} max={1200} step={15} value={seconds} onChange={(e) => setSeconds(Number(e.target.value))} className="w-full accent-brand-400" />
          </div>
          <div>
            <label className="label" htmlFor="est-motion">AI motion scenes · {motion}%</label>
            <input id="est-motion" type="range" min={0} max={100} step={5} value={motion} onChange={(e) => setMotion(Number(e.target.value))} className="w-full accent-brand-400" />
          </div>
          <div>
            <label className="label" htmlFor="est-photos">Scenes using your own photos · {photos}%</label>
            <input id="est-photos" type="range" min={0} max={100} step={5} value={photos} onChange={(e) => setPhotos(Number(e.target.value))} className="w-full accent-brand-400" />
          </div>
          <div className="flex gap-2">
            {[true, false].map((v) => (
              <button key={String(v)} type="button" onClick={() => setVertical(v)} className={`min-h-10 flex-1 rounded-lg border text-sm ${vertical === v ? "border-brand-400 bg-brand-500/15" : "border-ink-600"}`}>
                {v ? "9:16 Shorts / Reels" : "16:9 YouTube"}
              </button>
            ))}
          </div>
          <div className="rounded-xl bg-ink-800 p-4">
            <div className="text-3xl font-semibold tabular-nums">{formatCredits(est)} credits</div>
            <div className="text-sm text-ink-400">≈ {money(est)} at pack rates · includes voiceover, captions and the final export</div>
          </div>
        </div>

        <div className="card p-4">
          <h2 className="font-semibold">Real examples</h2>
          <ul className="mt-3 divide-y divide-ink-700">
            {examples.map((ex) => (
              <li key={ex.title} className="flex items-center justify-between gap-3 py-3">
                <div>
                  <div className="font-medium">{ex.title}</div>
                  <div className="text-xs text-ink-400">{ex.detail}</div>
                </div>
                <div className="text-right">
                  <div className="font-semibold tabular-nums">{formatCredits(ex.credits)} cr</div>
                  <div className="text-xs text-ink-400">≈ {money(ex.credits)}</div>
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink-500">Calculated with the same cost engine the Studio uses before every render.</p>
        </div>
      </section>

      <section>
        <h2 className="mb-3 font-semibold">Billing FAQ</h2>
        <div className="space-y-2">
          {faq.map((f) => (
            <details key={f.q} className="card group p-4">
              <summary className="cursor-pointer list-none font-medium marker:hidden">
                <span className="mr-2 inline-block transition-transform group-open:rotate-90">›</span>
                {f.q}
              </summary>
              <p className="mt-2 text-sm text-ink-300">{f.a}</p>
            </details>
          ))}
        </div>
      </section>
    </main>
  );
}
