import { createHash } from "node:crypto";
import type { Request } from "express";
import { rateLimit } from "express-rate-limit";
import { envConfig } from "../config/envConfig";

const WINDOW_MS = 15 * 60 * 1000;

// 10 attempts per 15 minutes per IP, separately for login, register, Google sign-in and email verification.
function authAttemptLimiter() {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => envConfig.isTest,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many attempts. Please wait a few minutes and try again." });
    },
  });
}

export const loginLimiter = authAttemptLimiter();
export const registerLimiter = authAttemptLimiter();
export const googleLimiter = authAttemptLimiter();
export const verifyEmailLimiter = authAttemptLimiter();
export const resetPasswordLimiter = authAttemptLimiter();

// Resending a verification email or asking for a password reset link: 3 per 15 minutes per IP,
// and 3 per 15 minutes per email address (separate counters for each).
function resendLimiter(keyGenerator?: (req: Request) => string) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: 3,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => envConfig.isTest,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many requests. Please wait a few minutes and try again." });
    },
  });
}

export const resendIpLimiter = resendLimiter();
// Runs after validation, so req.body.email is trimmed and lowercased. Keyed by a hash so
// the address itself is not kept in memory.
const byEmailHash = (req: Request) =>
  createHash("sha256").update(String(req.body?.email ?? "")).digest("hex");
export const resendEmailLimiter = resendLimiter(byEmailHash);

// Creating workspaces: 10 per hour per user. Runs after requireAuth, so it is keyed by the
// session user, never by anything the client sends.
export const createWorkspaceLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => envConfig.isTest,
  keyGenerator: (req) => `user:${req.user?.id ?? 0}`,
  handler: (_req, res) => {
    res.status(429).json({ message: "You’re creating workspaces too quickly. Please try again later." });
  },
});

// Transferring ownership (it checks the owner's password): 5 per 15 minutes per user.
export const transferOwnershipLimiter = rateLimit({
  windowMs: WINDOW_MS,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => envConfig.isTest,
  keyGenerator: (req) => `user:${req.user?.id ?? 0}`,
  handler: (_req, res) => {
    res.status(429).json({ message: "Too many attempts. Please wait a few minutes and try again." });
  },
});

export const forgotPasswordIpLimiter = resendLimiter();
export const forgotPasswordEmailLimiter = resendLimiter(byEmailHash);
