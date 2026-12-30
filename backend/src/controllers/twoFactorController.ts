import type { Request, Response } from "express";
import {
  CHALLENGE_COOKIE,
  SESSION_COOKIE,
  SESSION_MAX_AGE_MS,
  sessionCookieOptions,
} from "../config/authConfig";
import { createSessionForUser } from "../services/authService";
import { confirmIdentity } from "../services/identityService";
import { finishSignIn, readChallenge, type FinishedSignIn } from "../services/signInService";
import { cancelReset, cancelResetWithToken, requestReset, startReset } from "../services/twoFactorResetService";
import { disable, enable, getStatus, regenerateRecoveryCodes, startSetup } from "../services/twoFactorService";
import { HttpError } from "../utils/errorUtils";

function userId(req: Request): number {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user.id;
}

// This device stays logged in; every other session ended with the change.
async function renewSession(res: Response, id: number) {
  res.cookie(SESSION_COOKIE, await createSessionForUser(id), { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
}

// --- Signing in (the challenge cookie says who passed the first step) ---

function sendSession(res: Response, { user, token, reactivated }: FinishedSignIn) {
  res.clearCookie(CHALLENGE_COOKIE, sessionCookieOptions);
  res.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
  res.json({ user, reactivated });
}

export async function postSignInCode(req: Request, res: Response) {
  const pending = await readChallenge(req.cookies?.[CHALLENGE_COOKIE]);
  sendSession(res, await finishSignIn(pending, { code: req.body.code }));
}

export async function postResetRequest(req: Request, res: Response) {
  const pending = await readChallenge(req.cookies?.[CHALLENGE_COOKIE]);
  res.json(await requestReset(pending.userId));
}

export async function postResetComplete(req: Request, res: Response) {
  const pending = await readChallenge(req.cookies?.[CHALLENGE_COOKIE]);
  sendSession(res, await finishSignIn(pending, { reset: true }));
}

// --- Emailed links ---

export async function postResetStart(req: Request, res: Response) {
  res.json(await startReset(req.body.token));
}

export async function postResetCancelLink(req: Request, res: Response) {
  await cancelResetWithToken(req.body.token);
  res.json({ cancelled: true });
}

// --- Settings ---

export async function getTwoFactor(req: Request, res: Response) {
  res.json(await getStatus(userId(req)));
}

export async function postSetup(req: Request, res: Response) {
  await confirmIdentity(userId(req), req.body);
  res.set("Cache-Control", "no-store").json(await startSetup(userId(req)));
}

export async function postEnable(req: Request, res: Response) {
  const recoveryCodes = await enable(userId(req), req.body.code);
  await renewSession(res, userId(req));
  res.set("Cache-Control", "no-store").json({ recoveryCodes });
}

export async function postDisable(req: Request, res: Response) {
  await confirmIdentity(userId(req), req.body);
  await disable(userId(req));
  await renewSession(res, userId(req));
  res.status(204).end();
}

export async function postRecoveryCodes(req: Request, res: Response) {
  await confirmIdentity(userId(req), req.body);
  const recoveryCodes = await regenerateRecoveryCodes(userId(req));
  res.set("Cache-Control", "no-store").json({ recoveryCodes });
}

export async function postCancelReset(req: Request, res: Response) {
  await cancelReset(userId(req));
  res.status(204).end();
}
