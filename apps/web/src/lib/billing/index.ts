import "server-only";
import { DodoAdapter } from "./dodo";
import type { BillingAdapter } from "./types";

/** Picks the payment aggregator. Add new adapters here; nothing else needs to change. */
const ADAPTERS: Record<string, () => BillingAdapter> = {
  dodo: () => new DodoAdapter(),
};

let cached: BillingAdapter | null = null;

export function getBillingAdapter(): BillingAdapter {
  if (cached) return cached;
  const id = (process.env.BILLING_PROVIDER || "dodo").toLowerCase();
  const make = ADAPTERS[id];
  if (!make) throw new Error(`Unknown BILLING_PROVIDER "${id}" (supported: ${Object.keys(ADAPTERS).join(", ")})`);
  cached = make();
  return cached;
}

export type { BillingAdapter, BillingEvent } from "./types";
