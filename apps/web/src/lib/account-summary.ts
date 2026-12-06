import "server-only";
import type { AccountSummary } from "./billing/catalog";
import { CATALOG, CURRENCIES, getItem } from "./billing/catalog";
import { resolveCurrency } from "./billing/geo";
import { billingMode, getBillingAdapter } from "./billing";
import { isSupabaseConfigured } from "./db";
import { creditBalance, getViewer, paywallEnabled } from "./entitlements";

export async function accountSummary(): Promise<AccountSummary> {
  const v = await getViewer();
  const a = v.account;
  const choice = await resolveCurrency(a?.preferred_currency);
  let adapterOk = false;
  let available: string[] = [];
  try {
    const adapter = getBillingAdapter();
    adapterOk = adapter.isConfigured();
    available = adapterOk ? CATALOG.filter((i) => adapter.supports(i.id, choice.currency)).map((i) => i.id) : [];
  } catch {
    adapterOk = false;
  }
  return {
    signed_in: Boolean(a),
    email: a?.email ?? null,
    display_name: a?.display_name ?? null,
    founder: v.founder,
    paywall: paywallEnabled(),
    balance: a ? await creditBalance(a.id) : null,
    plan: {
      id: a?.plan_id ?? "free",
      name: getItem(a?.plan_id ?? "")?.name ?? "Pay as you go",
      status: a?.plan_status ?? "none",
      renews_at: a?.plan_renews_at ?? null,
    },
    has_billing_customer: Boolean(a?.billing_customer_id),
    billing_configured: adapterOk,
    billing_mode: billingMode(),
    available_items: available,
    currency: choice.currency,
    currency_source: choice.source,
    country: choice.country,
    preferences: {
      language: a?.preferred_language ?? "en",
      currency: a?.preferred_currency && (CURRENCIES as readonly string[]).includes(a.preferred_currency) ? a.preferred_currency : null,
      default_format: a?.default_format ?? null,
      default_aspect: a?.default_aspect ?? null,
    },
    dev_sign_in: !isSupabaseConfigured() && process.env.NODE_ENV !== "production",
  };
}
