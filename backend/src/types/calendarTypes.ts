import type { NoteType, TaskPriority, TaskRepeat, TaskStatus, Visibility } from "@prisma/client";
import type { NoteTagSummary } from "./tagTypes";
import type { SubtaskProgress, TaskColumn, TaskPerson } from "./taskTypes";

// The calendar of one workspace: tasks on their due dates, notes on their note dates.
// See backend/CALENDAR.md.

export const CALENDAR_MAX_DAYS = 62;
export const CALENDAR_MAX_EVENTS = 1000;
export const CALENDAR_INCLUDES = ["tasks", "notes"] as const;
export type CalendarInclude = (typeof CALENDAR_INCLUDES)[number];

export type CalendarTaskEvent = {
  type: "task";
  id: number;
  title: string;
  // The due date, YYYY-MM-DD.
  date: string;
  status: TaskStatus;
  column: TaskColumn;
  priority: TaskPriority | null;
  repeat: TaskRepeat | null;
  isOverdue: boolean;
  subtasks: SubtaskProgress;
  assignee: TaskPerson | null;
  // Only when the caller can read the note; otherwise null with noteHidden true.
  sourceNote: { id: number; title: string; visibility: Visibility } | null;
  noteHidden: boolean;
  // From the task policies: canEditTask and canChangeTaskDueDate (whether dragging is allowed).
  canEdit: boolean;
  canChangeDate: boolean;
  canChangeStatus: boolean;
};

export type CalendarNoteEvent = {
  type: "note";
  id: number;
  title: string;
  // The note date, YYYY-MM-DD.
  date: string;
  noteType: NoteType;
  visibility: Visibility;
  team: { id: number; name: string } | null;
  author: { id: number; name: string };
  isPinned: boolean;
  isArchived: boolean;
  // The caller's own tags only.
  tags: NoteTagSummary[];
  canEdit: boolean;
};

export type CalendarEvent = CalendarTaskEvent | CalendarNoteEvent;

// Per day (YYYY-MM-DD), how many of the returned events fall on it.
export type CalendarDayCount = { tasks: number; notes: number; total: number };

export type CalendarResponse = {
  from: string;
  to: string;
  events: CalendarEvent[];
  counts: Record<string, CalendarDayCount>;
  // More than CALENDAR_MAX_EVENTS matched: only the first ones (by date) are returned.
  truncated: boolean;
};
