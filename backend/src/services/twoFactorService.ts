import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { twoFactorEmails, type TwoFactorEmailKind } from "../templates/twoFactorEmails";
import type { PendingSignIn, TwoFactorStatus } from "../types/twoFactorTypes";
import { HttpError } from "../utils/errorUtils";
import { open, seal } from "../utils/secretBox";
import { base32, matchingSteps, newSecret, otpauthUri } from "../utils/totp";
import { record } from "./auditService";
import { sendEmail } from "./emailService";
import { hashToken } from "./emailVerificationService";
import { resetStatus } from "./twoFactorResetState";

// Two-factor authentication: the authenticator secret, codes and recovery codes. The 7-day
// reset is in twoFactorResetService.ts. See TWO_FACTOR.md.

type Tx = Prisma.TransactionClient;

const MINUTE_MS = 60_000;
export const SETUP_TTL_MS = 15 * MINUTE_MS;
export const RECOVERY_CODE_COUNT = 10;
export const MAX_WRONG_CODES = 5;
export const LOCK_MS = 15 * MINUTE_MS;
export const MAX_WRONG_CODES_PER_DAY = 20;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const CODE_INVALID = "That code isn’t right. Check your authenticator app and try again.";
export const CODE_REUSED = "That code was already used. Wait for the next one.";
export const CODE_REQUIRED = "Enter a code from your authenticator app, or a recovery code.";
export const LOCKED = "Too many wrong codes. Wait a while, or use a recovery code.";
export const APP_CODES_UNAVAILABLE = "App codes can’t be checked right now. Use a recovery code.";
export const UNAVAILABLE = "Two-factor authentication isn’t available right now.";
export const ALREADY_ON = "Two-factor authentication is already on.";
export const NOT_ON = "Two-factor authentication is not on.";
export const SETUP_EXPIRED = "This setup has expired. Please start again.";

// Thrown by the sign-in steps when the account needs a code first; the controller answers it.
export class TwoFactorRequired extends Error {
  constructor(readonly pending: PendingSignIn) {
    super("Two-factor code required.");
    this.name = "TwoFactorRequired";
  }
}

export async function isTwoFactorOn(userId: number, db: Tx = prisma): Promise<boolean> {
  return (await db.twoFactor.count({ where: { userId, enabledAt: { not: null } } })) === 1;
}

// Never throws; a failure is logged without an address, link or code.
export async function sendTwoFactorEmail(
  userId: number,
  kind: TwoFactorEmailKind,
  options: { path?: string; date?: Date } = {},
): Promise<boolean> {
  try {
    const user = await prisma.user.findFirst({
      where: { id: userId, deletedAt: null },
      select: { email: true, firstName: true, preferredLanguage: true },
    });
    if (!user) return false;
    const url = new URL(options.path ?? "/login", envConfig.frontendUrl).toString();
    const { subject, html, text } = twoFactorEmails[kind](user.preferredLanguage, user.firstName, url, options.date);
    await sendEmail(user.email, subject, html, text);
    return true;
  } catch (error) {
    console.error("Two-factor email could not be sent:", error instanceof Error ? error.name : typeof error);
    return false;
  }
}

// ---------------------------------------------------------------------------
// Recovery codes: 80 random bits each, so a plain hash can't be guessed back.

const newRecoveryCode = () => (base32(randomBytes(10)).match(/.{4}/g) ?? []).join("-");
const clean = (code: string) => code.replace(/[\s-]/g, "").toUpperCase();
const isRecoveryCode = (code: string) => /^[A-Z2-7]{16}$/.test(code);

async function replaceRecoveryCodes(tx: Tx, userId: number): Promise<string[]> {
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, newRecoveryCode);
  await tx.twoFactorRecoveryCode.deleteMany({ where: { userId } });
  await tx.twoFactorRecoveryCode.createMany({
    data: codes.map((code) => ({ userId, codeHash: hashToken(clean(code)) })),
  });
  return codes;
}

// ---------------------------------------------------------------------------
// Checking a code

type Outcome = "ok" | "recovery" | "invalid" | "reused" | "unavailable" | { lockedUntil: Date };

