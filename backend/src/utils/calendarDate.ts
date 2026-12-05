// Calendar dates (YYYY-MM-DD, no time): task due dates, note dates and the calendar range.
// Stored as midnight UTC, so the date is the same whatever the time zone.

// A date that exists, between 2000 and 2100.
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 2000 && y <= 2100 && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
