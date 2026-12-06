"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CurrencySwitcher } from "@/components/billing/CurrencySwitcher";
import { PricingCards } from "@/components/billing/PricingCards";
import { SignInForm } from "@/components/billing/SignInForm";
import { TestModeBadge } from "@/components/billing/TestModeBadge";
import { api, formatDuration } from "@/lib/api-client";
import type { ActivityItem } from "@/lib/billing/catalog";
import { FORMAT_INFO } from "@/lib/catalog";
import { LANGUAGES } from "@/lib/i18n";
import { FORMATS } from "@/lib/types";
import { formatCredits, openPortal, useAccount } from "@/lib/use-account";

interface MediaRow {
  project_id: string;
  title: string;
  updated_at: string;
  status: string;
  duration_sec: number | null;
  video_url: string | null;
  srt_url: string | null;
  asset_count: number;
}

const PLAN_STATUS: Record<string, { label: string; tone: string }> = {
  none: { label: "Pay as you go", tone: "bg-ink-700 text-ink-300" },
  active: { label: "Active", tone: "bg-emerald-500/15 text-emerald-300" },
  on_hold: { label: "Payment needed", tone: "bg-amber-500/15 text-amber-300" },
  failed: { label: "Payment failed", tone: "bg-rose-500/15 text-rose-300" },
  cancelled: { label: "Cancelled", tone: "bg-ink-700 text-ink-300" },
  expired: { label: "Ended", tone: "bg-ink-700 text-ink-300" },
};

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

