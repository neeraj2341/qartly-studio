import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../http";
import { CURRENCIES, type Currency } from "./catalog";
import {
  BILLING_SETUP_MESSAGE,
  WebhookSignatureError,
  type BillingAdapter,
  type BillingEvent,
  type BillingEventType,
  type BillingMode,
  type CheckoutInput,
} from "./types";

/**
 * Dodo Payments adapter.
 *  - Checkout:  POST {base}/checkouts  { product_cart, customer, return_url, cancel_url, metadata } → { session_id, checkout_url }
 *  - Portal:    POST {base}/customers/{customer_id}/customer-portal/session?return_url=… → { link }
 *  - Webhooks:  Standard Webhooks (webhook-id / webhook-timestamp / webhook-signature "v1,<b64>"),
 *               HMAC-SHA256 over "{id}.{timestamp}.{rawBody}" with the base64 key after "whsec_".
 *
 * One Dodo product per (catalog item × currency) gives fixed, clean price points:
 *   DODO_PRODUCT_IDS='{"pack_starter":{"INR":"pdt_…","JPY":"pdt_…","USD":"pdt_…"}, …}'
 */

const TOLERANCE_SEC = 5 * 60;

type ProductMap = Record<string, Partial<Record<Currency, string>>>;

function productMap(): ProductMap {
  const raw = process.env.DODO_PRODUCT_IDS;
  if (!raw) return {};
  try {
    return JSON.parse(raw) as ProductMap;
  } catch {
    console.error("[billing] DODO_PRODUCT_IDS is not valid JSON");
    return {};
  }
}

export const DODO_BASE_URLS = {
  test_mode: "https://test.dodopayments.com",
  live_mode: "https://live.dodopayments.com",
} as const;

/** Only an explicit DODO_PAYMENTS_ENVIRONMENT=live_mode goes live; unset or anything else is test_mode. */
export function dodoEnvironment(): keyof typeof DODO_BASE_URLS {
  return process.env.DODO_PAYMENTS_ENVIRONMENT?.trim() === "live_mode" ? "live_mode" : "test_mode";
}

const setupError = (reason: string, extra: Record<string, unknown> = {}) =>
  new HttpError(503, BILLING_SETUP_MESSAGE, { code: "billing_not_configured", reason, mode: dodoEnvironment(), ...extra });

async function dodo<T>(path: string, init: { method: string; body?: unknown }): Promise<T> {
  const key = process.env.DODO_PAYMENTS_API_KEY?.trim();
  if (!key) throw setupError("DODO_PAYMENTS_API_KEY is not set");
  const url = `${DODO_BASE_URLS[dodoEnvironment()]}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method,
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    console.error(`[billing] Dodo ${init.method} ${path} unreachable: ${(err as Error).message}`);
    throw new HttpError(502, "Couldn't reach the payment provider. Please try again.", { code: "billing_unreachable" });
  }
  const text = await res.text();
  if (!res.ok) {
    console.error(`[billing] Dodo ${init.method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
    // 401/403: wrong key for this environment (test keys only work on test.dodopayments.com).
    if (res.status === 401 || res.status === 403) throw setupError(`Dodo rejected the API key (${res.status}) for ${dodoEnvironment()}`);
    throw new HttpError(502, `Payment provider error (${res.status}). Please try again.`, { code: "billing_provider_error" });
  }
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new HttpError(502, "Payment provider sent an unreadable reply.", { code: "billing_provider_error" });
  }
}

function verifySignature(rawBody: string, headers: Headers): string {
  const secret = process.env.DODO_PAYMENTS_WEBHOOK_KEY;
  if (!secret) throw new WebhookSignatureError("Webhook key not configured");
  const id = headers.get("webhook-id");
  const ts = headers.get("webhook-timestamp");
  const sigHeader = headers.get("webhook-signature");
  if (!id || !ts || !sigHeader) throw new WebhookSignatureError("Missing webhook headers");
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > TOLERANCE_SEC) {
    throw new WebhookSignatureError("Webhook timestamp outside tolerance");
  }
  // Standard Webhooks: the key is the base64 part after "whsec_". A bare secret is tried both
  // base64-decoded (spec) and as raw text (some dashboards show it undecorated).
  const keys = secret.startsWith("whsec_")
    ? [Buffer.from(secret.slice(6), "base64")]
    : [Buffer.from(secret, "base64"), Buffer.from(secret, "utf8")];
  const signed = `${id}.${ts}.${rawBody}`;
  const expected = keys.filter((k) => k.length > 0).map((k) => createHmac("sha256", k).update(signed).digest());
  const ok = sigHeader
    .trim()
    .split(/\s+/)
    .map((part) => part.split(","))
    .some(([version, sig]) => {
      if (version !== "v1" || !sig) return false;
      const got = Buffer.from(sig, "base64");
      return expected.some((want) => got.length === want.length && timingSafeEqual(got, want));
    });
  if (!ok) throw new WebhookSignatureError("Invalid webhook signature");
  return id;
}

