"use client";

import { useState } from "react";
import { api } from "@/lib/api-client";

/** Email → 6-digit code sign-in (Supabase Auth email OTP). */
export function SignInForm({ onSignedIn, devHint }: { onSignedIn: () => void; devHint?: boolean }) {
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dev, setDev] = useState(Boolean(devHint));

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ dev: boolean }>("/api/auth/signin", { body: { email } });
      setDev(r.dev);
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/api/auth/verify", { body: { email, code } });
      onSignedIn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return !sent ? (
    <form onSubmit={send} className="space-y-3">
      <div>
        <label className="label" htmlFor="si-email">Email</label>
        <input id="si-email" type="email" inputMode="email" autoComplete="email" required className="input min-h-11" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
      </div>
      {error && <p className="text-sm text-rose-400">{error}</p>}
      <button className="btn-primary min-h-11 w-full" disabled={busy || !email}>
        {busy ? "Sending…" : "Email me a sign-in code"}
      </button>
      <p className="text-xs text-ink-400">No password needed. New here? This creates your account.</p>
    </form>
  ) : (
    <form onSubmit={verify} className="space-y-3">
      <p className="text-sm text-ink-300">
        We sent a code to <span className="font-medium text-ink-100">{email}</span>. You can also tap the link in the email.
      </p>
      {dev && <p className="rounded-lg bg-amber-500/10 p-2 text-xs text-amber-200">Local dev mode: use code 000000.</p>}
      <div>
        <label className="label" htmlFor="si-code">Sign-in code</label>
        <input id="si-code" inputMode="numeric" autoComplete="one-time-code" maxLength={8} required className="input min-h-11 tracking-[0.3em]" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" />
      </div>
      {error && <p className="text-sm text-rose-400">{error}</p>}
      <button className="btn-primary min-h-11 w-full" disabled={busy || code.length < 6}>
        {busy ? "Checking…" : "Sign in"}
      </button>
      <button type="button" className="btn-ghost w-full text-sm" onClick={() => { setSent(false); setCode(""); }}>
        Use a different email
      </button>
    </form>
  );
}
