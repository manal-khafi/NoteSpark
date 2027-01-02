// Tasks of a workspace, from /api/workspaces/:workspaceId/tasks. See backend/TASKS.md and
// ACCESS_RULES.md (Tasks).

export const TASK_TITLE_MAX = 200;
export const TASK_DESCRIPTION_MAX = 5000;
export const SUBTASK_TITLE_MAX = 200;
export const SUBTASKS_MAX = 50;
export const TASK_SEARCH_MIN = 2;
export const TASK_SEARCH_MAX = 100;
export const TASK_PAGE_SIZE = 20;
export const TASK_PAGE_MAX = 50;

export type TaskStatus = "open" | "completed";
// The board. Doing is an open task that was started; Done is a completed one (backend/TASKS.md).
export const TASK_COLUMNS = ["todo", "doing", "done"] as const;
export type TaskColumn = (typeof TASK_COLUMNS)[number];
export const TASK_COLUMN_LABELS: Record<TaskColumn, string> = { todo: "To do", doing: "Doing", done: "Done" };
export const TASK_PRIORITIES = ["high", "medium", "low"] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];
export const TASK_PRIORITY_LABELS: Record<TaskPriority, string> = {
  high: "High priority",
  medium: "Medium priority",
  low: "Low priority",
};
export type TaskSort = "dueDate" | "priority" | "createdAt" | "title" | "completedAt";

// A deactivated account keeps its tasks; shown with a badge.
export type TaskPerson = { id: number; name: string; deactivated: boolean };

export type TaskPermissions = { edit: boolean; changeDueDate: boolean; changeStatus: boolean; assign: boolean; delete: boolean };

// An item of a task's checklist, and how much of it is done.
export type Subtask = { id: number; title: string; done: boolean };
export type SubtaskProgress = { done: number; total: number };

export type TaskItem = {
  id: number;
  title: string;
  status: TaskStatus;
  column: TaskColumn;
  // null: none was chosen.
  priority: TaskPriority | null;
  // A calendar date (YYYY-MM-DD), the same everywhere.
  dueDate: string | null;
  isOverdue: boolean;
  isDueToday: boolean;
  subtasks: SubtaskProgress;
  assignee: TaskPerson | null;
  creator: TaskPerson;
  // null without a note, or when I can't read it (then noteHidden is true).
  sourceNote: { id: number; title: string; visibility: "private" | "team" } | null;
  noteHidden: boolean;
  takeawayId: number | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  permissions: TaskPermissions;
};

// A note's tasks come with their checklist.
export type NoteTask = TaskItem & { checklist: Subtask[] };
export type TaskDetail = NoteTask & { description: string | null; completedBy: TaskPerson | null };

export type TaskCounts = { open: number; overdue: number; dueToday: number; completed: number };

export type TaskPage = { tasks: TaskItem[]; nextCursor: string | null; counts: TaskCounts; total?: number };

export type TaskFilters = {
  status: "open" | "completed" | "all";
  assignee: "" | "me" | "unassigned" | number;
  creator: "" | "me" | number;
  priority: "" | TaskPriority | "none";
  noteId: number | null;
  dueFrom: string;
  dueTo: string;
  overdue: boolean;
  dueToday: boolean;
  q: string;
  sort: TaskSort;
};

export const DEFAULT_TASK_FILTERS: TaskFilters = {
  status: "open",
  assignee: "",
  creator: "",
  priority: "",
  noteId: null,
  dueFrom: "",
  dueTo: "",
  overdue: false,
  dueToday: false,
  q: "",
  sort: "dueDate",
};

export type TaskInput = {
  title: string;
  description?: string | null;
  priority?: TaskPriority | null;
  dueDate?: string | null;
  assignedToId?: number | null;
  noteId?: number;
  takeawayId?: number;
};

export type TaskChanges = Partial<{
  title: string;
  description: string | null;
  priority: TaskPriority | null;
  dueDate: string | null;
  assignedToId: number | null;
  takeawayId: number | null;
  status: TaskStatus;
  // Instead of status: a move on the board.
  column: TaskColumn;
}>;
