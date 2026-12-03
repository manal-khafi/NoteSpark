import type { Request, Response } from "express";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS, sessionCookieOptions } from "../config/authConfig";
import { changePassword, deactivateAccount, getProfile, updateProfile } from "../services/userService";
import { HttpError } from "../utils/errorUtils";

function userId(req: Request): number {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user.id;
}

export async function getMe(req: Request, res: Response) {
  res.json({ user: await getProfile(userId(req)) });
}

export async function patchMe(req: Request, res: Response) {
  res.json({ user: await updateProfile(userId(req), req.body) });
}

// The current device gets a new session cookie and stays logged in; every other session ends.
export async function postPassword(req: Request, res: Response) {
  const token = await changePassword(userId(req), req.body);
  res.cookie(SESSION_COOKIE, token, { ...sessionCookieOptions, maxAge: SESSION_MAX_AGE_MS });
  res.json({ changed: true, message: "Your password was changed." });
}

export async function postDeactivate(req: Request, res: Response) {
  await deactivateAccount(userId(req), req.body);
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  res.status(204).end();
}
