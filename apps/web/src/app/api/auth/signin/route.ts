import { normalizeEmail, sendSignInCode } from "@/lib/auth";
import { json, readJson, route } from "@/lib/http";

export const dynamic = "force-dynamic";

function appBase(req: Request) {
  return (process.env.APP_BASE_URL || new URL(req.url).origin).replace(/\/$/, "");
}

/** Emails a one-time sign-in code + link (Supabase Auth). */
export const POST = route(async (req: Request) => {
  const { email } = await readJson<{ email: string }>(req);
  const addr = normalizeEmail(email);
  const { dev } = await sendSignInCode(addr, `${appBase(req)}/api/auth/confirm`);
  return json({ ok: true, dev });
});