async function check(tx: Tx, userId: number, code: string): Promise<Outcome> {
  // One check at a time per account: a code can't be used twice at the same moment, and every
  // wrong one is counted.
  await tx.$queryRaw`SELECT user_id FROM two_factor WHERE user_id = ${userId} FOR UPDATE`;
  const row = await tx.twoFactor.findUnique({ where: { userId } });
  if (!row?.enabledAt) throw new HttpError(409, NOT_ON, "TWO_FACTOR_OFF");
  const now = new Date();

  // Recovery codes work even while app codes are locked: they can't be guessed, and someone who
  // only knows the password must not be able to lock the owner out.
  if (isRecoveryCode(code)) {
    const used = await tx.twoFactorRecoveryCode.updateMany({
      where: { userId, codeHash: hashToken(code), usedAt: null },
      data: { usedAt: now },
    });
    if (used.count === 1) {
      await tx.twoFactor.update({ where: { userId }, data: { failedAttempts: 0, lockedUntil: null } });
      await record({ actorId: userId, action: "RECOVERY_CODE_USED", entityType: "user", entityId: userId }, tx);
      return "recovery";
    }
  }

  const windowEnd = row.dailyWindowStart ? new Date(row.dailyWindowStart.getTime() + DAY_MS) : null;
  const windowOpen = windowEnd !== null && windowEnd > now;
  if (windowOpen && row.dailyFailedAttempts >= MAX_WRONG_CODES_PER_DAY) return { lockedUntil: windowEnd };
  if (row.lockedUntil && row.lockedUntil > now) return { lockedUntil: row.lockedUntil };

  if (/^\d{6}$/.test(code)) {
    let secret: string;
    try {
      const key = envConfig.twoFactorKey;
      if (!key) return "unavailable";
      secret = open(row.secretEncrypted, userId, key);
    } catch {
      // The key changed. Refused, never let through.
      return "unavailable";
    }
    const steps = matchingSteps(secret, code, now.getTime());
    const step = steps.find((candidate) => candidate > (row.lastUsedStep ?? 0));
    if (step !== undefined) {
      await tx.twoFactor.update({ where: { userId }, data: { lastUsedStep: step, failedAttempts: 0, lockedUntil: null } });
      return "ok";
    }
    if (steps.length) return "reused";
  }

  const failed = row.failedAttempts + 1;
  const locks = failed >= MAX_WRONG_CODES;
  await tx.twoFactor.update({
    where: { userId },
    data: {
      failedAttempts: locks ? 0 : failed,
      lockedUntil: locks ? new Date(now.getTime() + LOCK_MS) : null,
      dailyFailedAttempts: windowOpen ? row.dailyFailedAttempts + 1 : 1,
      ...(windowOpen ? {} : { dailyWindowStart: now }),
    },
  });
  return "invalid";
}

// Accepts an app code or a recovery code, once, or throws. A right code also cancels a running
// reset: whoever has one doesn't need it.
export async function useCode(userId: number, input: string | undefined): Promise<void> {
  const code = clean(input ?? "");
  if (!code) throw new HttpError(400, CODE_REQUIRED, "TWO_FACTOR_CODE_REQUIRED");
  // Saved before anything is thrown, so a wrong code is always counted.
  const outcome = await prisma.$transaction(async (tx) => {
    const result = await check(tx, userId, code);
    if (result === "ok" || result === "recovery") await cancelRunningReset(tx, userId);
    return result;
  });
  if (outcome === "recovery") void sendTwoFactorEmail(userId, "recoveryCodeUsed");
  if (outcome === "ok" || outcome === "recovery") return;
  if (outcome === "invalid") throw new HttpError(400, CODE_INVALID, "TWO_FACTOR_CODE_INVALID");
  if (outcome === "reused") throw new HttpError(400, CODE_REUSED, "TWO_FACTOR_CODE_REUSED");
  if (outcome === "unavailable") throw new HttpError(503, APP_CODES_UNAVAILABLE, "TWO_FACTOR_UNAVAILABLE");
  throw new HttpError(429, LOCKED, "TWO_FACTOR_LOCKED", { lockedUntil: outcome.lockedUntil });
}

// The row stays, so the limit on reset emails still counts. True if one was running.
export async function cancelRunningReset(tx: Tx, userId: number): Promise<boolean> {
  const cancelled = await tx.twoFactorReset.updateMany({
    where: { userId, startedAt: { not: null } },
    data: {
      startedAt: null,
      availableAt: null,
      halfwayReminderSentAt: null,
      finalReminderSentAt: null,
      cancelTokenHashes: [],
    },
  });
  // A link that was not opened yet stops working too.
  await tx.twoFactorReset.updateMany({ where: { userId }, data: { linkTokenHash: null, linkExpiresAt: null } });
  if (cancelled.count === 1) {
    await record({ actorId: userId, action: "TWO_FACTOR_RESET_CANCELLED", entityType: "user", entityId: userId }, tx);
  }
  return cancelled.count === 1;
}

// ---------------------------------------------------------------------------
// Settings. The controller confirms the identity first (identityService.ts).

export async function getStatus(userId: number): Promise<TwoFactorStatus> {
  const [row, recoveryCodesLeft, reset] = await Promise.all([
    prisma.twoFactor.findUnique({ where: { userId }, select: { enabledAt: true } }),
    prisma.twoFactorRecoveryCode.count({ where: { userId, usedAt: null } }),
    prisma.twoFactorReset.findUnique({ where: { userId } }),
  ]);
  return {
    enabled: !!row?.enabledAt,
    enabledAt: row?.enabledAt ?? null,
    recoveryCodesLeft,
    available: envConfig.twoFactorKey !== null,
    reset: resetStatus(reset),
  };
}

