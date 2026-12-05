// Date math for the calendar, on calendar days written YYYY-MM-DD. Pure functions with no time
// zone: every day is computed in UTC, so "2027-03-28" is the same day everywhere (daylight saving
// changes nothing). Weeks start on Monday. Tested in calendarDates.test.ts.

export type Day = string;
export type CalendarView = "month" | "week" | "day";
export type DayRange = { from: Day; to: Day };

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, "0");

export function toDay(year: number, month: number, date: number): Day {
  const d = new Date(Date.UTC(year, month - 1, date));
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function parseDay(day: Day): { year: number; month: number; date: number } {
  const [year, month, date] = day.split("-").map(Number);
  return { year, month, date };
}

export function isDay(value: unknown): value is Day {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const { year, month, date } = parseDay(value);
  return toDay(year, month, date) === value;
}

const time = (day: Day) => Date.parse(`${day}T00:00:00Z`);

// The user's today, from their own clock.
export function localToday(now = new Date()): Day {
  return toDay(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

export function addDays(day: Day, days: number): Day {
  const { year, month, date } = parseDay(day);
  return toDay(year, month, date + days);
}

export const daysBetween = (from: Day, to: Day) => Math.round((time(to) - time(from)) / DAY_MS);

// The same day of another month, kept inside that month (Jan 31 + 1 month = Feb 28 or 29).
export function addMonths(day: Day, months: number): Day {
  const { year, month, date } = parseDay(day);
  const first = toDay(year, month + months, 1);
  const target = parseDay(first);
  return toDay(target.year, target.month, Math.min(date, daysInMonth(target.year, target.month)));
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

// 0 = Monday ... 6 = Sunday.
export function weekdayIndex(day: Day): number {
  return (new Date(time(day)).getUTCDay() + 6) % 7;
}

export const startOfWeek = (day: Day) => addDays(day, -weekdayIndex(day));
export const endOfWeek = (day: Day) => addDays(startOfWeek(day), 6);
export const startOfMonth = (day: Day) => {
  const { year, month } = parseDay(day);
  return toDay(year, month, 1);
};
export const endOfMonth = (day: Day) => {
  const { year, month } = parseDay(day);
  return toDay(year, month, daysInMonth(year, month));
};
export const sameMonth = (a: Day, b: Day) => a.slice(0, 7) === b.slice(0, 7);

// Every day from `from` to `to`, both included.
export function eachDay(from: Day, to: Day): Day[] {
  const days: Day[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

// The month grid: whole weeks (Monday to Sunday) from the week of the 1st to the week of the
// last day. 4 to 6 rows of 7 days; days of the neighbouring months fill the first and last rows.
export function monthGrid(day: Day): Day[][] {
  const days = eachDay(startOfWeek(startOfMonth(day)), endOfWeek(endOfMonth(day)));
  const weeks: Day[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

// The days a view shows around `day`.
export function visibleRange(view: CalendarView, day: Day): DayRange {
  if (view === "day") return { from: day, to: day };
  if (view === "week") return { from: startOfWeek(day), to: endOfWeek(day) };
  const weeks = monthGrid(day);
  return { from: weeks[0][0], to: weeks[weeks.length - 1][6] };
}

// What to load: the visible days plus one week before and after, so the next step is ready.
// At most 6 weeks + 2 = 56 days, under the server's 62-day limit.
export function fetchRange(view: CalendarView, day: Day): DayRange {
  const { from, to } = visibleRange(view, day);
  return { from: addDays(from, -7), to: addDays(to, 7) };
}

// Previous (-1) or next (+1) period.
export function step(view: CalendarView, day: Day, direction: -1 | 1): Day {
  if (view === "month") return addMonths(day, direction);
  return addDays(day, view === "week" ? 7 * direction : direction);
}

// Whether `inner` lies inside `outer`.
export const covers = (outer: DayRange, inner: DayRange) => outer.from <= inner.from && outer.to >= inner.to;
