import { z } from "zod";
import { MY_DAY_SECTIONS } from "../types/myDayTypes";
import { isCalendarDate } from "../utils/calendarDate";

// GET /api/my-day and /api/my-day/:section. today: the caller's own date, a real calendar date
// here; resolveToday then refuses anything more than a day from the server's date.
const today = z.string({ error: "Invalid today date." }).refine(isCalendarDate, "Invalid today date.").optional();

export const myDayQuery = z.strictObject({ today }, { error: "Invalid request." });
export const myDayMoreQuery = z.strictObject(
  { today, cursor: z.string({ error: "Invalid cursor." }).min(1, "Invalid cursor.").max(500, "Invalid cursor.") },
  { error: "Invalid request." },
);
export const myDaySection = z.enum(MY_DAY_SECTIONS, { error: "Unknown section." });