const TYPE_MAP: Record<string, BillingEventType> = {
  "payment.succeeded": "payment_succeeded",
  "payment.failed": "payment_failed",
  "subscription.active": "subscription_active",
  "subscription.renewed": "subscription_renewed",
  "subscription.updated": "subscription_updated",
  "subscription.on_hold": "subscription_on_hold",
  "subscription.past_due": "subscription_past_due",
  "subscription.cancelled": "subscription_cancelled",
  "subscription.expired": "subscription_expired",
  "subscription.failed": "subscription_failed",
  "refund.succeeded": "refund_succeeded",
  "refund.failed": "refund_failed",
};

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** Only well-formed ISO dates reach the timestamptz column (a bad value would wedge retries). */
const isoDate = (v: unknown) => {
  const s = str(v);
  return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : undefined;
};

export class DodoAdapter implements BillingAdapter {
  readonly id = "dodo";
  readonly label = "Dodo Payments";

  get mode(): BillingMode {
    return dodoEnvironment() === "live_mode" ? "live" : "test";
  }

  isConfigured() {
    return Boolean(process.env.DODO_PAYMENTS_API_KEY?.trim() && Object.keys(productMap()).length);
  }

  supports(itemId: string, currency: Currency) {
    return Boolean(productMap()[itemId]?.[currency]);
  }

  /** Reverse lookup used when webhook metadata is missing. */
  private itemForProduct(productId: string | undefined): string | undefined {
    if (!productId) return undefined;
    for (const [itemId, byCur] of Object.entries(productMap())) {
      if (CURRENCIES.some((c) => byCur[c] === productId)) return itemId;
    }
    return undefined;
  }

  async createCheckout(input: CheckoutInput) {
    const productId = productMap()[input.item.id]?.[input.currency];
    if (!productId) throw setupError(`No DODO_PRODUCT_IDS entry for ${input.item.id}/${input.currency}`, { item: input.item.id, currency: input.currency });
    const res = await dodo<{ session_id: string; checkout_url: string | null }>("/checkouts", {
      method: "POST",
      body: {
        product_cart: [{ product_id: productId, quantity: 1 }],
        customer: input.customerId ? { customer_id: input.customerId } : { email: input.email, ...(input.name ? { name: input.name } : {}) },
        return_url: input.returnUrl,
        cancel_url: input.cancelUrl,
        metadata: { account_id: input.accountId, item_id: input.item.id, currency: input.currency, app: "qartly" },
      },
    });
    if (typeof res.checkout_url !== "string" || !res.checkout_url) throw new HttpError(502, "Payment provider returned no checkout URL.", { code: "billing_provider_error" });
    return { url: res.checkout_url, sessionId: String(res.session_id ?? "") };
  }

  async createPortal({ customerId, returnUrl }: { customerId: string; returnUrl: string }) {
    const qs = new URLSearchParams({ return_url: returnUrl });
    const res = await dodo<{ link?: string }>(`/customers/${encodeURIComponent(customerId)}/customer-portal/session?${qs}`, { method: "POST" });
    if (typeof res.link !== "string" || !res.link) throw new HttpError(502, "Payment provider returned no portal link.", { code: "billing_provider_error" });
    return { url: res.link };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<BillingEvent> {
    const eventId = verifySignature(rawBody, headers);
    // Signature already verified; every field below is optional and type-checked.
    const env = obj(JSON.parse(rawBody));
    const data = obj(env.data);
    const customer = obj(data.customer);
    const metadata = obj(data.metadata);
    const cart = Array.isArray(data.product_cart) ? data.product_cart.map(obj) : [];
    const rawType = str(env.type) ?? "unknown";
    const payloadType = str(data.payload_type);
    const businessId = str(env.business_id);
    const expectedBusiness = process.env.DODO_PAYMENTS_BUSINESS_ID;
    if (expectedBusiness && businessId && businessId !== expectedBusiness) {
      throw new WebhookSignatureError("Webhook is for a different Dodo business");
    }
    const subscriptionId = str(data.subscription_id) ?? (Array.isArray(data.subscription_ids) ? str(data.subscription_ids[0]) : undefined);
    const isRefund = payloadType === "Refund" || rawType.startsWith("refund.");
    // Event family and payload must agree; a mismatched body is recorded but never applied.
    const family = rawType.split(".")[0];
    const expected: Record<string, string> = { payment: "Payment", subscription: "Subscription", refund: "Refund" };
    const consistent = !payloadType || !expected[family] || expected[family] === payloadType;
    return {
      provider: this.id,
      eventId,
      rawType,
      type: consistent ? TYPE_MAP[rawType] ?? "ignored" : "ignored",
      accountId: str(metadata.account_id),
      itemId: str(metadata.item_id) ?? this.itemForProduct(str(data.product_id) ?? str(cart[0]?.product_id)),
      customerId: str(customer.customer_id),
      email: str(customer.email),
      paymentId: str(data.payment_id),
      subscriptionId,
      renewsAt: isoDate(data.next_billing_date),
      amountMinor: num(isRefund ? data.amount : data.total_amount),
      currency: str(data.currency),
      forSubscription: rawType.startsWith("payment.") && Boolean(subscriptionId),
      refundId: str(data.refund_id),
      status: str(data.status),
      graceEndsAt: isoDate(data.past_due_ends_at) ?? isoDate(data.grace_period_ends_at),
      payloadType,
      businessId,
      isPartial: isRefund ? data.is_partial === true : undefined,
      payload: env,
    };
  }
}
