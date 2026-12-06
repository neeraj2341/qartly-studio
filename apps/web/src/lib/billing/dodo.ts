import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { HttpError } from "../http";
import { CURRENCIES, type Currency } from "./catalog";
import { WebhookSignatureError, type BillingAdapter, type BillingEvent, type BillingEventType, type CheckoutInput } from "./types";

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

function baseUrl(): string {
  return process.env.DODO_PAYMENTS_ENVIRONMENT === "live_mode" ? "https://live.dodopayments.com" : "https://test.dodopayments.com";
}

async function dodo<T>(path: string, init: { method: string; body?: unknown }): Promise<T> {
  const key = process.env.DODO_PAYMENTS_API_KEY;
  if (!key) throw new HttpError(503, "Payments are not configured yet.");
  const res = await fetch(`${baseUrl()}${path}`, {
    method: init.method,
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(`[billing] Dodo ${init.method} ${path} → ${res.status}: ${text.slice(0, 500)}`);
    throw new HttpError(502, `Payment provider error (${res.status}). Please try again.`);
  }
  return (text ? JSON.parse(text) : {}) as T;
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
  const key = secret.startsWith("whsec_") ? Buffer.from(secret.slice(6), "base64") : Buffer.from(secret, "utf8");
  const expected = createHmac("sha256", key).update(`${id}.${ts}.${rawBody}`).digest();
  const ok = sigHeader
    .split(" ")
    .map((part) => part.split(","))
    .some(([version, sig]) => {
      if (version !== "v1" || !sig) return false;
      const got = Buffer.from(sig, "base64");
      return got.length === expected.length && timingSafeEqual(got, expected);
    });
  if (!ok) throw new WebhookSignatureError("Invalid webhook signature");
  return id;
}

const TYPE_MAP: Record<string, BillingEventType> = {
  "payment.succeeded": "payment_succeeded",
  "payment.failed": "payment_failed",
  "subscription.active": "subscription_active",
  "subscription.renewed": "subscription_renewed",
  "subscription.on_hold": "subscription_on_hold",
  "subscription.cancelled": "subscription_cancelled",
  "subscription.expired": "subscription_expired",
  "subscription.failed": "subscription_failed",
  "refund.succeeded": "refund_succeeded",
};

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export class DodoAdapter implements BillingAdapter {
  readonly id = "dodo";
  readonly label = "Dodo Payments";

  isConfigured() {
    return Boolean(process.env.DODO_PAYMENTS_API_KEY && process.env.DODO_PRODUCT_IDS);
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
    if (!productId) throw new HttpError(400, `${input.item.name} isn't available in ${input.currency} yet.`);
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
    if (!res.checkout_url) throw new HttpError(502, "Payment provider returned no checkout URL.");
    return { url: res.checkout_url, sessionId: res.session_id };
  }

  async createPortal({ customerId, returnUrl }: { customerId: string; returnUrl: string }) {
    const qs = new URLSearchParams({ return_url: returnUrl });
    const res = await dodo<{ link: string }>(`/customers/${encodeURIComponent(customerId)}/customer-portal/session?${qs}`, { method: "POST" });
    return { url: res.link };
  }

  async parseWebhook(rawBody: string, headers: Headers): Promise<BillingEvent> {
    const eventId = verifySignature(rawBody, headers);
    const env = JSON.parse(rawBody) as { type?: string; data?: Record<string, unknown> };
    const data = env.data ?? {};
    const customer = (data.customer ?? {}) as Record<string, unknown>;
    const metadata = (data.metadata ?? {}) as Record<string, unknown>;
    const cart = Array.isArray(data.product_cart) ? (data.product_cart as { product_id?: string }[]) : [];
    const rawType = env.type ?? "unknown";
    const subscriptionId = str(data.subscription_id);
    return {
      provider: this.id,
      eventId,
      rawType,
      type: TYPE_MAP[rawType] ?? "ignored",
      accountId: str(metadata.account_id),
      itemId: str(metadata.item_id) ?? this.itemForProduct(str(data.product_id) ?? cart[0]?.product_id),
      customerId: str(customer.customer_id),
      email: str(customer.email),
      paymentId: str(data.payment_id),
      subscriptionId,
      renewsAt: str(data.next_billing_date),
      amountMinor: typeof data.total_amount === "number" ? data.total_amount : undefined,
      currency: str(data.currency),
      forSubscription: rawType.startsWith("payment.") && Boolean(subscriptionId),
      payload: env,
    };
  }
}
