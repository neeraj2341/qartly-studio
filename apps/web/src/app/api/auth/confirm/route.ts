import { NextResponse } from "next/server";
import { publicBaseUrl } from "@/lib/app-url";
import { setSessionCookie, verifySignIn, type EmailLinkType } from "@/lib/auth";
import { ensureAccount } from "@/lib/entitlements";

export const dynamic = "force-dynamic";

const LINK_TYPES: EmailLinkType[] = ["email", "magiclink", "signup"];

/**
 * Magic-link / sign-up confirmation landing. The Supabase email template links here with
 * ?token_hash=…&type=email|magiclink|signup (see README §9). Verifies, sets the session and
 * returns to /account?signin=ok|expired|error|missing.
 *
 * Links built with the default {{ .ConfirmationURL }} go through Supabase first and arrive
 * with the session or error in the URL #hash, which the server never sees; the browser keeps
 * that hash across this redirect and <AuthHashHandler> on the page finishes the sign-in.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = publicBaseUrl(req);
  const to = (status: string) => NextResponse.redirect(`${base}/account?signin=${status}`, 303);

  // Supabase can also redirect with the error in the query string (?error=…&error_code=otp_expired).
  const errorCode = url.searchParams.get("error_code") ?? url.searchParams.get("error");
  if (errorCode) return to(errorCode === "otp_expired" ? "expired" : "error");

  const tokenHash = url.searchParams.get("token_hash");
  if (!tokenHash) return to("missing");
  const rawType = url.searchParams.get("type") as EmailLinkType | null;
  const type = rawType && LINK_TYPES.includes(rawType) ? rawType : "email";
  try {
    const user = await verifySignIn({ tokenHash, type });
    await ensureAccount(user.id, user.email);
    await setSessionCookie(user.id, user.email);
    return to("ok");
  } catch {
    // Expired, already used, or opened in a different browser after the code was redeemed.
    return to("expired");
  }
}
