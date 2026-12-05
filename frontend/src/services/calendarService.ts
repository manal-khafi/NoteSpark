import { api } from "./api";
import type { ApiError } from "./api";
import type { CalendarData, CalendarFilters } from "../types/calendarTypes";
import type { DayRange } from "../calendar/calendarDates";
import { localToday } from "../calendar/calendarDates";

// The calendar of a workspace: tasks and notes the server lets me read, for a range of days.
// Moving a task uses taskService.updateTask(..., { dueDate }); creating uses the task and note
// services. See backend/CALENDAR.md.

export const searchText = (q: string) => q.replace(/\s+/g, " ").trim();
export const CALENDAR_SEARCH_MIN = 2;

export function calendarParams(range: DayRange, filters: CalendarFilters) {
  const include = [filters.showTasks ? "tasks" : "", filters.showNotes ? "notes" : ""].filter(Boolean).join(",");
  const q = searchText(filters.q);
  return {
    from: range.from,
    to: range.to,
    today: localToday(),
    include,
    ...(filters.noteType ? { noteType: filters.noteType } : {}),
    ...(filters.tagIds.length ? { tagIds: filters.tagIds.join(","), tagMatch: filters.tagMatch } : {}),
    ...(filters.assignee !== "any" ? { assignee: filters.assignee } : {}),
    taskStatus: filters.taskStatus,
    ...(Array.from(q).length >= CALENDAR_SEARCH_MIN ? { q } : {}),
  };
}

// A cache key: the same range and filters give the same answer (until something changes).
export const calendarKey = (range: DayRange, filters: CalendarFilters) => JSON.stringify(calendarParams(range, filters));

export async function getCalendar(
  workspaceId: number,
  range: DayRange,
  filters: CalendarFilters,
  signal?: AbortSignal,
): Promise<CalendarData> {
  if (!filters.showTasks && !filters.showNotes) return { from: range.from, to: range.to, events: [], counts: {}, truncated: false };
  const { data } = await api.get<CalendarData>(`/workspaces/${workspaceId}/calendar`, {
    params: calendarParams(range, filters),
    signal,
  });
  return data;
}

export function calendarErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
