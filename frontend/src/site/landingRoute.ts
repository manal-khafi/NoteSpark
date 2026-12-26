// What src/proxy.ts does with a request for / or /en. No Next.js import, so `node --test` can
// load it.
//
// "/" is both the app and the English landing page. The session cookie (set by the backend
// through the /api rewrite, so it belongs to this site: path "/", SameSite=Lax) decides:
// with it, the request goes on to the app exactly as before; without it, the English landing
// page is served at the same address. A cookie that is present but expired or invalid still
// opens the app, which then shows its login screen, so a signed-in user never gets the landing
// page by mistake. /en redirects to / so English has one address.

export const SESSION_COOKIE = "notespark_session"; // backend/src/config/authConfig.ts

export type LandingDecision = { action: "app" } | { action: "landing"; rewriteTo: string } | { action: "redirect"; to: string };

export function decideLandingRoute(pathname: string, hasSessionCookie: boolean): LandingDecision {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/en") return { action: "redirect", to: "/" };
  if (path === "/" && !hasSessionCookie) return { action: "landing", rewriteTo: "/en" };
  return { action: "app" };
}
