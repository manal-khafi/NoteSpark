// The two-factor reset emails link to /two-factor-reset?token=... (starts the 7 days) and
// /two-factor-cancel?token=... (cancels). Read once when this module loads, and the address is
// cleaned right away, like the password reset link (resetPasswordLink.ts).
export type TwoFactorLink = { action: "start" | "cancel"; token: string };

function readTwoFactorLink(): TwoFactorLink | null {
  try {
    const { pathname, search } = window.location;
    const path = pathname.replace(/\/+$/, "");
    const action = path.endsWith("/two-factor-reset") ? "start" : path.endsWith("/two-factor-cancel") ? "cancel" : null;
    if (!action) return null;
    const token = new URLSearchParams(search).get("token") ?? "";
    history.replaceState(null, "", "/login");
    return { action, token };
  } catch {
    return null;
  }
}

export const twoFactorLink = readTwoFactorLink();
