import * as authService from "./services/authService";

// The password reset email links to FRONTEND_URL/reset-password?token=...
// Read once when this module loads, like the verification link (see verifyEmailLink.ts): the
// address is cleaned right away so the token does not stay in the address bar, the browser
// history or Referer headers.
function readResetPasswordToken(): string | null {
  try {
    const { pathname, search } = window.location;
    const base = import.meta.env.BASE_URL || "/";
    if (!pathname.replace(/\/+$/, "").endsWith("/reset-password")) return null;
    const token = new URLSearchParams(search).get("token") ?? "";
    history.replaceState(null, "", base);
    return token;
  } catch {
    return null;
  }
}

// null when the app was not opened from a reset link; "" when the link had no token.
export const resetPasswordToken = readResetPasswordToken();

// A token works only once, so a double submit (or a StrictMode double call) shares the same
// request. A failed request can be retried, for example after fixing the password.
let pending: Promise<void> | null = null;
export function resetPasswordOnce(token: string, password: string, confirmPassword: string): Promise<void> {
  if (!token) return Promise.reject({ status: 400, message: "", code: "TOKEN_INVALID" });
  pending ??= authService.resetPassword(token, password, confirmPassword).catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
