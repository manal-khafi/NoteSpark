import { createHash } from "node:crypto";
import type { Request, RequestHandler } from "express";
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

// ---------------------------------------------------------------------------
// Invitations

const HOUR_MS = 60 * 60 * 1000;
const TOO_MANY_INVITATIONS = "You’ve sent a lot of invitations. Please wait a while and try again.";

// Invitation emails: 30 addresses per hour per user (each request is also capped at 10 by
// validation). Counts addresses rather than requests, so it runs after validation. Kept in
// memory per user id: no address is stored.
export const INVITE_EMAILS_PER_HOUR = 30;
const inviteLog = new Map<number, number[]>();
export const invitationEmailLimiter: RequestHandler = (req, res, next) => {
  if (envConfig.isTest) return next();
  const userId = req.user?.id ?? 0;
  const now = Date.now();
  const recent = (inviteLog.get(userId) ?? []).filter((t) => now - t < HOUR_MS);
  const count = Array.isArray(req.body?.emails) ? req.body.emails.length : 1;
  if (recent.length + count > INVITE_EMAILS_PER_HOUR) {
    inviteLog.set(userId, recent);
    res.status(429).json({ message: TOO_MANY_INVITATIONS });
    return;
  }
  inviteLog.set(userId, [...recent, ...Array<number>(count).fill(now)]);
  next();
};

// Resending one invitation: 3 per hour per invitation.
export const resendInvitationLimiter = rateLimit({
  windowMs: HOUR_MS,
  limit: 3,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => envConfig.isTest,
  keyGenerator: (req) => `invitation:${String(req.params.workspaceId)}:${String(req.params.invitationId)}`,
  handler: (_req, res) => {
    res.status(429).json({ message: "This invitation was resent several times. Please wait an hour and try again." });
  },
});

// The invitee's routes (preview, accept, decline): 30 per 15 minutes per IP.
function invitationTokenLimiter() {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit: 30,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: () => envConfig.isTest,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many attempts. Please wait a few minutes and try again." });
    },
  });
}
export const invitationPreviewLimiter = invitationTokenLimiter();
export const invitationResponseLimiter = invitationTokenLimiter();

// ---------------------------------------------------------------------------
// Settings and reactivation

// Off in tests, like every limiter, except for a request that asks for it with this header,
// so the tests can check these limits. Has no effect outside tests.
export const TEST_RATE_LIMIT_HEADER = "x-test-rate-limit";
const skipUnlessTested = (req: Request) => envConfig.isTest && req.get(TEST_RATE_LIMIT_HEADER) !== "on";

// Checks the current password: 5 per 15 minutes per user (after requireAuth).
function perUserPasswordLimiter(limit = 5) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: skipUnlessTested,
    keyGenerator: (req) => `user:${req.user?.id ?? 0}`,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many attempts. Please wait a few minutes and try again." });
    },
  });
}
export const changePasswordLimiter = perUserPasswordLimiter();
export const deactivateLimiter = perUserPasswordLimiter();
export const exportLimiter = perUserPasswordLimiter();
export const deleteAccountLimiter = perUserPasswordLimiter();
export const twoFactorSettingsLimiter = perUserPasswordLimiter(10);

// Reactivating an account: like login, 10 per 15 minutes per IP.
function reactivationLimiter(limit = 10) {
  return rateLimit({
    windowMs: WINDOW_MS,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: skipUnlessTested,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many attempts. Please wait a few minutes and try again." });
    },
  });
}
export const reactivateLimiter = reactivationLimiter();
export const googleReactivateLimiter = reactivationLimiter();
// The second sign-in step and the emailed links: per IP, on top of the limits per account kept in
// the database (twoFactorService.ts, twoFactorResetService.ts).
export const twoFactorSignInLimiter = reactivationLimiter(20);
export const twoFactorResetLimiter = reactivationLimiter(10);
export const twoFactorLinkLimiter = reactivationLimiter(20);

// ---------------------------------------------------------------------------
// Notifications (after requireAuth, so per user)

// The app polls the unread count every 30 seconds per open tab; 60 reads a minute leaves room
// for several tabs and opening the list.
// appliesTo: only requests it returns true for are counted (the others pass through).
function perUserMinuteLimiter(limit: number, appliesTo?: (req: Request) => boolean) {
  return rateLimit({
    windowMs: 60 * 1000,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    skip: (req) => skipUnlessTested(req) || (appliesTo ? !appliesTo(req) : false),
    keyGenerator: (req) => `user:${req.user?.id ?? 0}`,
    handler: (_req, res) => {
      res.status(429).json({ message: "Too many requests. Please wait a moment and try again." });
    },
  });
}
export const notificationReadLimiter = perUserMinuteLimiter(60);
export const notificationWriteLimiter = perUserMinuteLimiter(60);
// The Activity log and account activity: 60 reads a minute per user.
export const auditReadLimiter = perUserMinuteLimiter(60);
// Tags: 60 writes a minute per user (create, rename, recolor, delete, tags on a note).
export const tagWriteLimiter = perUserMinuteLimiter(60);
// Notes: 120 reads and 60 writes a minute per user. A search (GET /notes with q) counts in its
// own bucket instead, 30 a minute: it costs more than a plain list.
const isNoteSearch = (req: Request) => req.query.q !== undefined;
export const noteReadLimiter = perUserMinuteLimiter(120, (req) => !isNoteSearch(req));
export const noteSearchLimiter = perUserMinuteLimiter(30, isNoteSearch);
export const noteWriteLimiter = perUserMinuteLimiter(60);
// Tasks: 120 reads and 60 writes a minute per user.
export const taskReadLimiter = perUserMinuteLimiter(120);
export const taskWriteLimiter = perUserMinuteLimiter(60);
// Comments: 120 reads and 20 writes a minute per user (each write can notify people).
export const commentReadLimiter = perUserMinuteLimiter(120);
export const commentWriteLimiter = perUserMinuteLimiter(20);
// AI structuring: 15 requests a minute per user.
export const aiStructureLimiter = perUserMinuteLimiter(15);
// Tag suggestions: 10 a minute per user (their own count).
export const tagSuggestLimiter = perUserMinuteLimiter(10);
// Applying AI suggestions: 30 a minute per user. The AI status: 60 a minute per user.
export const aiApplyLimiter = perUserMinuteLimiter(30);
export const aiStatusLimiter = perUserMinuteLimiter(60);
// Calendar: 60 reads a minute per user (its own count).
export const calendarReadLimiter = perUserMinuteLimiter(60);
// Dashboard: 60 reads a minute per user (its own count).
export const dashboardReadLimiter = perUserMinuteLimiter(60);
// My day: 60 reads a minute per user (its own count).
export const myDayReadLimiter = perUserMinuteLimiter(60);

// GET /api/health/ai calls the AI service: 30 a minute per IP (the result is also cached 10 s).
export const healthAiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skip: () => envConfig.isTest,
  handler: (_req, res) => {
    res.status(429).json({ message: "Too many requests. Please wait a moment and try again." });
  },
});
