import type { TaskRepeat } from "@prisma/client";
import { isCalendarDate } from "./calendarDate";

// The dates of a repeating task. Calendar dates only (YYYY-MM-DD, calculated in UTC): no time of
// day, so neither time zones nor clock changes move them.

const DAY_MS = 24 * 60 * 60 * 1000;
const parts = (date: string) => date.split("-").map(Number) as [number, number, number];
const text = (time: number) => new Date(time).toISOString().slice(0, 10);

export const dayOfMonth = (date: string) => parts(date)[2];

// The asked-for day in a month (0 = January, 12 = next January), or its last day in a shorter month.
const inMonth = (year: number, month: number, day: number) =>
  text(Date.UTC(year, month, Math.min(day, new Date(Date.UTC(year, month + 1, 0)).getUTCDate())));

// The first date of the schedule that is after the due date and not before today: finishing early
// keeps the schedule, finishing late skips the dates that were missed. null after the year 2100,
// the last one a due date can have.
export function nextRepeatDate(due: string, repeat: TaskRepeat, repeatDay: number | null, today: string): string | null {
  const [year, month, day] = parts(due);
  const nth = (n: number) =>
    repeat === "monthly"
      ? inMonth(year, month - 1 + n, repeatDay ?? day)
      : text(Date.UTC(year, month - 1, day) + n * (repeat === "weekly" ? 7 : 1) * DAY_MS);
  // Straight to just before today, then one step at a time.
  const late = (Date.parse(today) - Date.parse(due)) / DAY_MS;
  let n = Math.max(1, Math.floor(late / { daily: 1, weekly: 7, monthly: 31 }[repeat]));
  while (nth(n) < today) n += 1;
  return isCalendarDate(nth(n)) ? nth(n) : null;
}

// Whether a monthly task due on this date is on its asked-for day (or the last one of a shorter month).
export const isOnRepeatDay = (due: string, repeatDay: number) => {
  const [year, month] = parts(due);
  return inMonth(year, month - 1, repeatDay) === due;
};
