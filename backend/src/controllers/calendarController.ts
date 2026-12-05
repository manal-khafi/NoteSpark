import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { getCalendar } from "../services/calendarService";
import { HttpError } from "../utils/errorUtils";
import { CALENDAR_RANGE_TOO_LARGE, calendarQuery } from "../validators/calendarValidator";

export async function getCalendarEvents(req: Request, res: Response) {
  const query = calendarQuery.safeParse(req.query);
  if (!query.success) {
    const message = query.error.issues[0]?.message ?? "Invalid request.";
    throw new HttpError(400, message, message === CALENDAR_RANGE_TOO_LARGE ? "CALENDAR_RANGE_TOO_LARGE" : undefined);
  }
  res.json(await getCalendar(workspaceAccessOf(req), query.data));
}
