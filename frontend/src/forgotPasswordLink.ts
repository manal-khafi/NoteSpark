// The "your password was changed" email links to FRONTEND_URL/forgot-password, which opens the
// Forgot password screen. Read once when this module loads; the address goes back to the app's
// base URL right away.
function readForgotPasswordLink(): boolean {
  try {
    const { pathname } = window.location;
    if (!pathname.replace(/\/+$/, "").endsWith("/forgot-password")) return false;
    history.replaceState(null, "", import.meta.env.BASE_URL || "/");
    return true;
  } catch {
    return false;
  }
}

export const openedFromForgotPasswordLink = readForgotPasswordLink();
