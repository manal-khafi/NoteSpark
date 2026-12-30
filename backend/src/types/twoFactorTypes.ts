// The 7-day reset. waiting: running, not usable yet. ready: the next login can finish it.
export type ResetStatus = { state: "none" } | { state: "waiting" | "ready"; availableAt: Date };

// GET /api/users/me/two-factor. Never the secret or a code.
export type TwoFactorStatus = {
  enabled: boolean;
  enabledAt: Date | null;
  recoveryCodesLeft: number;
  // false when the server has no TWO_FACTOR_KEY: it can't be turned on.
  available: boolean;
  reset: ResetStatus;
};

// A sign-in whose first step (password or Google) succeeded. What it still has to do waits for
// the code too: nothing is reactivated or linked before.
export type PendingSignIn = {
  userId: number;
  reactivate?: "password" | "google";
  link?: { googleId: string; picture?: string };
};
