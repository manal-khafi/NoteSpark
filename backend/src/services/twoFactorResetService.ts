import { randomBytes } from "node:crypto";
import { prisma } from "../lib/prismaClient";
import type { ResetStatus } from "../types/twoFactorTypes";
import { HttpError } from "../utils/errorUtils";
import { record } from "./auditService";
import { hashToken } from "./emailVerificationService";
import { DAY_MS, RESET_WAIT_MS, dueReminder, resetStatus } from "./twoFactorResetState";
import { cancelRunningReset, isTwoFactorOn, removeTwoFactor, sendTwoFactorEmail } from "./twoFactorService";

// For someone who lost both their phone and their recovery codes. After the password or Google
// step they ask for an email; its link starts a 7-day wait, with two reminders. Every email but
// the first has a cancel link, and any right code cancels it too. See TWO_FACTOR.md.

export const LINK_TTL_MS = 60 * 60 * 1000;
export const MAX_LINKS_PER_DAY = 3;
export const LINK_PAUSE_MS = 5 * 60 * 1000;

export const LINK_LIMIT = "We already sent you a link. Check your inbox and spam folder, or try again later.";
export const LINK_INVALID = "This link is no longer valid.";
export const EMAIL_FAILED = "We couldn’t send the email. Please try again later.";
export const NOT_READY = "The reset isn’t ready yet.";

const newToken = () => randomBytes(32).toString("base64url");
const startPath = (token: string) => `/two-factor-reset?token=${token}`;
const cancelPath = (token: string) => `/two-factor-cancel?token=${token}`;

export async function getResetStatus(userId: number): Promise<ResetStatus> {
  return resetStatus(await prisma.twoFactorReset.findUnique({ where: { userId } }));
}

// Emails the link that starts the wait. While a reset is running it sends nothing and answers
// with the same date: asking again never restarts or shortens it.
export async function requestReset(userId: number): Promise<{ sent: boolean; reset: ResetStatus }> {
  const token = newToken();
  const running = await prisma.$transaction(async (tx) => {
    // Also makes simultaneous requests wait for each other.
    await tx.$queryRaw`SELECT user_id FROM two_factor WHERE user_id = ${userId} FOR UPDATE`;
    const row = await tx.twoFactorReset.findUnique({ where: { userId } });
    const status = resetStatus(row);
    if (status.state !== "none") return status;

    const now = new Date();
    const sameDay = !!row?.linksWindowStart && now.getTime() - row.linksWindowStart.getTime() < DAY_MS;
    const tooSoon = !!row?.lastLinkSentAt && now.getTime() - row.lastLinkSentAt.getTime() < LINK_PAUSE_MS;
    if (tooSoon || (sameDay && row.linksSent >= MAX_LINKS_PER_DAY)) {
      throw new HttpError(429, LINK_LIMIT, "TWO_FACTOR_RESET_LIMIT");
    }
    const data = {
      linkTokenHash: hashToken(token),
      linkExpiresAt: new Date(now.getTime() + LINK_TTL_MS),
      linksSent: sameDay ? row.linksSent + 1 : 1,
      linksWindowStart: sameDay ? row.linksWindowStart : now,
      lastLinkSentAt: now,
    };
    await tx.twoFactorReset.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return null;
  });
  if (running) return { sent: false, reset: running };
  if (!(await sendTwoFactorEmail(userId, "resetRequested", { path: startPath(token) }))) {
    throw new HttpError(503, EMAIL_FAILED, "EMAIL_FAILED");
  }
  return { sent: true, reset: { state: "none" } };
}

