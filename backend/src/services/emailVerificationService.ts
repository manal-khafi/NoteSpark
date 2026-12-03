import { createHash, randomBytes } from "node:crypto";
import type { Language } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { verificationEmail } from "../templates/emailTemplates";
import { HttpError } from "../utils/errorUtils";
import { sendEmail } from "./emailService";
import { sendWelcomeEmailInBackground } from "./welcomeEmailService";
import { record as recordAudit } from "./auditService";

const TOKEN_BYTES = 32;
export const VERIFICATION_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

export const RESEND_MESSAGE =
  "If an account needs verification, we’ve sent a new link to that email address.";

type VerificationRecipient = {
  id: number;
  email: string;
  firstName: string;
  preferredLanguage: Language;
};

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

// Replaces any unused tokens for this user with a new one. Only the hash is stored.
async function issueToken(userId: number): Promise<string> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  await prisma.$transaction([
    prisma.emailVerificationToken.deleteMany({ where: { userId, usedAt: null } }),
    prisma.emailVerificationToken.create({
      data: {
        userId,
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + VERIFICATION_TOKEN_TTL_MS),
      },
    }),
  ]);
  return token;
}

function verificationLink(token: string): string {
  const url = new URL("/verify-email", envConfig.frontendUrl);
  url.searchParams.set("token", token);
  return url.toString();
}

// Creates a token and emails the link. A delivery failure is logged without any details
// (no address, token or link); the user can ask for another email.
export async function sendVerificationEmail(user: VerificationRecipient): Promise<void> {
  const token = await issueToken(user.id);
  const { subject, html, text } = verificationEmail(
    user.preferredLanguage,
    user.firstName,
    verificationLink(token),
  );
  try {
    await sendEmail(user.email, subject, html, text);
  } catch (error) {
    console.error("Verification email could not be sent:", error instanceof Error ? error.name : typeof error);
  }
}

export async function verifyEmailToken(token: string): Promise<void> {
  const record = await prisma.emailVerificationToken.findUnique({
    where: { tokenHash: hashToken(token) },
    select: { id: true, userId: true, expiresAt: true, usedAt: true },
  });
  if (!record) {
    throw new HttpError(400, "This verification link is invalid.", "TOKEN_INVALID");
  }
  if (record.usedAt) {
    throw new HttpError(400, "This verification link has already been used.", "TOKEN_USED");
  }
  if (record.expiresAt.getTime() <= Date.now()) {
    throw new HttpError(400, "This verification link has expired.", "TOKEN_EXPIRED");
  }

  const now = new Date();
  const newlyVerified = await prisma.$transaction(async (tx) => {
    // Only one request can claim the token, even if the link is opened twice at once.
    const claimed = await tx.emailVerificationToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: now },
    });
    if (claimed.count !== 1) {
      throw new HttpError(400, "This verification link has already been used.", "TOKEN_USED");
    }
    const verified = await tx.user.updateMany({
      where: { id: record.userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: now },
    });
    // Only when emailVerifiedAt went from null to set (not if Google verified it meanwhile).
    if (verified.count !== 1) return null;
    await recordAudit(
      { actorId: record.userId, action: "EMAIL_VERIFIED", entityType: "user", entityId: record.userId, metadata: { method: "link" } },
      tx,
    );
    return tx.user.findUnique({
      where: { id: record.userId },
      select: { email: true, firstName: true, preferredLanguage: true },
    });
  });
  if (newlyVerified) void sendWelcomeEmailInBackground(newlyVerified);
}

// Only sends when the account exists, is active and is not verified yet. The caller does not
// wait for it, so the response is the same, and takes about as long, in every case.
export async function resendVerification(email: string): Promise<void> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      email: true,
      firstName: true,
      preferredLanguage: true,
      emailVerifiedAt: true,
      isActive: true,
    },
  });
  if (!user || user.emailVerifiedAt || !user.isActive) return;
  await sendVerificationEmail(user);
}

export function resendVerificationInBackground(email: string): Promise<void> {
  return resendVerification(email).catch((error: unknown) => {
    console.error("Verification resend failed:", error instanceof Error ? error.name : typeof error);
  });
}
