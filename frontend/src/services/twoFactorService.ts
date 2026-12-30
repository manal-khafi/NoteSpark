import { api } from "./api";
import type { ApiError } from "./api";
import type { FinishedSignIn, ResetStatus, TwoFactorStatus } from "../types/twoFactorTypes";
import type { IdentityInput } from "../types/userTypes";

// Two-factor authentication (backend/TWO_FACTOR.md).

// --- Logging in: an httpOnly cookie says who passed the first step ---

export async function enterCode(code: string): Promise<FinishedSignIn> {
  const { data } = await api.post<FinishedSignIn>("/auth/two-factor", { code });
  return data;
}

export async function requestReset(): Promise<{ sent: boolean; reset: ResetStatus }> {
  const { data } = await api.post<{ sent: boolean; reset: ResetStatus }>("/auth/two-factor/reset/request", {}, { timeout: 30_000 });
  return data;
}

export async function completeReset(): Promise<FinishedSignIn> {
  const { data } = await api.post<FinishedSignIn>("/auth/two-factor/reset/complete");
  return data;
}

// --- Emailed links ---

export async function startReset(token: string): Promise<{ availableAt: string }> {
  const { data } = await api.post<{ availableAt: string }>("/auth/two-factor/reset/start", { token });
  return data;
}

export async function cancelResetWithLink(token: string): Promise<void> {
  await api.post("/auth/two-factor/reset/cancel", { token });
}

// --- Settings ---

const SETTINGS = "/users/me/two-factor";

export async function getStatus(): Promise<TwoFactorStatus> {
  const { data } = await api.get<TwoFactorStatus>(SETTINGS);
  return data;
}

export async function startSetup(identity: IdentityInput): Promise<{ secret: string; uri: string }> {
  const { data } = await api.post<{ secret: string; uri: string }>(`${SETTINGS}/setup`, identity);
  return data;
}

// The recovery codes, readable only this once.
export async function enable(code: string): Promise<string[]> {
  const { data } = await api.post<{ recoveryCodes: string[] }>(`${SETTINGS}/enable`, { code });
  return data.recoveryCodes;
}

export async function newRecoveryCodes(identity: IdentityInput): Promise<string[]> {
  const { data } = await api.post<{ recoveryCodes: string[] }>(`${SETTINGS}/recovery-codes`, identity);
  return data.recoveryCodes;
}

export async function disable(identity: IdentityInput): Promise<void> {
  await api.post(`${SETTINGS}/disable`, identity);
}

export async function cancelReset(): Promise<void> {
  await api.post(`${SETTINGS}/cancel-reset`);
}

// A translation key for the errors about codes and resets, or null for any other error.
export function codeErrorMessage(error: unknown): string | null {
  const { code } = (error ?? {}) as Partial<ApiError>;
  switch (code) {
    case "TWO_FACTOR_CODE_REQUIRED":
      return "Enter a code from your authenticator app, or a recovery code.";
    case "TWO_FACTOR_CODE_INVALID":
      return "That code isn’t right. Check it and try again.";
    case "TWO_FACTOR_CODE_REUSED":
      return "That code was already used. Wait for the next one.";
    case "TWO_FACTOR_LOCKED":
      return "Too many wrong codes. Wait a while, or use a recovery code.";
    case "TWO_FACTOR_UNAVAILABLE":
      return "App codes can’t be checked right now. Use a recovery code.";
    case "TWO_FACTOR_SETUP_EXPIRED":
      return "This setup has expired. Please start again.";
    case "TWO_FACTOR_SIGN_IN_EXPIRED":
      return "Your sign-in timed out. Please log in again.";
    case "TWO_FACTOR_RESET_LIMIT":
      return "We already sent you a link. Check your inbox and spam folder, or try again later.";
    case "TWO_FACTOR_RESET_NOT_READY":
      return "The reset isn’t ready yet, or it was cancelled. Please log in again.";
    case "EMAIL_FAILED":
      return "We couldn’t send the email. Please try again later.";
    case "TOKEN_INVALID":
      return "This link is no longer valid. It may be expired, already used or cancelled.";
    default:
      return null;
  }
}

export function twoFactorErrorMessage(error: unknown): string {
  const known = codeErrorMessage(error);
  if (known) return known;
  const { status } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many attempts. Please wait a few minutes and try again.";
  if (status === 400) return "This link is no longer valid. It may be expired, already used or cancelled.";
  return "Something went wrong. Please try again.";
}
