import { api } from "./api";
import type { ApiError } from "./api";
import { codeErrorMessage } from "./twoFactorService";
import type { BlockingWorkspace, DeactivateInput, DeletionPreview, IdentityInput, ProfileChanges, UserProfile } from "../types/userTypes";

// Settings: the logged-in user's own account. The session cookie identifies the user.

export async function getProfile(): Promise<UserProfile> {
  const { data } = await api.get<{ user: UserProfile }>("/users/me");
  return data.user;
}

export async function updateProfile(changes: ProfileChanges): Promise<UserProfile> {
  const { data } = await api.patch<{ user: UserProfile }>("/users/me", changes);
  return data.user;
}

// The API sends a new session cookie for this device; other sessions end.
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await api.post("/users/me/password", { currentPassword, newPassword });
}

// The API clears the session cookie.
export async function deactivateAccount(input: DeactivateInput): Promise<void> {
  await api.post("/users/me/deactivate", input);
}

// Everything the user wrote, as one document. A file that arrives cut short is an error.
export async function exportData(identity: IdentityInput): Promise<Record<string, unknown>> {
  const { data } = await api.post<Record<string, unknown> | string>("/users/me/export", identity, { timeout: 120_000 });
  if (!data || typeof data !== "object" || data.format !== "notespark-export" || !Array.isArray(data.notes)) {
    throw { status: 500, message: GENERIC } satisfies ApiError;
  }
  return data;
}

export async function getDeletionPreview(): Promise<DeletionPreview> {
  const { data } = await api.get<DeletionPreview>("/users/me/deletion-preview");
  return data;
}

// Permanent. The API clears the session cookie.
export async function deleteAccount(identity: IdentityInput, confirm: string): Promise<void> {
  await api.post("/users/me/delete", { ...identity, confirm }, { timeout: 60_000 });
}

const NETWORK = "We couldn’t reach the server. Check your connection and try again.";
const TOO_MANY = "Too many attempts. Please wait a few minutes and try again.";
const GENERIC = "Something went wrong. Please try again.";

// A translation key for an error from the Settings routes.
export function settingsErrorMessage(error: unknown): string {
  const { status, message, code } = (error ?? {}) as Partial<ApiError>;
  if (!status) return NETWORK;
  const aboutCode = codeErrorMessage(error);
  if (aboutCode) return aboutCode;
  if (status === 429) return TOO_MANY;
  if (status === 401) return "Your session has ended. Please log in again.";
  if (code === "INVALID_CURRENT_PASSWORD") return "The current password is incorrect.";
  if (code === "SAME_PASSWORD") return "Choose a new password that is different from your current one.";
  if (code === "NO_PASSWORD_SET") return "Your account has no password yet. Use the emailed link to set one.";
  if (code === "PASSWORD_INCORRECT") return "The password is incorrect. Please try again.";
  if (code === "CONFIRM_EMAIL_MISMATCH") return "Type your email address exactly as shown to confirm.";
  if (code === "GOOGLE_REAUTH_REQUIRED") return "Please continue with Google again to confirm it’s you.";
  if (code === "GOOGLE_ACCOUNT_MISMATCH") return "Choose the Google account that is connected to your NoteSpark account.";
  if (status === 400 && message) return message;
  return GENERIC;
}

// The workspaces listed by a 409 OWNERSHIP_TRANSFER_REQUIRED, or null for any other error.
export function ownershipBlockers(error: unknown): BlockingWorkspace[] | null {
  const { code, details } = (error ?? {}) as Partial<ApiError>;
  if (code !== "OWNERSHIP_TRANSFER_REQUIRED") return null;
  const list = details?.workspaces;
  return Array.isArray(list)
    ? list.filter(
        (w): w is BlockingWorkspace =>
          !!w && typeof w === "object" && typeof (w as BlockingWorkspace).name === "string",
      )
    : [];
}
