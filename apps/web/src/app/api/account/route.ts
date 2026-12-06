import { cookies } from "next/headers";
import { accountSummary } from "@/lib/account-summary";
import { isCurrency } from "@/lib/billing/catalog";
import { CURRENCY_COOKIE } from "@/lib/billing/geo";
import { getAccountStore, type AccountPatch } from "@/lib/billing/store";
import { getViewer } from "@/lib/entitlements";
import { HttpError, json, oneOf, readJson, route } from "@/lib/http";
import { isLanguage } from "@/lib/i18n";
import { ASPECT_RATIOS, FORMATS } from "@/lib/types";

export const dynamic = "force-dynamic";

export const GET = route(async () => json(await accountSummary()));

interface PrefsBody {
  currency?: string | null;
  language?: string;
  display_name?: string | null;
  default_format?: string | null;
  default_aspect?: string | null;
}

/** Preferences. Currency works signed-out too (cookie), so the pricing switcher always sticks. */
export const PATCH = route(async (req: Request) => {
  const body = await readJson<PrefsBody>(req);
  const jar = await cookies();
  if (body.currency !== undefined) {
    if (body.currency === null) jar.delete(CURRENCY_COOKIE);
    else if (isCurrency(body.currency)) jar.set(CURRENCY_COOKIE, body.currency, { path: "/", maxAge: 365 * 86400, sameSite: "lax" });
    else throw new HttpError(400, "Unsupported currency");
  }
  const v = await getViewer();
  if (v.account) {
    const patch: AccountPatch = {};
    if (body.currency !== undefined) patch.preferred_currency = body.currency && isCurrency(body.currency) ? body.currency : null;
    if (body.language !== undefined) {
      if (!isLanguage(body.language)) throw new HttpError(400, "Unsupported language");
      patch.preferred_language = body.language;
    }
    if (body.display_name !== undefined) patch.display_name = body.display_name ? String(body.display_name).trim().slice(0, 80) || null : null;
    if (body.default_format !== undefined) patch.default_format = body.default_format === null ? null : oneOf(body.default_format, FORMATS, "default_format");
    if (body.default_aspect !== undefined) patch.default_aspect = body.default_aspect === null ? null : oneOf(body.default_aspect, ASPECT_RATIOS, "default_aspect");
    if (Object.keys(patch).length) await getAccountStore().updateAccount(v.account.id, patch);
  } else if (body.language !== undefined || body.display_name !== undefined || body.default_format !== undefined || body.default_aspect !== undefined) {
    throw new HttpError(401, "Sign in to save preferences.", { code: "sign_in_required" });
  }
  return json(await accountSummary());
});
