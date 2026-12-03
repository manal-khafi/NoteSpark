import type { Request, Response } from "express";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS, sessionCookieOptions } from "../config/authConfig";
import {
  createSessionForUser,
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
import type { AuthUser } from "../types/authTypes";
import { HttpError } from "../utils/errorUtils";

async function startSession(res: Response, user: AuthUser) {
  res.cookie(SESSION_COOKIE, await createSessionForUser(user.id), {
    ...sessionCookieOptions,
    maxAge: SESSION_MAX_AGE_MS,
  });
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
  const user = await loginUser(req.body);
  await startSession(res, user);
  res.json({ user });
}

export async function google(req: Request, res: Response) {
  const user = await loginWithGoogle(req.body);
  await startSession(res, user);
  res.json({ user });
}

export async function reactivate(req: Request, res: Response) {
  const user = await reactivateWithPassword(req.body);
  await startSession(res, user);
  res.json({ user });
}

export async function reactivateGoogle(req: Request, res: Response) {
  const user = await reactivateWithGoogle(req.body);
  await startSession(res, user);
  res.json({ user });
}

export function logout(_req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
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
