import { getBillingAdapter } from "@/lib/billing";
import { applyBillingEvent } from "@/lib/billing/process";
import { getAccountStore } from "@/lib/billing/store";
import { WebhookSignatureError } from "@/lib/billing/types";
import { HttpError, json, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Payment-provider webhook (Dodo Payments: Standard Webhooks signature).
 * Idempotent: each provider event id is recorded in billing_events before it is applied.
 */
export const POST = route(async (req: Request) => {
  const raw = await req.text();
  const adapter = getBillingAdapter();
  let ev;
  try {
    ev = await adapter.parseWebhook(raw, req.headers);
  } catch (err) {
    if (err instanceof WebhookSignatureError) throw new HttpError(401, err.message);
    throw new HttpError(400, `Unreadable webhook: ${(err as Error).message}`);
  }
  const store = getAccountStore();
  const fresh = await store.beginEvent(ev.provider, ev.eventId, ev.rawType, ev.payload);
  if (!fresh) return json({ ok: true, duplicate: true });
  try {
    const result = await applyBillingEvent(ev);
    await store.finishEvent(ev.provider, ev.eventId, { accountId: result.accountId });
    return json({ ok: true, ...result });
  } catch (err) {
    // Leave it unprocessed so the provider's retry can complete it.
    await store.finishEvent(ev.provider, ev.eventId, { error: (err as Error).message.slice(0, 500) });
    throw err;
  }
});
