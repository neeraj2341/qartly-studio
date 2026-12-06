import { publicBaseUrl } from "@/lib/app-url";
import { normalizeEmail, sendSignInCode } from "@/lib/auth";
import { json, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Emails a one-time sign-in code + link (Supabase Auth). emailRedirectTo is
 * {base}/api/auth/confirm: https://qartly-studio.onrender.com in production, the dev
 * server's own origin locally. It must be in Supabase → Auth → URL Configuration →
 * Redirect URLs, or Supabase falls back to the Site URL.
 */
export const POST = route(async (req: Request) => {
  const { email } = await readJson<{ email: string }>(req);
  const addr = normalizeEmail(email);
  const { dev } = await sendSignInCode(addr, `${publicBaseUrl(req)}/api/auth/confirm`);
  return json({ ok: true, dev });
});
