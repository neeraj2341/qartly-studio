// Billing adapter contract. Studio routes and UI only talk to this interface, so the payment
// aggregator (Dodo Payments today) can be swapped without touching them.
import type { CatalogItem, Currency } from "./catalog";

export interface CheckoutInput {
  accountId: string;
  email: string;
  name?: string | null;
  customerId?: string | null;
  item: CatalogItem;
  currency: Currency;
  returnUrl: string;
  cancelUrl: string;
}

export interface CheckoutSession {
  url: string;
  sessionId: string;
}

/** Provider events, normalized to what the entitlement logic needs. */
export type BillingEventType =
  | "payment_succeeded"
  | "payment_failed"
  | "subscription_active"
  | "subscription_renewed"
  | "subscription_updated"
  | "subscription_on_hold"
  | "subscription_past_due"
  | "subscription_cancelled"
  | "subscription_expired"
  | "subscription_failed"
  | "refund_succeeded"
  | "refund_failed"
  | "ignored";

export interface BillingEvent {
  provider: string;
  eventId: string;
  type: BillingEventType;
  rawType: string;
  accountId?: string;
  customerId?: string;
  email?: string;
  itemId?: string;
  paymentId?: string;
  subscriptionId?: string;
  renewsAt?: string;
  amountMinor?: number;
  currency?: string;
  /** True when a payment belongs to a subscription (credits come from subscription events). */
  forSubscription?: boolean;
  refundId?: string;
  /** Provider status of the object in `data` (subscription / refund / payment status). */
  status?: string;
  /** End of a past-due grace period, when the provider sends one. */
  graceEndsAt?: string;
  /** Envelope `data.payload_type` (Payment | Subscription | Refund | …). */
  payloadType?: string;
  /** Envelope `business_id`. */
  businessId?: string;
  /** Partial refunds aren't auto-deducted (amount ratio unknown) — flagged for review. */
  isPartial?: boolean;
  payload: unknown;
}

export interface BillingAdapter {
  readonly id: string;
  readonly label: string;
  /** "test" until the provider's live mode is switched on explicitly. */
  readonly mode: BillingMode;
  isConfigured(): boolean;
  /** Is a product configured for this item in this currency? */
  supports(itemId: string, currency: Currency): boolean;
  createCheckout(input: CheckoutInput): Promise<CheckoutSession>;
  createPortal(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Verifies the signature (throws WebhookSignatureError) and normalizes the event. */
  parseWebhook(rawBody: string, headers: Headers): Promise<BillingEvent>;
}

export type BillingMode = "test" | "live";

/** Message + code for every "can't take payments yet" path (503, never an unhandled 500). */
export const BILLING_SETUP_MESSAGE = "Billing checkout is in test setup mode";

export class WebhookSignatureError extends Error {
  status = 401;
}
