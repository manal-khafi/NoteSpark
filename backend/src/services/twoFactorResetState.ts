import type { TwoFactorReset } from "@prisma/client";
import type { ResetStatus } from "../types/twoFactorTypes";

// The dates of the 7-day reset, without any database access.
const HOUR_MS = 60 * 60 * 1000;
export const DAY_MS = 24 * HOUR_MS;
export const RESET_WAIT_MS = 7 * DAY_MS;
// The reset always comes at least this long after the last reminder was really sent.
export const NOTICE_MS = DAY_MS;
// An hour early, because the job runs every hour: the reset is then on time.
export const FINAL_REMINDER_BEFORE_MS = NOTICE_MS + HOUR_MS;
// Once usable, it must be used within this time, or everything starts again.
export const RESET_USABLE_MS = 7 * DAY_MS;

type Dates = Pick<TwoFactorReset, "startedAt" | "availableAt" | "finalReminderSentAt">;

export function resetStatus(row: Dates | null, now = Date.now()): ResetStatus {
  if (!row?.startedAt || !row.availableAt) return { state: "none" };
  // Not sent yet (email or the server was down): the wait gets longer, never shorter.
  const earliest = (row.finalReminderSentAt?.getTime() ?? now) + NOTICE_MS;
  const availableAt = new Date(Math.max(row.availableAt.getTime(), earliest));
  if (!row.finalReminderSentAt || availableAt.getTime() > now) return { state: "waiting", availableAt };
  return now < availableAt.getTime() + RESET_USABLE_MS ? { state: "ready", availableAt } : { state: "none" };
}

export function dueReminder(
  row: Dates & Pick<TwoFactorReset, "halfwayReminderSentAt">,
  now = Date.now(),
): "halfway" | "final" | null {
  if (!row.startedAt || !row.availableAt || row.finalReminderSentAt) return null;
  if (now >= row.availableAt.getTime() - FINAL_REMINDER_BEFORE_MS) return "final";
  const halfway = (row.startedAt.getTime() + row.availableAt.getTime()) / 2;
  return !row.halfwayReminderSentAt && now >= halfway ? "halfway" : null;
}
