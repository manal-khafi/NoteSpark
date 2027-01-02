// The "your password was changed" email links to FRONTEND_URL/forgot-password, which opens the
// Forgot password screen. Read once when this module loads; it holds no token, so the address
// stays.
function readForgotPasswordLink(): boolean {
  try {
    const { pathname } = window.location;
    return pathname.replace(/\/+$/, "").endsWith("/forgot-password");
  } catch {
    return false;
  }
}

export const openedFromForgotPasswordLink = readForgotPasswordLink();
