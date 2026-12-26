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

// Set in sessionStorage by app/(app)/ClientApp.tsx: this tab has used the app.
export const APP_TAB_KEY = "notespark-app-tab";

type ResumeWindow = {
  document: { documentElement: { classList: { add(name: string): void } } };
  location: { pathname: string; replace(url: string): void };
  performance: { getEntriesByType(type: string): unknown[] };
  sessionStorage: { getItem(key: string): string | null };
};

// Runs inline in the landing pages' <head>, before anything is painted (see headScript below).
// 1. Adds the "js" class, so CSS can enhance the page only when scripts run.
// 2. Reload fix: without a session, / is the landing page. When a tab that has used the app
//    reloads / (or comes back to it with Back/Forward), it goes to /login, which opens the app
//    as / did before: the login screen, or a pending invitation saved for this tab. A visitor
//    who never opened the app, or anyone following a link to /, still gets the landing page.
//    Signed-in users never get here: with the cookie, / is the app (src/proxy.ts).
// Self-contained (no imports or outer names): it is serialized with toString().
export function resumeAppOnReload(win: ResumeWindow): void {
  win.document.documentElement.classList.add("js");
  try {
    if (win.location.pathname !== "/") return;
    const entry = win.performance.getEntriesByType("navigation")[0] as { type?: string } | undefined;
    const type = entry?.type;
    if (type !== "reload" && type !== "back_forward") return;
    if (win.sessionStorage.getItem("notespark-app-tab") !== "1") return;
    win.location.replace("/login");
  } catch {
    /* Storage or the Performance API unavailable: stay on the landing page. */
  }
}

export const headScript = `(${resumeAppOnReload.toString()})(window);`;
