import { NextResponse } from "next/server";
import { setSessionCookie, verifySignIn } from "@/lib/auth";
import { ensureAccount } from "@/lib/entitlements";

export const dynamic = "force-dynamic";

/**
 * Magic-link landing: the Supabase email template links here with ?token_hash=…&type=email
 * (see README). Verifies, sets the session and returns to the account page.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const base = (process.env.APP_BASE_URL || url.origin).replace(/\/$/, "");
  const tokenHash = url.searchParams.get("token_hash");
  if (!tokenHash) return NextResponse.redirect(`${base}/account?signin=missing`);
  try {
    const user = await verifySignIn({ tokenHash });
    await ensureAccount(user.id, user.email);
    await setSessionCookie(user.id, user.email);
    return NextResponse.redirect(`${base}/account?signin=ok`);
  } catch {
    return NextResponse.redirect(`${base}/account?signin=expired`);
  }
}
