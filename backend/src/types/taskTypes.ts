import type { TaskPriority, TaskStatus, Visibility } from "@prisma/client";

// Tasks: see backend/TASKS.md and ACCESS_RULES.md (Tasks).

export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 5_000;
// Open tasks one person may have created in one workspace.
export const OPEN_TASK_LIMIT = 500;
export const TASK_PAGE_MAX = 50;
export const TASK_PAGE_DEFAULT = 20;

export const TASK_SORTS = ["dueDate", "priority", "createdAt", "title", "completedAt"] as const;
export type TaskSort = (typeof TASK_SORTS)[number];
export type SortOrder = "asc" | "desc";

// Highest first. A task without one has null.
export const TASK_PRIORITIES = ["high", "medium", "low"] as const satisfies readonly TaskPriority[];

// The board's columns. Doing is an open task with a startedAt, so everything about open tasks
// (reminders, counts, limits, filters) includes it. A completed task is always in Done.
export const TASK_COLUMNS = ["todo", "doing", "done"] as const;
export type TaskColumn = (typeof TASK_COLUMNS)[number];

// A person on a task: display name, and whether the account is deactivated (it keeps its tasks).
export type TaskPerson = { id: number; name: string; deactivated: boolean };

// The source note, only for people who can read it.
export type TaskNoteSummary = { id: number; title: string; visibility: Visibility };

// What the caller may do (from the policies; the app's buttons mirror them).
export type TaskPermissions = { edit: boolean; changeDueDate: boolean; changeStatus: boolean; assign: boolean; delete: boolean };

export type TaskListItem = {
  id: number;
  title: string;
  status: TaskStatus;
  column: TaskColumn;
  priority: TaskPriority | null;
  // A calendar date, YYYY-MM-DD, or null.
  dueDate: string | null;
  isOverdue: boolean;
  isDueToday: boolean;
  assignee: TaskPerson | null;
  creator: TaskPerson;
  // null when there is no note, or when the caller can't read it (then noteHidden is true and the
  // takeaway is hidden too: nothing about the note is returned).
  sourceNote: TaskNoteSummary | null;
  noteHidden: boolean;
  takeawayId: number | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  permissions: TaskPermissions;
};

export type TaskDetail = TaskListItem & {
  description: string | null;
  completedBy: TaskPerson | null;
};

// For the caller's current filters, without the status, overdue and due-today ones.
export type TaskCounts = { open: number; overdue: number; dueToday: number; completed: number };

export type MyTaskSummary = {
  counts: { open: number; overdue: number; dueToday: number; dueNext7Days: number; completedLast7Days: number; assignedToOthers: number };
  next: TaskListItem[];
};

// total: how many match every filter, only when one column is asked for.
export type TaskPage = { tasks: TaskListItem[]; nextCursor: string | null; counts: TaskCounts; total?: number };
