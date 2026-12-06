import { publicBaseUrl } from "@/lib/app-url";
import { getBillingAdapter } from "@/lib/billing";
import { requireViewer } from "@/lib/entitlements";
import { HttpError, json, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Customer portal: cancel plan, update card, download invoices. */
export const POST = route(async (req: Request) => {
  const v = await requireViewer();
  const adapter = getBillingAdapter();
  if (!v.account.billing_customer_id || v.account.billing_provider !== adapter.id) {
    throw new HttpError(400, "Billing history appears here after your first purchase.");
  }
  const base = publicBaseUrl(req);
  const { url } = await adapter.createPortal({ customerId: v.account.billing_customer_id, returnUrl: `${base}/account` });
  return json({ url });
});
