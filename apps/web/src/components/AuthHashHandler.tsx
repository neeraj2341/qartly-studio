"use client";

import { useEffect } from "react";

/**
 * Supabase returns implicit-flow results in the URL hash, which only the browser can read:
 *   #access_token=…&type=magiclink|signup|…            → exchange for our session cookie
 *   #error=access_denied&error_code=otp_expired&…       → friendly message on /account
 * This can land on any page (e.g. the Site URL root when the redirect URL isn't allow-listed),
 * so it's mounted once in the root layout. Tokens are removed from the address bar at once.
 */
export function AuthHashHandler() {
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash || !/(^|&)(access_token|error_code|error)=/.test(hash)) return;
    const p = new URLSearchParams(hash);
    // Never leave tokens in the address bar / history.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);

    const go = (status: string) => window.location.replace(`/account?signin=${status}`);
    const errorCode = p.get("error_code") ?? p.get("error");
    if (errorCode) return go(errorCode === "otp_expired" ? "expired" : "error");

    const token = p.get("access_token");
    if (!token) return;
    void fetch("/api/auth/session", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ access_token: token }),
      credentials: "same-origin",
    })
      .then((r) => go(r.ok ? "ok" : "expired"))
      .catch(() => go("error"));
  }, []);
  return null;
}
