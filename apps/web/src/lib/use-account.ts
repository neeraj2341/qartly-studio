"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "./api-client";
import type { AccountSummary } from "./billing/catalog";

/** Shared account/billing state (balance, currency, plan) for client components. */
export function useAccount() {
  const [account, setAccount] = useState<AccountSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      const a = await api<AccountSummary>("/api/account");
      setAccount(a);
      setError(null);
      window.dispatchEvent(new CustomEvent("qartly:account", { detail: a }));
      return a;
    } catch (err) {
      setError((err as Error).message);
      return null;
    }
  }, []);
  useEffect(() => {
    void refresh();
    const onChange = (e: Event) => setAccount((e as CustomEvent<AccountSummary>).detail);
    window.addEventListener("qartly:account", onChange);
    return () => window.removeEventListener("qartly:account", onChange);
  }, [refresh]);
  const update = useCallback(async (patch: Record<string, unknown>) => {
    const a = await api<AccountSummary>("/api/account", { method: "PATCH", body: patch });
    setAccount(a);
    window.dispatchEvent(new CustomEvent("qartly:account", { detail: a }));
    return a;
  }, []);
  return { account, error, refresh, update };
}

export async function startCheckout(itemId: string, currency: string, returnTo?: string) {
  const { url } = await api<{ url: string }>("/api/billing/checkout", { body: { itemId, currency, returnTo } });
  window.location.href = url;
}

export async function openPortal() {
  const { url } = await api<{ url: string }>("/api/billing/portal", { body: {} });
  window.location.href = url;
}

export const formatCredits = (n: number) => new Intl.NumberFormat().format(n);
