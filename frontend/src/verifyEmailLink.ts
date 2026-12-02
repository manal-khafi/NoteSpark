import * as authService from "./services/authService";

// The verification email links to FRONTEND_URL/verify-email?token=...
// The app has no router, so the link is read once when this module loads (before the first
// render and before any third-party script), and the address is cleaned right away so the
// token does not stay in the address bar, the browser history or Referer headers.
function readVerifyEmailToken(): string | null {
  try {
    const { pathname, search } = window.location;
    const base = import.meta.env.BASE_URL || "/";
    if (!pathname.replace(/\/+$/, "").endsWith("/verify-email")) return null;
    const token = new URLSearchParams(search).get("token") ?? "";
    history.replaceState(null, "", base);
    return token;
  } catch {
    return null;
  }
}

// null when the app was not opened from a verification link; "" when the link had no token.
export const verifyEmailToken = readVerifyEmailToken();

// A token works only once, and React's StrictMode runs effects twice in development,
// so every caller shares the same request. `retry` starts a new one (after a network error).
let pending: Promise<void> | null = null;
export function verifyEmailOnce(token: string, retry = false): Promise<void> {
  if (!token) return Promise.reject({ status: 400, message: "", code: "TOKEN_INVALID" });
  if (retry || !pending) pending = authService.verifyEmail(token);
  return pending;
}
