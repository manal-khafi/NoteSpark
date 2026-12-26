import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, decideLandingRoute } from "./site/landingRoute";

// Only / and /en (see the matcher): / is the app with a session cookie and the English landing
// page without one; /en redirects to /. Every other address, /api included, never reaches this.
export function proxy(request: NextRequest) {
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
  matcher: ["/", "/en"],
};
