import { getBillingAdapter } from "@/lib/billing";
import { getItem, isCurrency } from "@/lib/billing/catalog";
import { requireViewer } from "@/lib/entitlements";
import { BILLING_SETUP_MESSAGE } from "@/lib/billing/types";
import { HttpError, json, readJson, requireString, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Starts a hosted checkout for a credit pack or plan, at the fixed price for the currency. */
export const POST = route(async (req: Request) => {
  const v = await requireViewer();
  const body = await readJson<{ itemId: string; currency: string; returnTo?: string }>(req);
  const item = getItem(requireString(body.itemId, "itemId"));
  if (!item) throw new HttpError(400, "Unknown plan or pack.");
  if (!isCurrency(body.currency)) throw new HttpError(400, "Unsupported currency.");
  const adapter = getBillingAdapter();
  if (!adapter.isConfigured()) {
    throw new HttpError(503, BILLING_SETUP_MESSAGE, { code: "billing_not_configured", reason: "DODO_PAYMENTS_API_KEY or DODO_PRODUCT_IDS missing", mode: adapter.mode });
  }
  const base = (process.env.APP_BASE_URL || new URL(req.url).origin).replace(/\/$/, "");
  const back = typeof body.returnTo === "string" && body.returnTo.startsWith("/") && !body.returnTo.startsWith("//") ? body.returnTo : "/account";
  const sep = back.includes("?") ? "&" : "?";
  const session = await adapter.createCheckout({
    accountId: v.account.id,
    email: v.account.email,
    name: v.account.display_name,
    customerId: v.account.billing_provider === adapter.id ? v.account.billing_customer_id : null,
    item,
    currency: body.currency,
    returnUrl: `${base}${back}${sep}checkout=done`,
    cancelUrl: `${base}${back}${sep}checkout=cancelled`,
  });
  return json({ url: session.url });
});
