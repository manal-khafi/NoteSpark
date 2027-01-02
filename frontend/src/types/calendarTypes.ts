import type { NoteType, Visibility } from "./noteTypes";
import type { SubtaskProgress, TaskColumn, TaskPerson, TaskPriority, TaskRepeat, TaskStatus } from "./taskTypes";

// The calendar of one workspace, from GET /api/workspaces/:workspaceId/calendar.
// See backend/CALENDAR.md.

export const CALENDAR_MAX_DAYS = 62;

export type CalendarTaskEvent = {
  type: "task";
  id: number;
  title: string;
  date: string;
  status: TaskStatus;
  column: TaskColumn;
  priority: TaskPriority | null;
  repeat: TaskRepeat | null;
  isOverdue: boolean;
  subtasks: SubtaskProgress;
  assignee: TaskPerson | null;
  sourceNote: { id: number; title: string; visibility: Visibility } | null;
  noteHidden: boolean;
  canEdit: boolean;
  // Whether the task may be dragged to another day.
  canChangeDate: boolean;
  canChangeStatus: boolean;
};

export type CalendarNoteEvent = {
  type: "note";
  id: number;
  title: string;
  date: string;
  noteType: NoteType;
  visibility: Visibility;
  team: { id: number; name: string } | null;
  author: { id: number; name: string };
  isPinned: boolean;
  isArchived: boolean;
  tags: { id: number; name: string; color: string }[];
  canEdit: boolean;
};

export type CalendarEvent = CalendarTaskEvent | CalendarNoteEvent;

export type CalendarDayCount = { tasks: number; notes: number; total: number };

export type CalendarData = {
  from: string;
  to: string;
  events: CalendarEvent[];
  counts: Record<string, CalendarDayCount>;
  truncated: boolean;
};

export type CalendarFilters = {
  showTasks: boolean;
  showNotes: boolean;
  noteType: NoteType | "";
  tagIds: number[];
  tagMatch: "any" | "all";
  assignee: "any" | "me" | "unassigned" | number;
  taskStatus: "open" | "completed" | "all";
  q: string;
};

export const DEFAULT_CALENDAR_FILTERS: CalendarFilters = {
  showTasks: true,
  showNotes: true,
  noteType: "",
  tagIds: [],
  tagMatch: "any",
  assignee: "any",
  taskStatus: "all",
  q: "",
};
