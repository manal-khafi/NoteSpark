import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { withProxySecret } from "./apiProxy";
import { SESSION_COOKIE, decideLandingRoute } from "./site/landingRoute";

// Only these addresses (see the matcher):
// - / is the app with a session cookie and the English landing page without one; /en redirects to /.
// - /api/... gets PROXY_SECRET, so the backend knows the request came through this site, before
//   next.config.ts forwards it. The browser never sees the secret.
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.next({ request: { headers: withProxySecret(request.headers, process.env.PROXY_SECRET) } });
  }
  const decision = decideLandingRoute(request.nextUrl.pathname, request.cookies.has(SESSION_COOKIE));
  if (decision.action === "redirect") {
    return NextResponse.redirect(new URL(decision.to + request.nextUrl.search, request.url), 308);
  }
  // The answer at / depends on the cookie: no shared cache may keep one version for everyone.
  const response =
    decision.action === "landing"
      ? NextResponse.rewrite(new URL(decision.rewriteTo + request.nextUrl.search, request.url))
      : NextResponse.next();
  if (request.nextUrl.pathname === "/") {
    response.headers.set("Cache-Control", "private, no-cache");
  }
  return response;
}

export const config = {
  // /api/health and /api/health/ready need no secret: uptime checks don't have to run this.
  matcher: ["/", "/en", "/api/((?!health$|health/ready$).*)"],
};
