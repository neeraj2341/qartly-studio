import { setSessionCookie, userFromAccessToken } from "@/lib/auth";
import { ensureAccount } from "@/lib/entitlements";
import { json, readJson, requireString, route } from "@/lib/http";

export const dynamic = "force-dynamic";

/**
 * Finishes a sign-in that came back with #access_token=… in the URL hash (Supabase's default
 * {{ .ConfirmationURL }} email link, implicit flow). The token is checked with Supabase Auth
 * before a session cookie is issued; the token itself is not stored.
 */
export const POST = route(async (req: Request) => {
  const body = await readJson<{ access_token: string }>(req);
  const user = await userFromAccessToken(requireString(body.access_token, "access_token"));
  await ensureAccount(user.id, user.email);
  await setSessionCookie(user.id, user.email);
  return json({ ok: true });
});
