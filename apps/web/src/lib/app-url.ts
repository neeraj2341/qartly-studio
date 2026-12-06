import "server-only";

const clean = (v: string | undefined) => {
  const s = v?.trim().replace(/\/+$/, "");
  return s && /^https?:\/\/[^/\s]+$/i.test(s) ? s : undefined;
};

/** Origin the browser actually used (Render's proxy sets x-forwarded-*; req.url can be the internal host). */
export function requestOrigin(req: Request): string {
  const h = req.headers;
  const host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host")?.trim();
  if (host && /^[a-z0-9.\-:[\]]+$/i.test(host)) {
    const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || new URL(req.url).protocol.replace(":", "");
    return `${proto === "https" ? "https" : "http"}://${host}`;
  }
  return new URL(req.url).origin;
}

/**
 * Public base URL for links that leave the app and come back (auth emails, checkout returns).
 *
 *  - production: APP_BASE_URL → RENDER_EXTERNAL_URL (e.g. https://qartly-studio.onrender.com)
 *    → the request's public origin. Never a localhost address.
 *  - local dev:  the origin you're browsing (http://localhost:3000), even if .env.local still
 *    carries the production APP_BASE_URL copied from .env.example — so a magic link or a test
 *    checkout comes back to your dev server, not to production.
 */
export function publicBaseUrl(req: Request): string {
  if (process.env.NODE_ENV !== "production") return requestOrigin(req);
  return clean(process.env.APP_BASE_URL) ?? clean(process.env.RENDER_EXTERNAL_URL) ?? requestOrigin(req);
}
