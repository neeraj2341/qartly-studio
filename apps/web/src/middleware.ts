import { NextResponse, type NextRequest } from "next/server";

/**
 * Single-user gate. Set STUDIO_PASSWORD to require HTTP Basic auth (any username).
 * In production the Studio refuses every gated request while STUDIO_PASSWORD is unset,
 * so a missing env var can never leave GPU dispatch open to the public. Local dev
 * (NODE_ENV !== "production") stays open without a password.
 * With PAYWALL_ENABLED=true the app is public and accounts are the gate instead: every paid
 * route (dispatch, re-roll, export) requires a signed-in account with credits, so the
 * missing-password lock is lifted. If STUDIO_PASSWORD is also set it still applies (private beta).
 * The Modal and billing webhooks are outside the matcher and authenticate with their own secrets.
 */
export function middleware(req: NextRequest) {
  // An email link that fell back to the Supabase Site URL (e.g. /?token_hash=…) → finish sign-in.
  const { pathname, searchParams } = req.nextUrl;
  if (searchParams.has("token_hash") && pathname !== "/api/auth/confirm") {
    const to = req.nextUrl.clone();
    to.pathname = "/api/auth/confirm";
    return NextResponse.redirect(to, 303);
  }
  const password = process.env.STUDIO_PASSWORD;
  if (!password) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    if (/^(1|true|yes|on)$/i.test(process.env.PAYWALL_ENABLED ?? "")) return NextResponse.next();
    return new NextResponse("Qartly Studio is locked: STUDIO_PASSWORD is not configured on this server.", {
      status: 503,
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  const header = req.headers.get("authorization") ?? "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const pass = decoded.slice(decoded.indexOf(":") + 1);
      if (pass === password) return NextResponse.next();
    } catch {
      /* fall through */
    }
  }
  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Qartly Studio", charset="UTF-8"' },
  });
}

export const config = {
  matcher: ["/((?!api/webhooks|_next/static|_next/image|manifest.webmanifest|sw.js|pwa-icon|favicon.ico|icon.svg).*)"],
};
