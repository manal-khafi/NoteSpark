import { z } from "zod";
import { isCalendarDate } from "../utils/calendarDate";

// GET /api/workspaces/:workspaceId/dashboard. Both optional: the caller's own date, and their
// time zone offset in minutes (Date.getTimezoneOffset(), -840 to 840) for the per-day charts.
export const dashboardQuery = z.strictObject(
  {
    today: z.string({ error: "Invalid today date." }).refine(isCalendarDate, "Invalid today date.").optional(),
    tzOffset: z
      .string({ error: "Invalid tzOffset." })
      .regex(/^-?\d{1,3}$/, "Invalid tzOffset.")
      .transform(Number)
      .pipe(z.number().min(-840, "Invalid tzOffset.").max(840, "Invalid tzOffset."))
      .optional(),
  },
  { error: "Invalid request." },
);

export type DashboardQuery = z.infer<typeof dashboardQuery>;
