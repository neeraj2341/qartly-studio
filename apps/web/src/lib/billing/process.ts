import "server-only";
import { getItem } from "./catalog";
import { getAccountStore, type Account } from "./store";
import type { BillingEvent } from "./types";

/**
 * Applies a verified, normalized billing event to the wallet + plan. Every credit grant has
 * an idempotency key derived from the provider's payment/subscription period, so a webhook
 * delivered twice (or both "active" and "renewed" for the same period) only pays out once.
 */
export async function applyBillingEvent(ev: BillingEvent): Promise<{ accountId: string | null; note: string }> {
  const store = getAccountStore();
  let account: Account | null = null;
  if (ev.accountId) account = await store.getAccount(ev.accountId);
  if (!account && ev.customerId) account = await store.findByCustomer(ev.provider, ev.customerId);
  if (!account && ev.email) account = await store.findByEmail(ev.email);
  if (!account) return { accountId: null, note: `no matching account for ${ev.rawType}` };
  if (ev.type === "ignored") return { accountId: account.id, note: `ignored ${ev.rawType}` };

  // Remember the provider customer so the portal works and later events match.
  if (ev.customerId && account.billing_customer_id !== ev.customerId) {
    account = await store.updateAccount(account.id, { billing_provider: ev.provider, billing_customer_id: ev.customerId });
  }
  const item = ev.itemId ? getItem(ev.itemId) : undefined;

  switch (ev.type) {
    case "payment_succeeded": {
      if (ev.forSubscription || !item || item.kind !== "pack") return { accountId: account.id, note: "payment recorded (no pack credits)" };
      const added = await store.grant(account.id, item.credits, "purchase", `pay:${ev.provider}:${ev.paymentId ?? ev.eventId}`, {
        note: `${item.name}${ev.currency ? ` (${ev.currency})` : ""}`,
      });
      return { accountId: account.id, note: added ? `+${item.credits} credits` : "already granted" };
    }
    case "subscription_active":
    case "subscription_renewed": {
      await store.updateAccount(account.id, {
        plan_id: item?.id ?? account.plan_id,
        plan_status: "active",
        plan_renews_at: ev.renewsAt ?? null,
        subscription_id: ev.subscriptionId ?? account.subscription_id,
      });
      if (!item || item.kind !== "subscription") return { accountId: account.id, note: "plan active (unknown item, no credits)" };
      const period = ev.renewsAt ?? ev.paymentId ?? ev.eventId;
      const added = await store.grant(account.id, item.credits, "subscription_grant", `sub:${ev.provider}:${ev.subscriptionId ?? "?"}:${period}`, {
        note: `${item.name} credits`,
      });
      return { accountId: account.id, note: added ? `+${item.credits} plan credits` : "period already granted" };
    }
    case "subscription_on_hold":
    case "subscription_failed":
      await store.updateAccount(account.id, { plan_status: ev.type === "subscription_on_hold" ? "on_hold" : "failed" });
      return { accountId: account.id, note: "plan paused — payment needed" };
    case "subscription_cancelled":
    case "subscription_expired":
      await store.updateAccount(account.id, { plan_status: ev.type === "subscription_cancelled" ? "cancelled" : "expired", plan_renews_at: null });
      return { accountId: account.id, note: "plan ended (remaining credits stay)" };
    case "refund_succeeded": {
      if (item?.kind === "pack" && ev.paymentId) {
        await store.grant(account.id, -item.credits, "adjust", `refundpay:${ev.provider}:${ev.paymentId}`, { note: `Refund: ${item.name}` });
        return { accountId: account.id, note: `-${item.credits} credits (refund)` };
      }
      return { accountId: account.id, note: "refund recorded" };
    }
    default:
      return { accountId: account.id, note: `no action for ${ev.rawType}` };
  }
}
