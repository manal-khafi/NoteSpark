import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import type { Language } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { passwordChangedEmail, passwordResetEmail } from "../templates/emailTemplates";
import { HttpError } from "../utils/errorUtils";
import { SALT_ROUNDS } from "./authService";
import { sendEmail } from "./emailService";
import { hashToken } from "./emailVerificationService";
import { sendWelcomeEmailInBackground } from "./welcomeEmailService";
import { record as recordAudit } from "./auditService";

const TOKEN_BYTES = 32;
export const RESET_TOKEN_TTL_MS = 60 * 60 * 1000;

export const FORGOT_PASSWORD_MESSAGE = "If an account exists for this email, we have sent a reset link.";

const INVALID = "This reset link is invalid.";
const USED = "This reset link has already been used.";
const EXPIRED = "This reset link has expired.";
// 32 random bytes in base64url are 43 characters.
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

type Recipient = { email: string; firstName: string; preferredLanguage: Language | null };

// The account's saved language; the language sent with the request only when there is none.
function emailLanguage(user: Recipient, requested?: Language): Language {
  return user.preferredLanguage ?? requested ?? "en";
}

// Replaces any unused reset tokens for this user with a new one. Only the hash is stored.
async function issueResetToken(userId: number): Promise<string> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  await prisma.$transaction([
    prisma.passwordResetToken.deleteMany({ where: { userId, usedAt: null } }),
    prisma.passwordResetToken.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS),
      },
    }),
  ]);
  return token;
}

function resetLink(token: string): string {
  const url = new URL("/reset-password", envConfig.frontendUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

// Sends to any active account, verified or not, with or without a password (a Google-only
// account can set a first password this way). Deactivated and unknown accounts get nothing.
// The caller does not wait for it, so the response is the same, and takes about as long, in
// every case.
export async function requestPasswordReset(email: string, language?: Language): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      firstName: true,
      preferredLanguage: true,
      isActive: true,
    },
  });
  if (!user || !user.isActive) return;

  const token = await issueResetToken(user.id);
  const { subject, html, text } = passwordResetEmail(
    emailLanguage(user, language),
    user.firstName,
    resetLink(token),
  );
  await sendEmail(user.email, subject, html, text);
}

// Never throws, and logs no details (no address, token or link).
export function requestPasswordResetInBackground(email: string, language?: Language): Promise<void> {
  return requestPasswordReset(email, language).catch((error: unknown) => {
    console.error("Password reset email could not be sent:", error instanceof Error ? error.name : typeof error);
  });
}

// Sets the new password and uses up the token. Does not start a session; every session issued
// before this stops working, because the session token carries a password version.
export async function resetPasswordWithToken(token: string, password: string): Promise<void> {
  if (!TOKEN_FORMAT.test(token)) throw new HttpError(400, INVALID, "TOKEN_INVALID");
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, expiresAt: true, usedAt: true, user: { select: { isActive: true } } },
  });
  // A deactivated account cannot reset; it gets the same answer as an unknown link.
  if (!record || !record.user.isActive) throw new HttpError(400, INVALID, "TOKEN_INVALID");
  if (record.usedAt) throw new HttpError(400, USED, "TOKEN_USED");
  if (record.expiresAt.getTime() <= Date.now()) throw new HttpError(400, EXPIRED, "TOKEN_EXPIRED");

  const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
  const now = new Date();
  const { user, newlyVerified } = await prisma.$transaction(async (tx) => {
    // Only one request can claim the token, even if the form is sent twice at once.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) throw new HttpError(400, USED, "TOKEN_USED");
    // Any other unused link for this account stops working.
    await tx.passwordResetToken.deleteMany({
      where: { userId: record.userId, usedAt: null },
    });
    // Opening the emailed link proves the user owns the address.
    const verified = await tx.user.updateMany({
      where: { id: record.userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: now },
    });
    if (verified.count === 1) {
      await tx.emailVerificationToken.deleteMany({ where: { userId: record.userId, usedAt: null } });
    }
    // googleId is left as it is, so a Google-only account can now use both methods.
    const updated = await tx.user.update({
      where: { id: record.userId },
      data: { passwordHash },
      select: { email: true, firstName: true, preferredLanguage: true },
    });
    await recordAudit(
      { actorId: record.userId, action: "PASSWORD_RESET", entityType: "user", entityId: record.userId },
      tx,
    );
    if (verified.count === 1) {
      await recordAudit(
        {
          actorId: record.userId,
          action: "EMAIL_VERIFIED",
          entityType: "user",
          entityId: record.userId,
          metadata: { method: "passwordReset" },
        },
        tx,
      );
    }
    return { user: updated, newlyVerified: verified.count === 1 };
  });
  void sendPasswordChangedEmailInBackground(user);
  // Only when this reset moved emailVerifiedAt from null to set, like the other verification paths.
  if (newlyVerified) void sendWelcomeEmailInBackground(user);
}

// Sent after a successful reset. Never throws; a failure is logged without any details.
export function sendPasswordChangedEmailInBackground(user: Recipient): Promise<void> {
  return (async () => {
    // /login, like the welcome email: "/" is the landing page for visitors without a session.
    const appUrl = new URL("/login", envConfig.frontendUrl).toString();
    const { subject, html, text } = passwordChangedEmail(emailLanguage(user), user.firstName, appUrl);
    await sendEmail(user.email, subject, html, text);
  })().catch((error: unknown) => {
    console.error("Password changed email could not be sent:", error instanceof Error ? error.name : typeof error);
  });
}