// The emailed link: starts the 7 days.
export async function startReset(token: string): Promise<{ availableAt: Date }> {
  const linkTokenHash = hashToken(token);
  const cancelToken = newToken();
  const now = new Date();
  const availableAt = new Date(now.getTime() + RESET_WAIT_MS);
  const userId = await prisma.$transaction(async (tx) => {
    const row = await tx.twoFactorReset.findUnique({ where: { linkTokenHash } });
    if (!row || !(await isTwoFactorOn(row.userId, tx)) || resetStatus(row).state !== "none") {
      throw new HttpError(400, LINK_INVALID, "TOKEN_INVALID");
    }
    // The link works once, even if the button is pressed twice at the same moment.
    const started = await tx.twoFactorReset.updateMany({
      where: { userId: row.userId, linkTokenHash, linkExpiresAt: { gt: now } },
      data: {
        linkTokenHash: null,
        linkExpiresAt: null,
        startedAt: now,
        availableAt,
        halfwayReminderSentAt: null,
        finalReminderSentAt: null,
        cancelTokenHashes: [hashToken(cancelToken)],
      },
    });
    if (started.count !== 1) throw new HttpError(400, LINK_INVALID, "TOKEN_INVALID");
    await record(
      { actorId: row.userId, action: "TWO_FACTOR_RESET_STARTED", entityType: "user", entityId: row.userId },
      tx,
    );
    return row.userId;
  });
  void sendTwoFactorEmail(userId, "resetStarted", { path: cancelPath(cancelToken), date: availableAt });
  return { availableAt };
}

// A cancel link from any of the emails; no login needed.
export async function cancelResetWithToken(token: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const row = await tx.twoFactorReset.findFirst({ where: { cancelTokenHashes: { has: hashToken(token) } } });
    if (!row || !(await cancelRunningReset(tx, row.userId))) throw new HttpError(400, LINK_INVALID, "TOKEN_INVALID");
  });
}

// From Settings, on a device that is still logged in.
export async function cancelReset(userId: number): Promise<void> {
  await prisma.$transaction((tx) => cancelRunningReset(tx, userId));
}

// After the wait: turns two-factor off. Called with the first sign-in step already checked.
export async function completeReset(userId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // A cancellation at the same moment waits, or wins.
    await tx.$queryRaw`SELECT user_id FROM two_factor_resets WHERE user_id = ${userId} FOR UPDATE`;
    const row = await tx.twoFactorReset.findUnique({ where: { userId } });
    if (resetStatus(row).state !== "ready") throw new HttpError(409, NOT_READY, "TWO_FACTOR_RESET_NOT_READY");
    await removeTwoFactor(tx, userId);
    await record({ actorId: userId, action: "TWO_FACTOR_RESET", entityType: "user", entityId: userId }, tx);
  });
  void sendTwoFactorEmail(userId, "disabled");
}

// ---------------------------------------------------------------------------
// Reminders

// Marked as sent only once the email provider accepted it; otherwise the next run tries again.
// Until the last one is sent, the reset can't finish.
export async function sendResetReminders(onlyUserIds?: number[]): Promise<void> {
  const rows = await prisma.twoFactorReset.findMany({
    where: {
      startedAt: { not: null },
      finalReminderSentAt: null,
      user: { deletedAt: null, twoFactor: { enabledAt: { not: null } } },
      ...(onlyUserIds ? { userId: { in: onlyUserIds } } : {}),
    },
  });
  for (const row of rows) {
    const due = dueReminder(row);
    if (!due) continue;
    const same = { userId: row.userId, startedAt: row.startedAt };
    const token = newToken();
    // The link must work as soon as the email arrives.
    const added = await prisma.twoFactorReset.updateMany({
      where: same,
      data: { cancelTokenHashes: { push: hashToken(token) } },
    });
    if (added.count !== 1) continue; // cancelled meanwhile
    const date = resetStatus({ ...row, finalReminderSentAt: due === "final" ? new Date() : null });
    const sent = await sendTwoFactorEmail(row.userId, due === "final" ? "resetFinalReminder" : "resetReminder", {
      path: cancelPath(token),
      date: due === "final" && date.state !== "none" ? date.availableAt : (row.availableAt ?? undefined),
    });
    await prisma.twoFactorReset.updateMany({
      where: same,
      data: sent
        ? { [due === "final" ? "finalReminderSentAt" : "halfwayReminderSentAt"]: new Date() }
        : { cancelTokenHashes: row.cancelTokenHashes },
    });
  }
}

// Once at startup and then every hour. unref() lets the process exit.
export function scheduleResetReminders(): NodeJS.Timeout {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      await sendResetReminders();
    } catch (error) {
      console.error("Two-factor reset reminders failed:", error instanceof Error ? error.name : typeof error);
    }
    running = false;
  };
  void run();
  const timer = setInterval(() => void run(), 60 * 60 * 1000);
  timer.unref();
  return timer;
}
