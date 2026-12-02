import * as invitationService from "./services/invitationService";
import type { InvitationPreview } from "./types/invitationTypes";

// The invitation email links to FRONTEND_URL/invitation?token=...
// Read once when this module loads, like the verification link (see verifyEmailLink.ts), and the
// address is cleaned right away. The token is kept in sessionStorage for this tab, so the
// invitation comes back after logging in, registering (and verifying the email in this tab) or
// signing in with Google. Storage can be unavailable, so every access is wrapped.
const STORAGE_KEY = "notespark-invitation";

function readInvitationToken(): string | null {
  try {
    const { pathname, search } = window.location;
    if (!pathname.replace(/\/+$/, "").endsWith("/invitation")) return null;
    const token = new URLSearchParams(search).get("token") ?? "";
    history.replaceState(null, "", import.meta.env.BASE_URL || "/");
    return token;
  } catch {
    return null;
  }
}

function load(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function rememberInvitationToken(token: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, token);
  } catch {
    /* Kept in memory only, for this page load. */
  }
}

export function forgetInvitationToken(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Nothing to clear. */
  }
}

// null when there is no invitation; "" when the link had no token (shown as invalid).
export const initialInvitationToken: string | null = (() => {
  const fromLink = readInvitationToken();
  if (fromLink !== null) {
    if (fromLink) rememberInvitationToken(fromLink);
    else forgetInvitationToken();
    return fromLink;
  }
  return load();
})();

// One preview request per token, shared by every caller (React StrictMode runs effects twice).
// `retry` starts a new one after a network error.
const previews = new Map<string, Promise<InvitationPreview>>();
export function previewOnce(token: string, retry = false): Promise<InvitationPreview> {
  if (!token) return Promise.reject({ status: 400, message: "", code: "TOKEN_INVALID" });
  if (retry || !previews.has(token)) previews.set(token, invitationService.previewInvitation(token));
  return previews.get(token)!;
}