const withDownload = (url: string, name: string) => `${url}${url.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}`;

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="card p-4 sm:p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function AccountView() {
  const params = useSearchParams();
  const { account, refresh, update } = useAccount();
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [media, setMedia] = useState<MediaRow[] | null>(null);
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const checkout = params.get("checkout");
  const signin = params.get("signin");

  const loadLists = useCallback(async () => {
    const [a, m] = await Promise.allSettled([api<{ items: ActivityItem[] }>("/api/account/activity"), api<{ rows: MediaRow[] }>("/api/account/media")]);
    setActivity(a.status === "fulfilled" ? a.value.items : []);
    setMedia(m.status === "fulfilled" ? m.value.rows : []);
  }, []);

  useEffect(() => {
    if (account?.signed_in) void loadLists();
    if (account) setName(account.display_name ?? "");
  }, [account?.signed_in, account?.display_name, loadLists]); // eslint-disable-line react-hooks/exhaustive-deps

  // After checkout the webhook may land a few seconds later: poll the balance briefly.
  useEffect(() => {
    if (checkout !== "done") return;
    let n = 0;
    const t = setInterval(() => {
      n++;
      void refresh();
      if (n >= 6) clearInterval(t);
    }, 3000);
    return () => clearInterval(t);
  }, [checkout, refresh]);

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setErr(null);
    setMsg(null);
    try {
      await fn();
      if (done) setMsg(done);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  if (!account) return <main className="mx-auto max-w-4xl p-6 text-ink-400">Loading…</main>;

  if (!account.signed_in) {
    return (
      <main className="mx-auto grid max-w-4xl gap-6 p-4 pb-16 md:grid-cols-[1fr_1.2fr] lg:p-6">
        <Section title="Sign in">
          {signin === "expired" && (
            <p className="mb-3 text-sm text-amber-300">That sign-in link has expired or was already used. Enter your email to get a new code.</p>
          )}
          {signin === "error" && <p className="mb-3 text-sm text-amber-300">Sign-in didn&apos;t complete. Request a new code below.</p>}
          {signin === "missing" && <p className="mb-3 text-sm text-amber-300">That link was incomplete. Request a new code, or type the 6-digit code from the email.</p>}
          <SignInForm devHint={account.dev_sign_in} onSignedIn={() => void refresh()} />
        </Section>
        <div className="space-y-3 text-sm text-ink-300">
          <h1 className="text-xl font-semibold text-ink-100">Your Qartly account</h1>
          <p>Keep your projects, credits, exports and preferences in one place — on your PC, phone or tablet.</p>
          <ul className="list-inside list-disc space-y-1 text-ink-400">
            <li>Free starter credits on sign-up</li>
            <li>Prices in ₹, ¥ or $</li>
            <li>Failed scenes never cost credits</li>
          </ul>
          <Link href="/pricing" className="btn inline-flex min-h-11 items-center">See pricing</Link>
        </div>
      </main>
    );
  }

  const status = PLAN_STATUS[account.plan.status] ?? PLAN_STATUS.none;
  const unlimited = account.founder && account.paywall;

  return (
    <main className="mx-auto max-w-5xl space-y-4 p-4 pb-16 lg:p-6">
      {checkout === "done" && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">Thanks! Your payment went through — credits appear here within a few seconds.</div>}
      {checkout === "cancelled" && <div className="rounded-xl border border-ink-600 bg-ink-800 p-3 text-sm text-ink-300">Checkout cancelled — nothing was charged.</div>}
      {msg && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-sm text-emerald-200">{msg}</div>}
      {err && <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-200">{err}</div>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Section
          title="Profile"
          action={
            <button
              className="btn-ghost min-h-10 text-sm"
              onClick={() => act("signout", async () => { await api("/api/auth/signout", { body: {} }); await refresh(); })}
              disabled={busy === "signout"}
            >
              Sign out
            </button>
          }
        >
          <div className="space-y-3">
            <div>
              <div className="label">Email</div>
              <div className="break-all">{account.email}</div>
              {account.founder && <span className="chip mt-1 bg-brand-500/20 text-brand-200">Founder · unlimited testing</span>}
            </div>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void act("name", () => update({ display_name: name }), "Name saved.");
              }}
            >
              <div className="flex-1">
                <label className="label" htmlFor="acc-name">Display name</label>
                <input id="acc-name" className="input min-h-11" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name or brand" maxLength={80} />
              </div>
              <button className="btn min-h-11 self-end" disabled={busy === "name" || name === (account.display_name ?? "")}>Save</button>
            </form>
          </div>
        </Section>

        <Section title="Plan & credits" action={<TestModeBadge mode={account.billing_mode} />}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="label">Balance</div>
              <div className="text-3xl font-semibold tabular-nums">{unlimited ? "Unlimited" : `${formatCredits(account.balance ?? 0)} credits`}</div>
            </div>
            <div className="text-right">
              <div className="font-medium">{account.plan.name}</div>
              <span className={`chip ${status.tone}`}>{status.label}</span>
              {account.plan.renews_at && <div className="mt-1 text-xs text-ink-400">Renews {new Date(account.plan.renews_at).toLocaleDateString()}</div>}
            </div>
          </div>
          {!account.paywall && <p className="mt-2 text-xs text-ink-400">Credits aren&apos;t being charged on this server (paywall off).</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <a href="#top-up" className="btn-primary inline-flex min-h-11 items-center">Top up credits</a>
            <button
              className="btn min-h-11"
              disabled={!account.has_billing_customer || busy === "portal"}
              title={account.has_billing_customer ? "Cancel, change card, invoices" : "Available after your first purchase"}
              onClick={() => act("portal", openPortal)}
            >
              {busy === "portal" ? "Opening…" : "Manage billing"}
            </button>
          </div>
        </Section>
      </div>

      <Section title="Preferences">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="sm:col-span-2">
            <span className="label">Currency</span>
            <CurrencySwitcher value={account.currency} onChange={(c) => void act("cur", () => update({ currency: c }))} />
          </div>
          <div>
            <label className="label" htmlFor="pref-lang">Default video language</label>
            <select id="pref-lang" className="input min-h-11" value={account.preferences.language} onChange={(e) => void act("lang", () => update({ language: e.target.value }), "Saved.")}>
              {LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>{l.native} · {l.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="pref-format">Default format</label>
            <select id="pref-format" className="input min-h-11" value={account.preferences.default_format ?? ""} onChange={(e) => void act("fmt", () => update({ default_format: e.target.value || null }), "Saved.")}>
              <option value="">Ask each time</option>
              {FORMATS.map((f) => (
                <option key={f} value={f}>{FORMAT_INFO[f].label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="pref-aspect">Default shape</label>
            <select id="pref-aspect" className="input min-h-11" value={account.preferences.default_aspect ?? ""} onChange={(e) => void act("asp", () => update({ default_aspect: e.target.value || null }), "Saved.")}>
              <option value="">Format default</option>
              <option value="16:9">16:9 · YouTube</option>
              <option value="9:16">9:16 · Shorts / Reels</option>
            </select>
          </div>
        </div>
      </Section>

      <div id="top-up" className="scroll-mt-20">
        <Section title="Top up">
          <PricingCards
            currency={account.currency}
            signedIn
            available={account.available_items}
            billingConfigured={account.billing_configured}
            mode={account.billing_mode}
            returnTo="/account"
          />
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title="Exports & media" action={<Link href="/" className="text-sm text-brand-300 hover:underline">All projects →</Link>}>
          {!media ? (
            <p className="text-sm text-ink-400">Loading…</p>
          ) : !media.length ? (
            <p className="text-sm text-ink-400">No projects yet.</p>
          ) : (
            <ul className="divide-y divide-ink-700">
              {media.map((m) => (
                <li key={m.project_id} className="flex flex-wrap items-center gap-2 py-3">
                  <div className="min-w-0 flex-1">
                    <Link href={`/studio/${m.project_id}`} className="line-clamp-1 font-medium hover:underline">{m.title}</Link>
                    <div className="text-xs text-ink-400">
                      {m.video_url ? `Exported${m.duration_sec ? ` · ${formatDuration(m.duration_sec)}` : ""}` : "Not exported"} · {m.asset_count} photo{m.asset_count === 1 ? "" : "s"} · {when(m.updated_at)}
                    </div>
                  </div>
                  {m.video_url && (
                    <>
                      <a className="btn min-h-10 text-sm" href={withDownload(m.video_url, `${m.title}.mp4`)}>MP4</a>
                      {m.srt_url && <a className="btn min-h-10 text-sm" href={withDownload(m.srt_url, `${m.title}.srt`)}>SRT</a>}
                      <button
                        className="btn-ghost min-h-10 text-sm text-rose-300"
                        disabled={busy === `exp-${m.project_id}`}
                        onClick={() => {
                          if (!window.confirm(`Delete the exported video for "${m.title}"? Scenes are kept and you can export again.`)) return;
                          void act(`exp-${m.project_id}`, async () => { await api(`/api/account/media?projectId=${m.project_id}`, { method: "DELETE" }); await loadLists(); }, "Export deleted.");
                        }}
                      >
                        Delete export
                      </button>
                    </>
                  )}
                  <button
                    className="btn-ghost min-h-10 text-sm text-rose-300"
                    disabled={busy === `del-${m.project_id}`}
                    onClick={() => {
                      if (!window.confirm(`Delete "${m.title}" with all its scenes, photos and exports? This can't be undone.`)) return;
                      void act(`del-${m.project_id}`, async () => { await api(`/api/projects/${m.project_id}`, { method: "DELETE" }); await loadLists(); }, "Project deleted.");
                    }}
                  >
                    Delete project
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Usage history">
          {!activity ? (
            <p className="text-sm text-ink-400">Loading…</p>
          ) : !activity.length ? (
            <p className="text-sm text-ink-400">Nothing yet — your renders, exports and purchases show up here.</p>
          ) : (
            <ul className="max-h-[480px] divide-y divide-ink-700 overflow-y-auto">
              {activity.map((a) => (
                <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{a.title}{a.status && a.status !== "succeeded" ? <span className="ml-2 text-xs text-ink-400">({a.status})</span> : null}</div>
                    <div className="line-clamp-1 text-xs text-ink-400">{a.detail || "—"} · {when(a.at)}</div>
                  </div>
                  {a.credits !== null && (
                    <span className={`shrink-0 font-medium tabular-nums ${a.credits >= 0 ? "text-emerald-300" : "text-ink-200"}`}>
                      {a.credits >= 0 ? "+" : "−"}{formatCredits(Math.abs(a.credits))}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </main>
  );
}
