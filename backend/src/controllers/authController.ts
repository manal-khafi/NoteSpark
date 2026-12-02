import type { Request, Response } from "express";
import { SESSION_COOKIE, SESSION_MAX_AGE_MS, sessionCookieOptions } from "../config/authConfig";
import {
  createSessionToken,
  listWorkspaces,
  loginUser,
  loginWithGoogle,
  registerUser,
} from "../services/authService";
import type { AuthUser } from "../types/authTypes";
import { HttpError } from "../utils/errorUtils";

function startSession(res: Response, user: AuthUser) {
  res.cookie(SESSION_COOKIE, createSessionToken(user.id), {
    ...sessionCookieOptions,
    maxAge: SESSION_MAX_AGE_MS,
  });
}

export async function register(req: Request, res: Response) {
  const user = await registerUser(req.body);
  startSession(res, user);
  res.status(201).json({ user });
}

export async function login(req: Request, res: Response) {
  const user = await loginUser(req.body);
  startSession(res, user);
  res.json({ user });
}

export async function google(req: Request, res: Response) {
  const user = await loginWithGoogle(req.body);
  startSession(res, user);
  res.json({ user });
}

export function logout(_req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, sessionCookieOptions);
  res.status(204).end();
}

export async function me(req: Request, res: Response) {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  res.json({ user: req.user, workspaces: await listWorkspaces(req.user.id) });
}
