import type { RequestHandler } from "express";
import { SESSION_COOKIE } from "../config/authConfig";
import { findSessionUser, verifySessionToken } from "../services/authService";
import { HttpError } from "../utils/errorUtils";

// Use on any route that needs a logged-in user; it sets req.user.
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  const session = typeof token === "string" ? verifySessionToken(token) : null;
  // A session issued before the last password change is rejected.
  const user = session ? await findSessionUser(session.userId, session.pwv) : null;
  if (!user) throw new HttpError(401, "Please log in to continue.");
  req.user = user;
  next();
};
