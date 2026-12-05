import { Router } from "express";
import { getCalendarEvents } from "../controllers/calendarController";
import { loadWorkspaceContext } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { calendarReadLimiter } from "../middlewares/rateLimitMiddleware";

// Mounted at /api/workspaces/:workspaceId. Any member (Personal workspaces too); the events are
// limited to the tasks and notes the caller can read (ACCESS_RULES.md, Calendar). Moving a task
// uses PATCH /tasks/:taskId with { dueDate }; creating uses POST /tasks and POST /notes.
export const calendarRoutes = Router({ mergeParams: true });

calendarRoutes.get("/calendar", requireAuth, loadWorkspaceContext, calendarReadLimiter, getCalendarEvents);
