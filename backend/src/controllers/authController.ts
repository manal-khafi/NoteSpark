import type { Request, Response } from "express";
import { CHALLENGE_COOKIE, SESSION_COOKIE, SESSION_MAX_AGE_MS, sessionCookieOptions } from "../config/authConfig";
import {
  listWorkspaces,
  loginUser,
  loginWithGoogle,
  reactivateWithGoogle,
  reactivateWithPassword,
  registerUser,
} from "../services/authService";
import { getProfile } from "../services/userService";
import {
  RESEND_MESSAGE,
  resendVerificationInBackground,
  verifyEmailToken,
} from "../services/emailVerificationService";
import {
  FORGOT_PASSWORD_MESSAGE,
  requestPasswordResetInBackground,
  resetPasswordWithToken,
} from "../services/passwordResetService";
import { CHALLENGE_TTL_MS, createChallenge, createSignInSession } from "../services/signInService";
import { getResetStatus } from "../services/twoFactorResetService";
import { TwoFactorRequired } from "../services/twoFactorService";
import type { AuthUser } from "../types/authTypes";
import { HttpError } from "../utils/errorUtils";

// Every way to log in ends here. If the account needs a two-factor code there is no session yet,
// only a 10-minute cookie for the next step (twoFactorController.ts).
async function signIn(res: Response, firstStep: () => Promise<AuthUser>) {
  try {
    const user = await firstStep();
    const token = await createSignInSession(user.id);
    res.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
    res.json({ user });
  } catch (error) {
    if (!(error instanceof TwoFactorRequired)) throw error;
    const { pending } = error;
    res.cookie(CHALLENGE_COOKIE, await createChallenge(pending), { ...sessionCookieOptions, maxAge: CHALLENGE_TTL_MS });
    res.json({ twoFactorRequired: true, reset: await getResetStatus(pending.userId) });
  }
}

// No session yet: the user logs in after verifying their email.
export async function register(req: Request, res: Response) {
  const user = await registerUser(req.body);
  res.status(201).json({ requiresVerification: true, email: user.email });
}

export async function verifyEmail(req: Request, res: Response) {
  await verifyEmailToken(req.body.token);
  res.json({ verified: true, message: "Your email address is verified. You can now log in." });
}

// Same response whether or not the account exists or is already verified.
export function resendVerification(req: Request, res: Response) {
  void resendVerificationInBackground(req.body.email);
  res.json({ message: RESEND_MESSAGE });
}

// Same response, returned straight away, whether or not the account exists, is verified, is
// deactivated or has no password. The email (if any) is sent in the background.
export function forgotPassword(req: Request, res: Response) {
  void requestPasswordResetInBackground(req.body.email, req.body.language);
  res.json({ message: FORGOT_PASSWORD_MESSAGE });
}

// Does not log in: the user logs in with the new password. Earlier sessions stop working.
export async function resetPassword(req: Request, res: Response) {
  await resetPasswordWithToken(req.body.token, req.body.password);
  res.json({ reset: true, message: "Your password has been reset. You can now log in." });
}

export async function login(req: Request, res: Response) {
  await signIn(res, () => loginUser(req.body));
}

export async function google(req: Request, res: Response) {
  await signIn(res, () => loginWithGoogle(req.body));
}

export async function reactivate(req: Request, res: Response) {
  await signIn(res, () => reactivateWithPassword(req.body));
}

export async function reactivateGoogle(req: Request, res: Response) {
  await signIn(res, () => reactivateWithGoogle(req.body));
}

export function logout(_req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  res.clearCookie(CHALLENGE_COOKIE, sessionCookieOptions);
  res.status(204).end();
}

export async function me(req: Request, res: Response) {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  // The same profile as GET /api/users/me (hasPassword, hasGoogle; never a hash or token).
  res.json({
    user: await getProfile(req.user.id),
    workspaces: await listWorkspaces(req.user.id),
  });
}
