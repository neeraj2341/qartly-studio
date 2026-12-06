import "server-only";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { isSupabaseConfigured } from "./db";
import { HttpError } from "./http";

/**
 * Email sign-in. Supabase Auth sends a one-time code / magic link (no passwords stored
 * here); after verification we keep a small HMAC-signed session cookie so every API
 * route can resolve the account without a client-side Supabase SDK.
 */

export const SESSION_COOKIE = "qartly_session";
const SESSION_DAYS = 30;

export interface Session {
  sub: string; // account id (= Supabase Auth user id)
  email: string;
  exp: number; // unix seconds
}

function sessionSecret(): Buffer {
  const explicit = process.env.SESSION_SECRET;
  if (explicit) return Buffer.from(explicit);
  const fallback = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (fallback) return createHmac("sha256", fallback).update("qartly-session-v1").digest();
  if (process.env.NODE_ENV === "production") throw new HttpError(503, "SESSION_SECRET is not set.");
  return Buffer.from("qartly-dev-only-session-secret");
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signSession(s: Session): string {
  const body = b64url(JSON.stringify(s));
  const sig = b64url(createHmac("sha256", sessionSecret()).update(body).digest());
  return `${body}.${sig}`;
}

export function verifySession(token: string | undefined): Session | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const want = createHmac("sha256", sessionSecret()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
  try {
    const s = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Session;
    if (!s.sub || !s.email || s.exp < Date.now() / 1000) return null;
    return s;
  } catch {
    return null;
  }
}

export async function getSession(): Promise<Session | null> {
  try {
    const jar = await cookies();
    return verifySession(jar.get(SESSION_COOKIE)?.value);
  } catch {
    return null; // outside a request scope
  }
}

export async function setSessionCookie(sub: string, email: string) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400;
  const jar = await cookies();
  jar.set(SESSION_COOKIE, signSession({ sub, email: email.toLowerCase(), exp }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

export function normalizeEmail(v: unknown): string {
  const email = String(v ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) throw new HttpError(400, "Enter a valid email address.");
  return email;
}

function authClient() {
  return createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, flowType: "implicit" },
  });
}

/** Dev/memory mode has no email delivery: code 000000 signs in (never in production). */
const devSignIn = () => !isSupabaseConfigured() && process.env.NODE_ENV !== "production";

/** Deterministic id for dev accounts (UUID-shaped). */
function devAccountId(email: string) {
  const h = createHash("sha256").update(`qartly-dev:${email}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export async function sendSignInCode(email: string, redirectTo: string): Promise<{ dev: boolean }> {
  if (devSignIn()) return { dev: true };
  if (!isSupabaseConfigured()) throw new HttpError(503, "Sign-in needs Supabase.");
  const { error } = await authClient().auth.signInWithOtp({ email, options: { shouldCreateUser: true, emailRedirectTo: redirectTo } });
  if (error) {
    if (error.status === 429) throw new HttpError(429, "Too many sign-in emails — wait a minute and try again.");
    if ((error.status ?? 500) >= 500) {
      // Supabase couldn't hand the email to the SMTP server (credentials, sender or port in
      // Auth → SMTP Settings). The error_id below matches Supabase → Logs → Auth.
      const errorId = (error as { error_id?: string }).error_id ?? "";
      console.error(`[auth] Supabase OTP email failed (${error.status} ${error.code ?? ""}) ${error.message} ${errorId}`.trim());
      throw new HttpError(502, "We couldn't send the sign-in email right now. Please try again in a few minutes.", { code: "email_send_failed" });
    }
    throw new HttpError(400, error.message);
  }
  return { dev: false };
}

export type EmailLinkType = "email" | "magiclink" | "signup";

/** Verifies a 6-digit code (or a magic-link / sign-up token_hash). Returns the auth user. */
export async function verifySignIn(input: {
  email?: string;
  code?: string;
  tokenHash?: string;
  type?: EmailLinkType;
}): Promise<{ id: string; email: string }> {
  if (devSignIn()) {
    if (!input.email || input.code !== "000000") throw new HttpError(400, "In local dev mode the code is 000000.");
    return { id: devAccountId(input.email), email: input.email };
  }
  const client = authClient();
  const { data, error } = input.tokenHash
    ? await client.auth.verifyOtp({ token_hash: input.tokenHash, type: input.type ?? "email" })
    : await client.auth.verifyOtp({ email: input.email!, token: String(input.code ?? "").trim(), type: "email" });
  if (error || !data.user?.email) throw new HttpError(400, error?.message || "That code didn't work. Request a new one.");
  return { id: data.user.id, email: data.user.email.toLowerCase() };
}

/** Validates a Supabase access token (from an implicit-flow #hash) and returns its user. */
export async function userFromAccessToken(token: string): Promise<{ id: string; email: string }> {
  if (!isSupabaseConfigured()) throw new HttpError(400, "Link sign-in needs Supabase.");
  const { data, error } = await authClient().auth.getUser(token);
  if (error || !data.user?.email) throw new HttpError(401, "That sign-in link expired — request a new code.");
  return { id: data.user.id, email: data.user.email.toLowerCase() };
}
