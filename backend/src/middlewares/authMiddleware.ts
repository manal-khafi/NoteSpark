import type { RequestHandler } from "express";
import { SESSION_COOKIE } from "../config/authConfig";
import { findActiveUser, verifySessionToken } from "../services/authService";
import { HttpError } from "../utils/errorUtils";

// Use on any route that needs a logged-in user; it sets req.user.
export const requireAuth: RequestHandler = async (req, _res, next) => {
  const token: unknown = req.cookies?.[SESSION_COOKIE];
  const userId = typeof token === "string" ? verifySessionToken(token) : null;
  const user = userId ? await findActiveUser(userId) : null;
  if (!user) throw new HttpError(401, "Please log in to continue.");
  req.user = user;
  next();
};
