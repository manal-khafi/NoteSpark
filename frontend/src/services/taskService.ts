import { api } from "./api";
import type { ApiError } from "./api";
import type { NoteTask, SeriesChange, Subtask, TaskChanges, TaskColumn, TaskDetail, TaskFilters, TaskInput, TaskPage } from "../types/taskTypes";
import { TASK_PAGE_MAX, TASK_PAGE_SIZE, TASK_SEARCH_MIN } from "../types/taskTypes";

// Tasks of a workspace. The session cookie identifies the caller; the server decides what each
// person can see and change (backend/ACCESS_RULES.md, Tasks).
const base = (workspaceId: number) => `/workspaces/${workspaceId}`;

// The user's own date (YYYY-MM-DD): "overdue" and "today" follow their time zone.
export function localToday(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export const searchText = (q: string) => q.replace(/\s+/g, " ").trim();

export function filterParams(filters: TaskFilters, cursor: string | null = null, limit = TASK_PAGE_SIZE) {
  const q = searchText(filters.q);
  return {
    limit,
    today: localToday(),
    status: filters.status,
    sort: filters.sort,
    ...(filters.assignee !== "" ? { assignee: filters.assignee } : {}),
    ...(filters.creator !== "" ? { creator: filters.creator } : {}),
    ...(filters.priority ? { priority: filters.priority } : {}),
    ...(filters.noteId ? { noteId: filters.noteId } : {}),
    ...(filters.dueFrom ? { dueFrom: filters.dueFrom } : {}),
    ...(filters.dueTo ? { dueTo: filters.dueTo } : {}),
    ...(filters.overdue ? { overdue: "true" } : {}),
    ...(filters.dueToday ? { dueToday: "true" } : {}),
    ...(Array.from(q).length >= TASK_SEARCH_MIN ? { q } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

export async function listTasks(
  workspaceId: number,
  filters: TaskFilters,
  cursor: string | null = null,
  signal?: AbortSignal,
): Promise<TaskPage> {
  const { data } = await api.get<TaskPage>(`${base(workspaceId)}/tasks`, { params: filterParams(filters, cursor), signal });
  return data;
}

// One column of the board, with the page's filters. The status filter and the sort don't apply: a
// column has its own. count: how many cards are already shown (a reload keeps them).
export async function listColumn(
  workspaceId: number,
  filters: TaskFilters,
  column: TaskColumn,
  cursor: string | null,
  count = 0,
  signal?: AbortSignal,
): Promise<TaskPage> {
  const limit = Math.min(Math.max(count, TASK_PAGE_SIZE), TASK_PAGE_MAX);
  const { status: _status, ...params } = filterParams({ ...filters, sort: column === "done" ? "completedAt" : "dueDate" }, cursor, limit);
  const { data } = await api.get<TaskPage>(`${base(workspaceId)}/tasks`, { params: { ...params, column }, signal });
  return data;
}

export async function listNoteTasks(workspaceId: number, noteId: number): Promise<NoteTask[]> {
  const { data } = await api.get<{ tasks: NoteTask[] }>(`${base(workspaceId)}/notes/${noteId}/tasks`, {
    params: { today: localToday() },
  });
  return data.tasks;
}

export async function getTask(workspaceId: number, taskId: number): Promise<TaskDetail> {
  const { data } = await api.get<{ task: TaskDetail }>(`${base(workspaceId)}/tasks/${taskId}`, {
    params: { today: localToday() },
  });
  return data.task;
}

export async function createTask(workspaceId: number, input: TaskInput): Promise<TaskDetail> {
  const { data } = await api.post<{ task: TaskDetail }>(`${base(workspaceId)}/tasks`, input);
  return data.task;
}

// A change answers with the task, and with what it did to the series of a repeating one. The next
// date depends on the day it is here.
type TaskReply = { task: TaskDetail; series: SeriesChange | null };
const today = () => ({ params: { today: localToday() } });

export async function updateTask(workspaceId: number, taskId: number, changes: TaskChanges): Promise<TaskDetail> {
  const { data } = await api.patch<TaskReply>(`${base(workspaceId)}/tasks/${taskId}`, changes, today());
  return { ...data.task, series: data.series };
}

export async function setTaskDone(workspaceId: number, taskId: number, done: boolean): Promise<TaskDetail> {
  const { data } = await api.post<TaskReply>(`${base(workspaceId)}/tasks/${taskId}/${done ? "complete" : "reopen"}`, {}, today());
  return { ...data.task, series: data.series };
}

export async function deleteTask(workspaceId: number, taskId: number): Promise<void> {
  await api.delete(`${base(workspaceId)}/tasks/${taskId}`);
}

// The checklist. Each change answers with the whole list as it is now.
type ChecklistReply = { checklist: Subtask[] };
const subtasks = (workspaceId: number, taskId: number) => `${base(workspaceId)}/tasks/${taskId}/subtasks`;

export async function addSubtask(workspaceId: number, taskId: number, title: string): Promise<Subtask[]> {
  return (await api.post<ChecklistReply>(subtasks(workspaceId, taskId), { title })).data.checklist;
}

export async function updateSubtask(
  workspaceId: number,
  taskId: number,
  subtaskId: number,
  changes: { title?: string; done?: boolean },
): Promise<Subtask[]> {
  return (await api.patch<ChecklistReply>(`${subtasks(workspaceId, taskId)}/${subtaskId}`, changes)).data.checklist;
}

export async function deleteSubtask(workspaceId: number, taskId: number, subtaskId: number): Promise<Subtask[]> {
  return (await api.delete<ChecklistReply>(`${subtasks(workspaceId, taskId)}/${subtaskId}`)).data.checklist;
}

export const isTaskGone = (error: unknown) => {
  const { status } = (error ?? {}) as Partial<ApiError>;
  return status === 404;
};

// Turns an API error into a translation key for the task screens. The permission codes get a
// sentence about who may do it (ACCESS_RULES.md, Tasks).
const CODE_MESSAGES: Record<string, string> = {
  TASK_EDIT_FORBIDDEN: "Only the task’s creator or assignee can change it.",
  TASK_DUE_DATE_FORBIDDEN: "Only the task’s creator or assignee can change its due date.",
  TASK_STATUS_FORBIDDEN: "Only the task’s creator or assignee can complete or reopen it.",
  TASK_ASSIGN_FORBIDDEN: "Only the task’s creator or a workspace admin can change who it is assigned to.",
  TASK_DELETE_FORBIDDEN: "Only the task’s creator, or an admin who can read its note, can delete it.",
  SUBTASK_NOT_FOUND: "That subtask was just deleted. The checklist is up to date now.",
  SUBTASK_LIMIT_REACHED: "A task can have up to 50 subtasks.",
  TASK_LIMIT_REACHED: "You can have up to 500 open tasks in a workspace. Complete or delete some first.",
  MEMBER_DEACTIVATED: "This member’s account is deactivated. Choose someone else.",
  TASK_REPEAT_NEEDS_DATE: "A repeating task needs a due date.",
  TASK_REPEAT_COMPLETED: "Reopen this task to make it repeat.",
  TAKEAWAY_NOT_IN_NOTE: "Choose a takeaway of this task’s note.",
};
export function taskErrorMessage(error: unknown): string {
  const { status, message, code } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  if (status === 404) return "This task no longer exists or you can’t see it anymore.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
