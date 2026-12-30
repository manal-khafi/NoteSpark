import type { AuthUser } from "./authTypes";

// The 7-day reset for someone who lost their phone and recovery codes. Dates are ISO strings.
export type ResetStatus = { state: "none" } | { state: "waiting" | "ready"; availableAt: string };

// A login whose password or Google step was right, but that still needs a code.
export type TwoFactorRequired = { twoFactorRequired: true; reset: ResetStatus };
export type SignInResult = AuthUser | TwoFactorRequired;

export type FinishedSignIn = { user: AuthUser; reactivated: boolean };

export type TwoFactorStatus = {
  enabled: boolean;
  enabledAt: string | null;
  recoveryCodesLeft: number;
  available: boolean;
  reset: ResetStatus;
};