// A new secret, not in use until a code from it is entered. Starting again replaces it.
export async function startSetup(userId: number): Promise<{ secret: string; uri: string }> {
  const key = envConfig.twoFactorKey;
  if (!key) throw new HttpError(503, UNAVAILABLE, "TWO_FACTOR_UNAVAILABLE");
  const { email } = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
  const secret = newSecret();
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    if (await isTwoFactorOn(userId, tx)) throw new HttpError(409, ALREADY_ON, "TWO_FACTOR_ON");
    await tx.twoFactor.deleteMany({ where: { userId } });
    await tx.twoFactor.create({ data: { userId, secretEncrypted: seal(secret, userId, key) } });
  });
  return { secret, uri: otpauthUri(secret, email) };
}

// Turns it on and returns the recovery codes, the only time they are readable. Every other
// session ends (see sessionVersion in authService).
export async function enable(userId: number, input: string): Promise<string[]> {
  const key = envConfig.twoFactorKey;
  if (!key) throw new HttpError(503, UNAVAILABLE, "TWO_FACTOR_UNAVAILABLE");
  const row = await prisma.twoFactor.findUnique({ where: { userId } });
  if (row?.enabledAt) throw new HttpError(409, ALREADY_ON, "TWO_FACTOR_ON");
  if (!row || Date.now() - row.createdAt.getTime() > SETUP_TTL_MS) {
    throw new HttpError(409, SETUP_EXPIRED, "TWO_FACTOR_SETUP_EXPIRED");
  }
  const [step] = matchingSteps(open(row.secretEncrypted, userId, key), clean(input));
  if (step === undefined) throw new HttpError(400, CODE_INVALID, "TWO_FACTOR_CODE_INVALID");
  const codes = await prisma.$transaction(async (tx) => {
    // Only the secret that was just checked, and only once.
    const enabled = await tx.twoFactor.updateMany({
      where: { userId, enabledAt: null, secretEncrypted: row.secretEncrypted },
      data: { enabledAt: new Date(), lastUsedStep: step },
    });
    if (enabled.count !== 1) throw new HttpError(409, SETUP_EXPIRED, "TWO_FACTOR_SETUP_EXPIRED");
    await record({ actorId: userId, action: "TWO_FACTOR_ENABLED", entityType: "user", entityId: userId }, tx);
    return replaceRecoveryCodes(tx, userId);
  });
  void sendTwoFactorEmail(userId, "enabled");
  return codes;
}

// Removes the secret, the recovery codes and any reset request.
export async function removeTwoFactor(tx: Tx, userId: number): Promise<number> {
  await tx.twoFactorRecoveryCode.deleteMany({ where: { userId } });
  await tx.twoFactorReset.deleteMany({ where: { userId } });
  return (await tx.twoFactor.deleteMany({ where: { userId } })).count;
}

export async function disable(userId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    if (!(await removeTwoFactor(tx, userId))) throw new HttpError(409, NOT_ON, "TWO_FACTOR_OFF");
    await record({ actorId: userId, action: "TWO_FACTOR_DISABLED", entityType: "user", entityId: userId }, tx);
  });
  void sendTwoFactorEmail(userId, "disabled");
}

export async function regenerateRecoveryCodes(userId: number): Promise<string[]> {
  const codes = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT user_id FROM two_factor WHERE user_id = ${userId} FOR UPDATE`;
    if (!(await isTwoFactorOn(userId, tx))) throw new HttpError(409, NOT_ON, "TWO_FACTOR_OFF");
    await record({ actorId: userId, action: "RECOVERY_CODES_REPLACED", entityType: "user", entityId: userId }, tx);
    return replaceRecoveryCodes(tx, userId);
  });
  void sendTwoFactorEmail(userId, "recoveryCodesReplaced");
  return codes;
}

// At startup: warns when accounts use two-factor but the key is missing or is not the one their
// secrets were encrypted with. Says nothing about the key itself.
export async function twoFactorKeyWarning(): Promise<string | null> {
  const row = await prisma.twoFactor.findFirst({
    where: { enabledAt: { not: null } },
    orderBy: { enabledAt: "desc" },
    select: { userId: true, secretEncrypted: true },
  });
  if (!row) return null;
  const key = envConfig.twoFactorKey;
  if (!key) return "TWO_FACTOR_KEY is missing, but accounts use two-factor authentication: only their recovery codes work.";
  try {
    open(row.secretEncrypted, row.userId, key);
    return null;
  } catch {
    return "TWO_FACTOR_KEY is not the key the stored secrets were encrypted with: app codes won't work. Put the previous key back.";
  }
}
