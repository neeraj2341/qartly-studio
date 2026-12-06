import "server-only";
import { HttpError } from "../http";
import { DodoAdapter } from "./dodo";
import { BILLING_SETUP_MESSAGE, type BillingAdapter, type BillingMode } from "./types";

/** Picks the payment aggregator. Add new adapters here; nothing else needs to change. */
const ADAPTERS: Record<string, () => BillingAdapter> = {
  dodo: () => new DodoAdapter(),
};

let cached: BillingAdapter | null = null;

export function getBillingAdapter(): BillingAdapter {
  if (cached) return cached;
  const id = (process.env.BILLING_PROVIDER || "dodo").toLowerCase();
  const make = ADAPTERS[id];
  if (!make) {
    console.error(`[billing] Unknown BILLING_PROVIDER "${id}" (supported: ${Object.keys(ADAPTERS).join(", ")})`);
    throw new HttpError(503, BILLING_SETUP_MESSAGE, { code: "billing_not_configured", reason: `Unknown BILLING_PROVIDER "${id}"` });
  }
  cached = make();
  return cached;
}

/** "test" unless the provider is explicitly in live mode (also "test" if the provider is misconfigured). */
export function billingMode(): BillingMode {
  try {
    return getBillingAdapter().mode;
  } catch {
    return "test";
  }
}

export type { BillingAdapter, BillingEvent } from "./types";
