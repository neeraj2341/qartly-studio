import "server-only";
import { getItem } from "./catalog";
import { getAccountStore, type Account } from "./store";
import type { BillingEvent } from "./types";

/** Idempotency key of the wallet grant for a one-time pack payment (refunds look it up). */
export const purchaseKey = (provider: string, paymentId: string) => `pay:${provider}:${paymentId}`;

/**
 * Applies a verified, normalized billing event to the wallet + plan. Every credit grant has
 * an idempotency key derived from the provider's payment/subscription period, so a webhook
 * delivered twice (or both "active" and "renewed" for the same period) only pays out once.
 * Every field on the event is optional — missing data downgrades to "recorded, no action".
 */
export async function applyBillingEvent(ev: BillingEvent): Promise<{ accountId: string | null; note: string }> {
  const store = getAccountStore();

  // Refund payloads may carry no customer/metadata: resolve them through the purchase they reverse.
  if (ev.type === "refund_succeeded" || ev.type === "refund_failed") return applyRefund(ev);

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
  const plan = item?.kind === "subscription" ? item : undefined;

  switch (ev.type) {
    case "payment_succeeded": {
      if (ev.forSubscription || !item || item.kind !== "pack") return { accountId: account.id, note: "payment recorded (no pack credits)" };
      if (!ev.paymentId) return { accountId: account.id, note: "pack payment without payment_id — not granted, review manually" };
      const added = await store.grant(account.id, item.credits, "purchase", purchaseKey(ev.provider, ev.paymentId), {
        note: `${item.name}${ev.currency ? ` (${ev.currency})` : ""}`,
      });
      return { accountId: account.id, note: added ? `+${item.credits} credits` : "already granted" };
    }
    case "subscription_active":
    case "subscription_renewed": {
      await store.updateAccount(account.id, {
        plan_id: plan?.id ?? account.plan_id,
        plan_status: "active",
        plan_renews_at: ev.renewsAt ?? account.plan_renews_at,
        subscription_id: ev.subscriptionId ?? account.subscription_id,
      });
      if (!plan) return { accountId: account.id, note: "plan active (unknown item, no credits)" };
      if (!ev.subscriptionId) return { accountId: account.id, note: "plan active (no subscription_id, credits not granted — review)" };
      // One grant per billing period, keyed by the period end. subscription.active carries no
      // payment_id, so without a date it uses a fixed "initial" key (activation happens once).
      const period = ev.renewsAt ?? (ev.type === "subscription_active" ? "initial" : ev.paymentId ?? ev.eventId);
      const added = await store.grant(account.id, plan.credits, "subscription_grant", `sub:${ev.provider}:${ev.subscriptionId}:${period}`, {
        note: `${plan.name} credits`,
      });
      return { accountId: account.id, note: added ? `+${plan.credits} plan credits` : "period already granted" };
    }
    case "subscription_updated": {
      // Status sync only — never grants credits (renewals/activations do that).
      const map: Record<string, Account["plan_status"]> = {
        active: "active",
        on_hold: "on_hold",
        past_due: "on_hold",
        failed: "failed",
        cancelled: "cancelled",
        expired: "expired",
      };
      const status = ev.status ? map[ev.status] : undefined;
      await store.updateAccount(account.id, {
        ...(status ? { plan_status: status } : {}),
        ...(plan ? { plan_id: plan.id } : {}),
        ...(ev.renewsAt ? { plan_renews_at: ev.renewsAt } : {}),
        ...(ev.subscriptionId ? { subscription_id: ev.subscriptionId } : {}),
      });
      return { accountId: account.id, note: status ? `plan status → ${status}` : `plan updated (status ${ev.status ?? "n/a"})` };
    }
    case "subscription_on_hold":
    case "subscription_past_due":
    case "subscription_failed":
      // Credits already granted stay usable; no new period credits until a renewal succeeds.
      await store.updateAccount(account.id, { plan_status: ev.type === "subscription_failed" ? "failed" : "on_hold" });
      return {
        accountId: account.id,
        note: `plan ${ev.type === "subscription_failed" ? "failed" : "paused"} — payment needed${ev.graceEndsAt ? ` (grace until ${ev.graceEndsAt})` : ""}`,
      };
    case "subscription_cancelled":
    case "subscription_expired":
      await store.updateAccount(account.id, { plan_status: ev.type === "subscription_cancelled" ? "cancelled" : "expired", plan_renews_at: null });
      return { accountId: account.id, note: "plan ended (remaining credits stay)" };
    default:
      return { accountId: account.id, note: `no action for ${ev.rawType}` };
  }
}

async function applyRefund(ev: BillingEvent): Promise<{ accountId: string | null; note: string }> {
  const store = getAccountStore();
  const purchase = ev.paymentId ? await store.findTxnByKey(purchaseKey(ev.provider, ev.paymentId)) : null;
  const accountId = purchase?.account_id ?? ev.accountId ?? null;

  if (ev.type === "refund_failed") return { accountId, note: "refund failed — no credit change" };
  if (ev.status && ev.status !== "succeeded") return { accountId, note: `refund status ${ev.status} — no credit change` };
  if (!purchase || purchase.delta <= 0) {
    // Subscription payments, unknown payments, or no payment_id: nothing we granted to reverse.
    return { accountId, note: "refund recorded (no pack purchase to reverse)" };
  }
  if (ev.isPartial) return { accountId, note: "partial refund — credits not changed, review manually" };
  const removed = await store.grant(purchase.account_id, -purchase.delta, "adjust", `refund:${ev.provider}:${ev.refundId ?? ev.paymentId}`, {
    note: `Refund: ${purchase.note ?? "credit pack"}`,
  });
  return { accountId: purchase.account_id, note: removed ? `-${purchase.delta} credits (refund)` : "refund already applied" };
}
