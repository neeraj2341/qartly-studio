import { normalizeEmail, setSessionCookie, verifySignIn } from "@/lib/auth";
import { ensureAccount, getViewer } from "@/lib/entitlements";
import { json, readJson, requireString, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Verifies the emailed 6-digit code and starts a session. */
export const POST = route(async (req: Request) => {
  const body = await readJson<{ email: string; code: string }>(req);
  const email = normalizeEmail(body.email);
  const user = await verifySignIn({ email, code: requireString(body.code, "code") });
  await ensureAccount(user.id, user.email);
  await setSessionCookie(user.id, user.email);
  const v = await getViewer();
  return json({ ok: true, account: v.account });
});
