import "server-only";
import { cookies, headers } from "next/headers";
import { currencyForCountry, isCurrency, type Currency } from "./catalog";

export const CURRENCY_COOKIE = "qartly_currency";

/** Best-effort visitor country: CDN geo headers first, then the browser's language region. */
export function detectCountry(h: Headers): string | null {
  for (const name of ["cf-ipcountry", "x-vercel-ip-country", "cloudfront-viewer-country", "x-country-code", "x-geo-country"]) {
    const v = h.get(name);
    if (v && /^[A-Za-z]{2}$/.test(v) && v.toUpperCase() !== "XX") return v.toUpperCase();
  }
  const al = h.get("accept-language") ?? "";
  for (const part of al.split(",")) {
    const tag = part.split(";")[0].trim();
    const region = tag.split("-")[1];
    if (region && /^[A-Za-z]{2}$/.test(region)) return region.toUpperCase();
    if (/^ja\b/i.test(tag)) return "JP";
    if (/^(hi|bn|mr|ta|te)\b/i.test(tag)) return "IN";
  }
  return null;
}

export interface CurrencyChoice {
  currency: Currency;
  country: string | null;
  source: "account" | "cookie" | "detected" | "default";
}

/** Account preference → manual switch (cookie) → detected country → USD. */
export async function resolveCurrency(preferred?: string | null): Promise<CurrencyChoice> {
  const h = await headers();
  const country = detectCountry(h);
  if (isCurrency(preferred)) return { currency: preferred, country, source: "account" };
  const jar = await cookies();
  const c = jar.get(CURRENCY_COOKIE)?.value;
  if (isCurrency(c)) return { currency: c, country, source: "cookie" };
  if (country) return { currency: currencyForCountry(country), country, source: "detected" };
  return { currency: "USD", country, source: "default" };
}
