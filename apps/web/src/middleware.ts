import { NextResponse, type NextRequest } from "next/server";

/**
 * Optional single-user gate. Set STUDIO_PASSWORD to require HTTP Basic auth
 * (any username). The Modal webhook authenticates with its own bearer secret.
 */
export function middleware(req: NextRequest) {
  const password = process.env.STUDIO_PASSWORD;
  if (!password) return NextResponse.next();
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
