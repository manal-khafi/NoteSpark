import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addDays,
  addMonths,
  covers,
  daysBetween,
  daysInMonth,
  eachDay,
  endOfWeek,
  fetchRange,
  isDay,
  monthGrid,
  startOfWeek,
  step,
  visibleRange,
  weekdayIndex,
} from "./calendarDates.ts";

// Run with: npm test (node --test, also inside the frontend container).

test("weeks start on Monday", () => {
  assert.equal(weekdayIndex("2026-12-07"), 0); // Monday
  assert.equal(weekdayIndex("2026-12-13"), 6); // Sunday
  assert.equal(startOfWeek("2026-12-13"), "2026-12-07");
  assert.equal(startOfWeek("2026-12-07"), "2026-12-07");
  assert.equal(endOfWeek("2026-12-07"), "2026-12-13");
});

test("month grids for months starting on each weekday", () => {
  // The 1st of these months falls on Monday, Tuesday, ... Sunday.
  const months = ["2027-03-01", "2026-12-01", "2027-09-01", "2027-04-01", "2027-01-01", "2027-05-01", "2026-11-01"];
  months.forEach((first, weekday) => {
    assert.equal(weekdayIndex(first), weekday, first);
    const weeks = monthGrid(first);
    assert.ok(weeks.every((week) => week.length === 7));
    assert.equal(weeks[0][weekday], first, "the 1st is in its weekday column");
    assert.equal(weekdayIndex(weeks[0][0]), 0, "rows start on Monday");
    const days = weeks.flat();
    assert.deepEqual(days, eachDay(days[0], days[days.length - 1]), "consecutive days");
    const month = first.slice(0, 7);
    assert.equal(days.filter((d) => d.startsWith(month)).length, daysInMonth(Number(first.slice(0, 4)), Number(first.slice(5, 7))));
  });
});

test("5-week, 6-week and 4-week months", () => {
  assert.equal(monthGrid("2026-12-15").length, 5); // Tue 1st, 31 days
  assert.equal(monthGrid("2026-11-15").length, 6); // Sun 1st, 30 days
  assert.equal(monthGrid("2027-02-10").length, 4); // Mon 1st, 28 days
  const six = monthGrid("2026-11-15");
  assert.equal(six[0][0], "2026-10-26");
  assert.equal(six[5][6], "2026-12-06");
});

test("year boundaries", () => {
  const december = monthGrid("2026-12-01");
  assert.equal(december[december.length - 1][6], "2027-01-03");
  const january = monthGrid("2027-01-20");
  assert.equal(january[0][0], "2026-12-28");
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(addDays("2027-01-01", -1), "2026-12-31");
  assert.equal(step("month", "2026-12-05", 1), "2027-01-05");
  assert.equal(step("month", "2027-01-05", -1), "2026-12-05");
  assert.equal(step("week", "2026-12-30", 1), "2027-01-06");
  assert.deepEqual(visibleRange("week", "2027-01-01"), { from: "2026-12-28", to: "2027-01-03" });
});

test("leap February", () => {
  assert.equal(daysInMonth(2028, 2), 29);
  assert.equal(daysInMonth(2027, 2), 28);
  assert.equal(daysInMonth(2100, 2), 28);
  assert.equal(daysInMonth(2000, 2), 29);
  assert.ok(isDay("2028-02-29"));
  assert.ok(!isDay("2027-02-29"));
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
  assert.equal(addMonths("2028-01-31", 1), "2028-02-29");
  assert.equal(addMonths("2027-01-31", 1), "2027-02-28");
  assert.ok(monthGrid("2028-02-01").flat().includes("2028-02-29"));
});

test("ranges for each view", () => {
  assert.deepEqual(visibleRange("day", "2026-12-05"), { from: "2026-12-05", to: "2026-12-05" });
  assert.deepEqual(visibleRange("week", "2026-12-05"), { from: "2026-11-30", to: "2026-12-06" });
  assert.deepEqual(visibleRange("month", "2026-12-05"), { from: "2026-11-30", to: "2027-01-03" });
  assert.deepEqual(fetchRange("month", "2026-12-05"), { from: "2026-11-23", to: "2027-01-10" });
  assert.deepEqual(fetchRange("week", "2026-12-05"), { from: "2026-11-23", to: "2026-12-13" });
  assert.deepEqual(fetchRange("day", "2026-12-05"), { from: "2026-11-28", to: "2026-12-12" });
  // Never over the server's 62 days, even for a 6-week month.
  for (const day of ["2026-11-01", "2027-05-31", "2028-02-15"]) {
    const range = fetchRange("month", day);
    assert.ok(daysBetween(range.from, range.to) + 1 <= 62);
    assert.ok(covers(range, visibleRange("month", day)));
  }
  assert.equal(step("day", "2026-12-31", 1), "2027-01-01");
});
