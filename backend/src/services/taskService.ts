import { Prisma } from "@prisma/client";
import type { TaskPriority, TaskStatus } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  canAssignTask,
  canChangeTaskStatus,
  canCreateTask,
  canDeleteTask,
  canChangeTaskDueDate,
  canEditTask,
  canReadNote,
  canReadTask,
  canSeeTaskNote,
} from "../policies/accessPolicies";
import type { NoteResource, TaskResource, WorkspaceAccess } from "../types/accessTypes";
import type { AuditAction, AuditMetadata } from "../types/auditTypes";
import {
  OPEN_TASK_LIMIT,
  TASK_PRIORITIES,
  type MyTaskSummary,
  type NoteTaskItem,
  type SeriesChange,
  type SortOrder,
  type TaskColumn,
  type TaskCounts,
  type TaskDetail,
  type TaskListItem,
  type TaskPage,
  type TaskPerson,
  type TaskSort,
  type TaskUpdate,
} from "../types/taskTypes";
import type { MyDayPage, MyDayTask } from "../types/myDayTypes";
import { isCalendarDate } from "../utils/calendarDate";
import { HttpError } from "../utils/errorUtils";
import { dayOfMonth, isOnRepeatDay, nextRepeatDate } from "../utils/taskRepeat";
import { FOLD_FROM, FOLD_TO, containsPattern } from "../utils/searchText";
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from "../validators/taskValidator";
import {
  NOTE_NOT_FOUND,
  type NamedAccess,
  WORKSPACE_NOT_FOUND,
  assertCanReadNote,
  assertTaskAssignee,
  loadWorkspaceAccess,
  readableNotesWhere,
  readableTasksWhere,
} from "./accessService";
import { record, safeName } from "./auditService";
import { createNotifications, notifySafely } from "./notificationService";

// Tasks of a workspace. Every rule comes from the task policies (canReadTask, canEditTask,
// canChangeTaskStatus, canAssignTask, canDeleteTask, canSeeTaskNote, canBeTaskAssignee) and
// readableTasksWhere; none is repeated here. A task the caller can't read is always 404.
// The source note is only shown to people who can read it. Only tasks of team notes go to the
// audit log. Nothing here logs titles, descriptions or names. See backend/TASKS.md.

export const TASK_NOT_FOUND = "Task not found.";
export const TASK_LIMIT_REACHED = `You can have up to ${OPEN_TASK_LIMIT} open tasks in a workspace. Complete or delete some first.`;
export const TAKEAWAY_NOT_IN_NOTE = "Choose a takeaway of this task’s note.";
export const TASK_EDIT_FORBIDDEN = "Only the task’s creator or assignee can change it.";
export const TASK_DUE_DATE_FORBIDDEN = "Only the task’s creator or assignee can change its due date.";
export const TASK_STATUS_FORBIDDEN = "Only the task’s creator or assignee can complete or reopen it.";
export const TASK_ASSIGN_FORBIDDEN = "Only the task’s creator or a workspace admin can change who it is assigned to.";
export const TASK_DELETE_FORBIDDEN = "Only the task’s creator, or an admin who can read its note, can delete it.";
export const TASK_REPEAT_NEEDS_DATE = "A repeating task needs a due date.";
export const TASK_REPEAT_COMPLETED = "Reopen this task to make it repeat.";
export const INVALID_CURSOR = "Invalid cursor.";
export const INVALID_TODAY = "Invalid today date.";

// The notifications about a task that go when it is completed, deleted or reassigned away.
export const TASK_NOTIFICATION_TYPES = ["TASK_ASSIGNED", "TASK_DUE_SOON"];
// The most tasks GET /notes/:noteId/tasks returns.
export const NOTE_TASKS_MAX = 200;

type Db = Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Dates: due dates are calendar dates (a DATE column), passed around as YYYY-MM-DD.

const DAY_MS = 24 * 60 * 60 * 1000;
export const dayString = (date: Date) => date.toISOString().slice(0, 10);
export const dayDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const addDays = (day: string, days: number) => dayString(new Date(dayDate(day).getTime() + days * DAY_MS));
export const utcToday = (now = new Date()) => dayString(now);

// "Today" for overdue and due today: the caller's own date when they send it (their time zone),
// accepted within a day of the server's UTC date; otherwise the server's UTC date.
export function resolveToday(today: string | undefined, now = new Date()): string {
  const server = utcToday(now);
  if (!today) return server;
  if (Math.abs(dayDate(today).getTime() - dayDate(server).getTime()) > DAY_MS) throw new HttpError(400, INVALID_TODAY);
  return today;
}

// ---------------------------------------------------------------------------
// Rows

const personSelect = { id: true, firstName: true, lastName: true, isActive: true, deletedAt: true } as const;
const noteSelect = { id: true, title: true, visibility: true, userId: true, workspaceId: true, teamId: true } as const;
const taskSelect = {
  id: true,
  workspaceId: true,
  noteId: true,
  takeawayId: true,
  createdById: true,
  assignedToId: true,
  title: true,
  status: true,
  priority: true,
  dueDate: true,
  repeat: true,
  startedAt: true,
  completedAt: true,
  createdAt: true,
  updatedAt: true,
  createdBy: { select: personSelect },
  assignedTo: { select: personSelect },
  note: { select: noteSelect },
  // For the progress only.
  subtasks: { select: { done: true } },
} satisfies Prisma.TaskSelect;
export const checklistSelect = { select: { id: true, title: true, done: true }, orderBy: { id: "asc" } } satisfies Prisma.Task$subtasksArgs;
const noteTaskSelect = { ...taskSelect, subtasks: checklistSelect } satisfies Prisma.TaskSelect;
const detailSelect = { ...noteTaskSelect, description: true, repeatDay: true, repeatUntouched: true, completedBy: { select: personSelect } } satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;
type DetailRow = Prisma.TaskGetPayload<{ select: typeof detailSelect }>;
type PersonRow = { id: number; firstName: string; lastName: string; isActive: boolean; deletedAt: Date | null };

// The task's column on the board, always from these two (never stored).
export const columnOf = (task: { status: TaskStatus; startedAt: Date | null }): TaskColumn =>
  task.status === "completed" ? "done" : task.startedAt ? "doing" : "todo";
const columnWhere: Record<TaskColumn, Prisma.TaskWhereInput> = {
  todo: { status: "open", startedAt: null },
  doing: { status: "open", startedAt: { not: null } },
  done: { status: "completed" },
};

const personOf = (row: PersonRow): TaskPerson => ({
  id: row.id,
  name: `${row.firstName} ${row.lastName}`.trim(),
  // A deleted account already reads "Deleted user".
  deactivated: !row.isActive && row.deletedAt === null,
});

const noteResourceOf = (note: TaskRow["note"]): NoteResource | null =>
  note ? { id: note.id, userId: note.userId, workspaceId: note.workspaceId, teamId: note.teamId, visibility: note.visibility } : null;

export function resourceOf(row: Pick<TaskRow, "id" | "workspaceId" | "createdById" | "assignedToId" | "status" | "note"> & { createdBy?: { deletedAt: Date | null } }): TaskResource {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    createdById: row.createdById,
    assignedToId: row.assignedToId,
    status: row.status,
    creatorDeleted: !!row.createdBy?.deletedAt,
    note: noteResourceOf(row.note),
  };
}

function toItem(access: WorkspaceAccess, row: TaskRow, today: string): TaskListItem {
  const task = resourceOf(row);
  const showNote = canSeeTaskNote(access, task);
  const due = row.dueDate ? dayString(row.dueDate) : null;
  const open = row.status === "open";
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    column: columnOf(row),
    priority: row.priority,
    dueDate: due,
    isOverdue: open && due !== null && due < today,
    isDueToday: open && due === today,
    repeat: row.repeat,
    subtasks: { done: row.subtasks.filter((subtask) => subtask.done).length, total: row.subtasks.length },
    assignee: row.assignedTo ? personOf(row.assignedTo) : null,
    creator: personOf(row.createdBy),
    // Nothing about a note the caller can't read: not its title, not its id, not its takeaway.
    sourceNote: showNote && row.note ? { id: row.note.id, title: row.note.title, visibility: row.note.visibility } : null,
    noteHidden: row.noteId !== null && !showNote,
    takeawayId: showNote ? row.takeawayId : null,
    completedAt: row.completedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    permissions: {
      edit: canEditTask(access, task),
      changeDueDate: canChangeTaskDueDate(access, task),
      changeStatus: canChangeTaskStatus(access, task),
      assign: canAssignTask(access, task),
      delete: canDeleteTask(access, task),
    },
  };
}

function toDetail(access: WorkspaceAccess, row: DetailRow, today = utcToday()): TaskDetail {
  return {
    ...toItem(access, row, today),
    checklist: row.subtasks,
    description: row.description,
    completedBy: row.completedBy ? personOf(row.completedBy) : null,
  };
}

export async function freshAccess(tx: Db, access: WorkspaceAccess): Promise<WorkspaceAccess> {
  const fresh = await loadWorkspaceAccess(access.userId, access.workspaceId, tx);
  if (!fresh) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return fresh;
}

// The task, locked for the rest of the transaction, if the caller can read it; else 404.
export async function lockedReadableTask(tx: Db, access: WorkspaceAccess, taskId: number): Promise<DetailRow> {
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId} AND workspace_id = ${access.workspaceId} FOR UPDATE`;
  const row = await tx.task.findFirst({ where: { id: taskId, workspaceId: access.workspaceId }, select: detailSelect });
  if (!row || !canReadTask(access, resourceOf(row))) throw new HttpError(404, TASK_NOT_FOUND);
  return row;
}

// Team-note tasks only: never a task of a private note or one without a note. A title snapshot
// (addresses and links hidden) and ids, never the description.
async function recordTask(
  tx: Db,
  access: WorkspaceAccess,
  action: AuditAction,
  task: { id: number; title: string; noteId: number | null; note: { visibility: string } | null },
  targetUserId: number | null = null,
  metadata: AuditMetadata = {},
) {
  if (task.note?.visibility !== "team") return;
  await record(
    {
      workspaceId: access.workspaceId,
      actorId: access.userId,
      action,
      entityType: "task",
      entityId: task.id,
      targetUserId,
      metadata: { taskId: task.id, taskTitle: safeName(task.title), noteId: task.noteId, ...metadata },
    },
    tx,
  );
}

// ---------------------------------------------------------------------------
// Notifications (after the main transaction, through notifySafely)

async function notifyAssigned(task: { id: number; title: string; workspaceId: number; assignedToId: number | null }, actorId: number) {
  if (!task.assignedToId || task.assignedToId === actorId) return;
  const [workspace, actor] = await Promise.all([
    prisma.workspace.findUnique({ where: { id: task.workspaceId }, select: { name: true } }),
    prisma.user.findUnique({ where: { id: actorId }, select: { firstName: true, lastName: true } }),
  ]);
  await createNotifications([
    {
      userId: task.assignedToId,
      type: "TASK_ASSIGNED",
      taskId: task.id,
      payload: {
        taskId: task.id,
        taskTitle: safeName(task.title),
        workspaceId: task.workspaceId,
        workspaceName: safeName(workspace?.name ?? ""),
        assignerName: actor ? safeName(`${actor.firstName} ${actor.lastName}`) : "",
      },
    },
  ]);
}

// Removes the task's assignment and reminder notifications (of everyone, or of these people).
export async function resolveTaskNotifications(taskId: number, userIds?: number[], db: Db = prisma): Promise<void> {
  await db.notification.deleteMany({
    where: { taskId, title: { in: TASK_NOTIFICATION_TYPES }, ...(userIds ? { userId: { in: userIds } } : {}) },
  });
}

// ---------------------------------------------------------------------------
// Create, read, update, delete

export async function createTask(access: WorkspaceAccess, input: CreateTaskInput): Promise<TaskDetail> {
  const { fresh, row } = await prisma.$transaction((tx) => createTaskIn(tx, access, input));
  return finishCreatedTask(fresh, row);
}

// After the transaction that created the task has committed: its assignment notification.
export async function finishCreatedTask(fresh: WorkspaceAccess, row: DetailRow): Promise<TaskDetail> {
  await notifySafely(() => notifyAssigned(row, fresh.userId));
  return toDetail(fresh, row);
}

// Every rule of createTask (note access, takeaway, assignee, open-task limit, audit) inside the
// caller's transaction, so the AI apply step can create several tasks all-or-nothing.
export async function createTaskIn(tx: Db, access: WorkspaceAccess, input: CreateTaskInput) {
  const fresh = await freshAccess(tx, access);
  // One creation at a time per person, so the open-task limit holds.
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${fresh.userId} FOR UPDATE`;
  let note: NoteResource | null = null;
  if (input.noteId) {
    const found = await tx.note.findFirst({ where: { id: input.noteId, workspaceId: fresh.workspaceId }, select: noteSelect });
    note = noteResourceOf(found);
    if (!note || !canReadNote(fresh, note)) throw new HttpError(404, NOTE_NOT_FOUND);
  }
  if (!canCreateTask(fresh, note)) throw new HttpError(404, NOTE_NOT_FOUND);
  if (input.takeawayId) {
    const takeaway = await tx.takeaway.findFirst({ where: { id: input.takeawayId, noteId: input.noteId }, select: { id: true } });
    if (!takeaway) throw new HttpError(400, TAKEAWAY_NOT_IN_NOTE, "TAKEAWAY_NOT_IN_NOTE");
  }
  if (input.assignedToId) await assertTaskAssignee(fresh, input.assignedToId, tx);
  const open = await tx.task.count({ where: { workspaceId: fresh.workspaceId, createdById: fresh.userId, status: "open" } });
  if (open >= OPEN_TASK_LIMIT) throw new HttpError(409, TASK_LIMIT_REACHED, "TASK_LIMIT_REACHED");
  const row = await tx.task.create({
    data: {
      workspaceId: fresh.workspaceId,
      createdById: fresh.userId,
      noteId: input.noteId ?? null,
      takeawayId: input.takeawayId ?? null,
      assignedToId: input.assignedToId ?? null,
      title: input.title,
      description: input.description ?? null,
      priority: input.priority ?? null,
      dueDate: input.dueDate ? dayDate(input.dueDate) : null,
      repeat: input.repeat ?? null,
      repeatDay: input.repeat === "monthly" && input.dueDate ? dayOfMonth(input.dueDate) : null,
    },
    select: detailSelect,
  });
  await recordTask(tx, fresh, "TASK_CREATED", row, row.assignedToId);
  return { fresh, row };
}

export async function getTask(access: WorkspaceAccess, taskId: number, today?: string): Promise<TaskDetail> {
  const row = await prisma.task.findFirst({ where: { id: taskId, workspaceId: access.workspaceId }, select: detailSelect });
  if (!row || !canReadTask(access, resourceOf(row))) throw new HttpError(404, TASK_NOT_FOUND);
  return toDetail(access, row, resolveToday(today));
}

// ---------------------------------------------------------------------------
// Repeating tasks (TASKS.md). Only the newest task of a series repeats. Both run while the changed
// task is locked, so two people completing it at once make one next task.

const dueOf = (row: { dueDate: Date | null }) => (row.dueDate ? dayString(row.dueDate) : null);

// The task was just completed: the next one, and the repeat moves to it.
async function createNextTask(tx: Db, access: WorkspaceAccess, row: DetailRow, today: string): Promise<SeriesChange | null> {
  const due = dueOf(row);
  const next = row.repeat && due ? nextRepeatDate(due, row.repeat, row.repeatDay, today) : null;
  if (!next) return null;
  // Someone who can't be given tasks anymore isn't; a creator who left is replaced by the person
  // who completed the task.
  const assignable =
    row.assignedToId !== null &&
    (await assertTaskAssignee(access, row.assignedToId, tx).then(
      () => true,
      (error) => {
        if (error instanceof HttpError) return false;
        throw error;
      },
    ));
  const creator = await tx.workspaceMember.findFirst({ where: { workspaceId: row.workspaceId, userId: row.createdById }, select: { userId: true } });
  await tx.task.update({ where: { id: row.id }, data: { repeat: null, repeatDay: null } });
  const created = await tx.task.create({
    data: {
      workspaceId: row.workspaceId,
      createdById: creator ? row.createdById : access.userId,
      noteId: row.noteId,
      takeawayId: row.takeawayId,
      assignedToId: assignable ? row.assignedToId : null,
      title: row.title,
      description: row.description,
      priority: row.priority,
      dueDate: dayDate(next),
      repeat: row.repeat,
      repeatDay: row.repeatDay,
      repeatedFromId: row.id,
      repeatUntouched: true,
      subtasks: { create: row.subtasks.map(({ title }) => ({ title })) },
    },
    select: detailSelect,
  });
  await recordTask(tx, access, "TASK_CREATED", created, created.assignedToId);
  return { event: "created", task: toDetail(access, created, today) };
}

// The task was just reopened. Its next task goes if nobody changed it, commented on it or started
// it, and the repeat comes back; otherwise both stay, and only the next one repeats.
async function undoNextTask(tx: Db, access: WorkspaceAccess, row: DetailRow): Promise<SeriesChange | null> {
  const [found] = await tx.$queryRaw<{ id: number }[]>`SELECT id FROM tasks WHERE repeated_from_id = ${row.id} FOR UPDATE`;
  if (!found) return null;
  const next = await tx.task.findUniqueOrThrow({ where: { id: found.id }, select: { ...detailSelect, _count: { select: { comments: true } } } });
  const due = dueOf(row);
  const task = { id: next.id, dueDate: dueOf(next) };
  if (!next.repeatUntouched || next.status !== "open" || next._count.comments > 0 || !due) {
    // No longer linked: the reopened task can repeat on its own, if someone asks for it.
    await tx.task.update({ where: { id: next.id }, data: { repeatedFromId: null } });
    return canReadTask(access, resourceOf(next)) ? { event: "kept", task } : null;
  }
  await recordTask(tx, access, "TASK_DELETED", next);
  await tx.task.delete({ where: { id: next.id } });
  // Its date may have been changed while it was completed: then that is the day of the month.
  const repeatDay = next.repeatDay && !isOnRepeatDay(due, next.repeatDay) ? dayOfMonth(due) : next.repeatDay;
  await tx.task.update({ where: { id: row.id }, data: { repeat: next.repeat, repeatDay } });
  return { event: "removed", task };
}

// Each field is checked against its own rule: the text fields, the priority, the repeat and the takeaway (canEditTask),
// the status (canChangeTaskStatus) and the assignee (canAssignTask). A field sent with its
// current value changes nothing and needs no permission.
export async function updateTask(access: WorkspaceAccess, taskId: number, input: UpdateTaskInput, callerToday?: string): Promise<TaskUpdate> {
  const today = resolveToday(callerToday);
  const result = await prisma.$transaction(async (tx) => {
    const fresh = await freshAccess(tx, access);
    const row = await lockedReadableTask(tx, fresh, taskId);
    const task = resourceOf(row);
    const currentDue = dueOf(row);

    const edits = [input.title, input.description, input.priority, input.repeat, input.takeawayId].some((value) => value !== undefined);
    if (edits && !canEditTask(fresh, task)) throw new HttpError(403, TASK_EDIT_FORBIDDEN, "TASK_EDIT_FORBIDDEN");
    // The due date (the calendar's drag sends only this): its own code, so the app can say why.
    if (input.dueDate !== undefined && !canChangeTaskDueDate(fresh, task)) {
      throw new HttpError(403, TASK_DUE_DATE_FORBIDDEN, "TASK_DUE_DATE_FORBIDDEN");
    }
    // A move on the board, or the checkbox: completing goes to Done and reopening to To do.
    const column = columnOf(row);
    const target = input.column ?? (input.status === undefined || input.status === row.status ? column : input.status === "completed" ? "done" : "todo");
    const statusChanged = (target === "done") !== (column === "done");
    if ((input.status !== undefined || input.column !== undefined) && !canChangeTaskStatus(fresh, task)) {
      throw new HttpError(403, TASK_STATUS_FORBIDDEN, "TASK_STATUS_FORBIDDEN");
    }
    const assigneeChanged = input.assignedToId !== undefined && input.assignedToId !== row.assignedToId;
    if (assigneeChanged && !canAssignTask(fresh, task)) throw new HttpError(403, TASK_ASSIGN_FORBIDDEN, "TASK_ASSIGN_FORBIDDEN");

    if (input.takeawayId) {
      // Only someone who can see the note can link one of its takeaways.
      const takeaway =
        row.noteId && canSeeTaskNote(fresh, task)
          ? await tx.takeaway.findFirst({ where: { id: input.takeawayId, noteId: row.noteId }, select: { id: true } })
          : null;
      if (!takeaway) throw new HttpError(400, TAKEAWAY_NOT_IN_NOTE, "TAKEAWAY_NOT_IN_NOTE");
    }
    if (assigneeChanged && input.assignedToId) await assertTaskAssignee(fresh, input.assignedToId, tx);

    const dueChanged = input.dueDate !== undefined && input.dueDate !== currentDue;
    const completing = statusChanged && target === "done";
    const reopening = statusChanged && target !== "done";
    const due = input.dueDate !== undefined ? input.dueDate : currentDue;
    const repeat = input.repeat !== undefined ? input.repeat : row.repeat;
    if (repeat && !due) throw new HttpError(400, TASK_REPEAT_NEEDS_DATE, "TASK_REPEAT_NEEDS_DATE");
    // A completed task has handed its repeat over.
    if (input.repeat && target === "done" && !completing) throw new HttpError(409, TASK_REPEAT_COMPLETED, "TASK_REPEAT_COMPLETED");
    // The schedule follows the due date: a new date is also the new day of the month.
    const repeatDay = repeat !== "monthly" || !due ? null : dueChanged || repeat !== row.repeat ? dayOfMonth(due) : row.repeatDay;
    const data: Prisma.TaskUncheckedUpdateInput = {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
      ...(input.takeawayId !== undefined ? { takeawayId: input.takeawayId } : {}),
      repeat,
      repeatDay,
      repeatUntouched: false,
      ...(dueChanged ? { dueDate: input.dueDate ? dayDate(input.dueDate) : null } : {}),
      ...(assigneeChanged ? { assignedToId: input.assignedToId ?? null } : {}),
      // A new due date or a new assignee: the reminder can be sent again.
      ...(dueChanged || assigneeChanged ? { dueSoonNotifiedFor: null } : {}),
      // Only a task in Doing has a start date: since when it is there.
      ...(target !== column ? { startedAt: target === "doing" ? new Date() : null } : {}),
      ...(statusChanged
        ? completing
          ? { status: "completed" as TaskStatus, completedAt: new Date(), completedById: fresh.userId }
          : { status: "open" as TaskStatus, completedAt: null, completedById: null }
        : {}),
    };
    let updated = await tx.task.update({ where: { id: row.id }, data, select: detailSelect });
    if (assigneeChanged) await recordTask(tx, fresh, "TASK_ASSIGNED", updated, updated.assignedToId);
    if (completing) await recordTask(tx, fresh, "TASK_COMPLETED", updated);
    const series = completing ? await createNextTask(tx, fresh, updated, today) : reopening ? await undoNextTask(tx, fresh, updated) : null;
    // The repeat moved to the next task, or came back from it.
    if (series) updated = await tx.task.findUniqueOrThrow({ where: { id: row.id }, select: detailSelect });
    return { series, fresh, updated, previousAssignee: row.assignedToId, assigneeChanged, completing };
  });

  const { fresh, updated } = result;
  await notifySafely(async () => {
    if (result.completing) await resolveTaskNotifications(updated.id);
    else if (result.assigneeChanged && result.previousAssignee) await resolveTaskNotifications(updated.id, [result.previousAssignee]);
    if (result.assigneeChanged && updated.status === "open") await notifyAssigned(updated, fresh.userId);
  });
  return { task: toDetail(fresh, updated, today), series: result.series };
}

export async function setTaskStatus(access: WorkspaceAccess, taskId: number, status: TaskStatus, today?: string): Promise<TaskUpdate> {
  return updateTask(access, taskId, { status }, today);
}

// Not readable: 404. Readable but not deletable: 403. Its notifications go with it.
export async function deleteTask(access: WorkspaceAccess, taskId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const fresh = await freshAccess(tx, access);
    const row = await lockedReadableTask(tx, fresh, taskId);
    if (!canDeleteTask(fresh, resourceOf(row))) throw new HttpError(403, TASK_DELETE_FORBIDDEN, "TASK_DELETE_FORBIDDEN");
    await recordTask(tx, fresh, "TASK_DELETED", row);
    await tx.task.delete({ where: { id: row.id } });
  });
}

// A member leaves or is removed (inside that transaction): the tasks of this workspace
// assigned to them become unassigned (their creators keep them) and their reminders about
// those tasks go. Tasks they created stay as they are.
export async function unassignMemberTasks(tx: Db, workspaceId: number, userId: number): Promise<void> {
  const tasks = await tx.task.findMany({ where: { workspaceId, assignedToId: userId }, select: { id: true } });
  if (!tasks.length) return;
  const ids = tasks.map((task) => task.id);
  await tx.task.updateMany({ where: { id: { in: ids } }, data: { assignedToId: null, dueSoonNotifiedFor: null } });
  await tx.notification.deleteMany({ where: { userId, taskId: { in: ids }, title: { in: TASK_NOTIFICATION_TYPES } } });
}

// ---------------------------------------------------------------------------
// Lists

// Every sort is a list of fields, then the id. Tasks with the same due date go by priority, and
// tasks with the same priority by due date. Empty values are always last.
type SortKey = [field: TaskSort, order: SortOrder];
const sortKeys = (sort: TaskSort, order: SortOrder): SortKey[] =>
  sort === "dueDate"
    ? [["dueDate", order], ["priority", "desc"]]
    : sort === "priority"
      ? [["priority", order], ["dueDate", "asc"]]
      : [[sort, order]];
// By priority the oldest task comes first, whichever way the priorities go.
const idOrder = (sort: TaskSort, order: SortOrder): SortOrder => (sort === "priority" ? "asc" : order);
const NULLABLE_SORTS: TaskSort[] = ["dueDate", "priority", "completedAt"];

const priorityRank = (priority: TaskPriority | null) => (priority ? TASK_PRIORITIES.indexOf(priority) : TASK_PRIORITIES.length);
// High, medium, low, none.
export const comparePriority = (a: TaskPriority | null, b: TaskPriority | null) => priorityRank(a) - priorityRank(b);

// The largest id the database can hold (a larger one in a cursor would be a database error).
const MAX_ID = 2_147_483_647;

// v: the last task's value of each sort key.
type Cursor = { s: TaskSort; o: SortOrder; v: (string | null)[]; id: number };

function sortValue(field: TaskSort, row: TaskRow): string | null {
  if (field === "title" || field === "priority") return row[field];
  if (field === "dueDate") return row.dueDate ? dayString(row.dueDate) : null;
  return row[field]?.toISOString() ?? null;
}

const encodeCursor = (sort: TaskSort, order: SortOrder, row: TaskRow) =>
  Buffer.from(
    JSON.stringify({ s: sort, o: order, v: sortKeys(sort, order).map(([field]) => sortValue(field, row)), id: row.id } satisfies Cursor),
  ).toString("base64url");

function validCursorValue(field: TaskSort, value: unknown): boolean {
  if (value === null) return NULLABLE_SORTS.includes(field);
  if (typeof value !== "string") return false;
  if (field === "title") return true;
  if (field === "priority") return (TASK_PRIORITIES as readonly string[]).includes(value);
  return field === "dueDate" ? isCalendarDate(value) : !Number.isNaN(new Date(value).getTime());
}

function decodeCursor(raw: string, sort: TaskSort, order: SortOrder): Cursor {
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Cursor;
    const keys = sortKeys(sort, order);
    const valuesOk = Array.isArray(c.v) && c.v.length === keys.length && keys.every(([field], i) => validCursorValue(field, c.v[i]));
    if (c.s === sort && c.o === order && valuesOk && Number.isInteger(c.id) && c.id > 0 && c.id <= MAX_ID) return c;
  } catch {
    // Falls through to the same 400.
  }
  throw new HttpError(400, INVALID_CURSOR);
}

const cursorValue = (field: TaskSort, value: string | null) =>
  value === null || field === "title" || field === "priority" ? value : field === "dueDate" ? dayDate(value) : new Date(value);

// The tasks whose field comes after this value: nothing comes after an empty one.
function afterValue(field: TaskSort, order: SortOrder, value: string | null): Prisma.TaskWhereInput[] {
  if (value === null) return [];
  const empty: Prisma.TaskWhereInput[] = NULLABLE_SORTS.includes(field) ? [{ [field]: null }] : [];
  if (field === "priority") {
    // An enum has no "less than" in Prisma: the priorities that come after, by name.
    const at = TASK_PRIORITIES.indexOf(value as TaskPriority);
    return [{ priority: { in: order === "desc" ? TASK_PRIORITIES.slice(at + 1) : TASK_PRIORITIES.slice(0, at) } }, ...empty];
  }
  return [{ [field]: { [order === "desc" ? "lt" : "gt"]: cursorValue(field, value) } }, ...empty];
}

// The tasks after the cursor in the order: the same first keys and a later next one, or every key
// the same and a later id.
function afterCursor(c: Cursor, sort: TaskSort, order: SortOrder): Prisma.TaskWhereInput {
  const after: Prisma.TaskWhereInput[] = [];
  const same: Prisma.TaskWhereInput[] = [];
  sortKeys(sort, order).forEach(([field, direction], i) => {
    for (const later of afterValue(field, direction, c.v[i])) after.push({ AND: [...same, later] });
    same.push({ [field]: cursorValue(field, c.v[i]) });
  });
  after.push({ AND: [...same, { id: { [idOrder(sort, order) === "desc" ? "lt" : "gt"]: c.id } }] });
  return { OR: after };
}

function orderBy(sort: TaskSort, order: SortOrder): Prisma.TaskOrderByWithRelationInput[] {
  return [
    ...sortKeys(sort, order).map(([field, direction]) =>
      NULLABLE_SORTS.includes(field) ? { [field]: { sort: direction, nulls: "last" } } : { [field]: direction },
    ),
    { id: idOrder(sort, order) },
  ];
}

const folded = (column: string) => Prisma.sql`translate(lower(${Prisma.raw(column)}), ${FOLD_FROM}, ${FOLD_TO})`;

// Ids of tasks of this workspace whose title has every word (folded like note search: case and
// accents ignored, % _ \ plain text). Combined with readableTasksWhere by the caller.
async function taskIdsMatching(workspaceId: number, words: string[]): Promise<number[]> {
  const conditions = words.map((word) => Prisma.sql`${folded("title")} LIKE ${containsPattern(word)}`);
  const rows = await prisma.$queryRaw<{ id: number }[]>`
    SELECT id FROM tasks WHERE workspace_id = ${workspaceId} AND ${Prisma.join(conditions, " AND ")}`;
  return rows.map((row) => row.id);
}

async function countsFor(where: Prisma.TaskWhereInput[], today: string): Promise<TaskCounts> {
  const base = (extra: Prisma.TaskWhereInput) => prisma.task.count({ where: { AND: [...where, extra] } });
  const [open, overdue, dueToday, completed] = await Promise.all([
    base({ status: "open" }),
    base({ status: "open", dueDate: { lt: dayDate(today) } }),
    base({ status: "open", dueDate: dayDate(today) }),
    base({ status: "completed" }),
  ]);
  return { open, overdue, dueToday, completed };
}

// Every task the caller can read (readableTasksWhere), filtered. A fixed number of queries
// whatever the page size: the page (with people and notes), four counts, and one for a search.
export async function listTasks(access: WorkspaceAccess, query: ListTasksQuery): Promise<TaskPage> {
  const today = resolveToday(query.today);
  const where: Prisma.TaskWhereInput[] = [readableTasksWhere(access)];
  const me = access.userId;
  if (query.assignee !== undefined) {
    where.push({ assignedToId: query.assignee === "me" ? me : query.assignee === "unassigned" ? null : query.assignee });
  }
  if (query.creator !== undefined) where.push({ createdById: query.creator === "me" ? me : query.creator });
  // Filtering by a note (or a takeaway) only finds tasks of notes the caller can read, so a
  // hidden note's id can't be probed through the filter.
  if (query.noteId) where.push({ noteId: query.noteId, note: { is: readableNotesWhere(access) } });
  if (query.takeawayId) where.push({ takeawayId: query.takeawayId, note: { is: readableNotesWhere(access) } });
  if (query.priority) where.push({ priority: query.priority === "none" ? null : query.priority });
  if (query.dueFrom) where.push({ dueDate: { gte: dayDate(query.dueFrom) } });
  if (query.dueTo) where.push({ dueDate: { lte: dayDate(query.dueTo) } });
  if (query.hasDueDate !== undefined) where.push({ dueDate: query.hasDueDate ? { not: null } : null });
  if (query.words.length) where.push({ id: { in: await taskIdsMatching(access.workspaceId, query.words) } });

  // The counts use these filters, without status, overdue and due today.
  const countsPromise = countsFor(where, today);

  const list = [...where];
  if (query.column) list.push(columnWhere[query.column]);
  else if (query.status !== "all") list.push({ status: query.status });
  if (query.overdue !== undefined) {
    list.push(
      query.overdue
        ? { status: "open", dueDate: { lt: dayDate(today) } }
        : { OR: [{ status: "completed" }, { dueDate: null }, { dueDate: { gte: dayDate(today) } }] },
    );
  }
  if (query.dueToday !== undefined) {
    list.push(query.dueToday ? { status: "open", dueDate: dayDate(today) } : { NOT: { status: "open", dueDate: dayDate(today) } });
  }
  const totalPromise = query.column ? prisma.task.count({ where: { AND: [...list] } }) : undefined;
  if (query.cursor) list.push(afterCursor(decodeCursor(query.cursor, query.sort, query.order), query.sort, query.order));

  const [rows, counts, total] = await Promise.all([
    prisma.task.findMany({ where: { AND: list }, orderBy: orderBy(query.sort, query.order), take: query.limit + 1, select: taskSelect }),
    countsPromise,
    totalPromise,
  ]);
  const page = rows.slice(0, query.limit);
  return {
    tasks: page.map((row) => toItem(access, row, today)),
    nextCursor: rows.length > query.limit ? encodeCursor(query.sort, query.order, page[page.length - 1]) : null,
    counts,
    ...(total === undefined ? {} : { total }),
  };
}

// The tasks of a note the caller can read (else 404), and only the ones they can read: open
// first, soonest due first, then by priority.
export async function listNoteTasks(access: WorkspaceAccess, noteId: number, today?: string): Promise<{ tasks: NoteTaskItem[] }> {
  await assertCanReadNote(access, noteId);
  const day = resolveToday(today);
  const rows = await prisma.task.findMany({
    where: { AND: [readableTasksWhere(access), { noteId }] },
    orderBy: [{ status: "asc" }, ...orderBy("dueDate", "asc")],
    take: NOTE_TASKS_MAX,
    select: noteTaskSelect,
  });
  return { tasks: rows.map((row) => ({ ...toItem(access, row, day), checklist: row.subtasks })) };
}

// ---------------------------------------------------------------------------
// Helpers for the calendar and the dashboard (see TASKS.md). Both apply the read rules.

export type TaskRangeFilters = {
  status?: "open" | "completed" | "all";
  // involved (default): tasks userId created or is assigned to; readable: every task the caller can read.
  scope?: "involved" | "readable";
  // me (userId), unassigned, or a member's id. Left out: anyone.
  assignee?: "me" | "unassigned" | number;
  // Folded words (foldText) that must all be in the title, as the Tasks list search.
  words?: string[];
  // The caller's date for isOverdue / isDueToday (default: the server's UTC date).
  today?: string;
  // At most this many, soonest first (default 1000, maximum 5000; the calendar asks for one
  // more than it shows, to know when it is truncated).
  limit?: number;
};

// Tasks with a due date from `from` to `to` (YYYY-MM-DD, both included), soonest first, then by priority.
// Always inside readableTasksWhere: the filters only narrow it.
export async function listTasksForRange(
  access: WorkspaceAccess,
  userId: number,
  from: string,
  to: string,
  filters: TaskRangeFilters = {},
): Promise<TaskListItem[]> {
  const where: Prisma.TaskWhereInput[] = [readableTasksWhere(access), { dueDate: { gte: dayDate(from), lte: dayDate(to) } }];
  if ((filters.scope ?? "involved") === "involved") where.push({ OR: [{ createdById: userId }, { assignedToId: userId }] });
  if (filters.status && filters.status !== "all") where.push({ status: filters.status });
  if (filters.assignee !== undefined) {
    where.push({ assignedToId: filters.assignee === "me" ? userId : filters.assignee === "unassigned" ? null : filters.assignee });
  }
  if (filters.words?.length) where.push({ id: { in: await taskIdsMatching(access.workspaceId, filters.words) } });
  const rows = await prisma.task.findMany({
    where: { AND: where },
    orderBy: orderBy("dueDate", "asc"),
    take: Math.min(Math.max(filters.limit ?? 1000, 1), 5000),
    select: taskSelect,
  });
  const today = filters.today ?? utcToday();
  return rows.map((row) => toItem(access, row, today));
}

// The counts of the tasks assigned to userId that the caller can read.
export async function getTaskCountsForUser(access: WorkspaceAccess, userId: number, today = utcToday()): Promise<TaskCounts> {
  return countsFor([readableTasksWhere(access), { assignedToId: userId }], today);
}

// The dashboard's "My tasks" (see DASHBOARD.md): tasks the caller is responsible for, meaning
// assigned to them, or created by them and assigned to nobody. Always inside readableTasksWhere.
export function myTasksWhere(access: WorkspaceAccess): Prisma.TaskWhereInput {
  return {
    AND: [
      readableTasksWhere(access),
      { OR: [{ assignedToId: access.userId }, { createdById: access.userId, assignedToId: null }] },
    ],
  };
}

// Counts and the next open tasks (soonest due first, overdue first, no due date last; the same date by priority).
export async function getMyTaskSummary(access: WorkspaceAccess, today: string, next = 5): Promise<MyTaskSummary> {
  const mine = myTasksWhere(access);
  const count = (extra: Prisma.TaskWhereInput) => prisma.task.count({ where: { AND: [mine, extra] } });
  const weekAgo = dayDate(addDays(today, -6));
  const [open, overdue, dueToday, dueNext7Days, completedLast7Days, assignedToOthers, rows] = await Promise.all([
    count({ status: "open" }),
    count({ status: "open", dueDate: { lt: dayDate(today) } }),
    count({ status: "open", dueDate: dayDate(today) }),
    count({ status: "open", dueDate: { gt: dayDate(today), lte: dayDate(addDays(today, 7)) } }),
    count({ status: "completed", completedAt: { gte: weekAgo } }),
    // Open tasks the caller created for someone else (readable: the caller created them).
    prisma.task.count({
      where: { AND: [readableTasksWhere(access), { createdById: access.userId, status: "open", assignedToId: { not: null } }, { NOT: { assignedToId: access.userId } }] },
    }),
    prisma.task.findMany({
      where: { AND: [mine, { status: "open" }] },
      orderBy: orderBy("dueDate", "asc"),
      take: next,
      select: taskSelect,
    }),
  ]);
  return {
    counts: { open, overdue, dueToday, dueNext7Days, completedLast7Days, assignedToOthers },
    next: rows.map((row) => toItem(access, row, today)),
  };
}

// "My day" (MY_DAY.md): the same "my tasks", in several workspaces at once. Each workspace has its
// own rules in the OR, so a task only comes through the access of its own workspace.
const myTasksAcross = (accesses: NamedAccess[]): Prisma.TaskWhereInput => ({ OR: accesses.map(myTasksWhere) });

function toMyDayTask(accesses: NamedAccess[], row: TaskRow, today: string): MyDayTask {
  const access = accesses.find((a) => a.workspaceId === row.workspaceId)!;
  const workspace = { id: access.workspaceId, name: access.workspaceName, personal: access.type === "personal" };
  return { ...toItem(access, row, today), workspace };
}

// A page of them by due date (none last), then priority, then oldest first; total counts every page.
export async function listMyTasksAcross(
  accesses: NamedAccess[],
  extra: Prisma.TaskWhereInput,
  today: string,
  limit: number,
  cursor: string | null,
): Promise<MyDayPage> {
  const where = [myTasksAcross(accesses), extra];
  const after = cursor ? [afterCursor(decodeCursor(cursor, "dueDate", "asc"), "dueDate", "asc")] : [];
  const [rows, total] = await Promise.all([
    prisma.task.findMany({ where: { AND: [...where, ...after] }, orderBy: orderBy("dueDate", "asc"), take: limit + 1, select: taskSelect }),
    prisma.task.count({ where: { AND: where } }),
  ]);
  const page = rows.slice(0, limit);
  return {
    tasks: page.map((row) => toMyDayTask(accesses, row, today)),
    nextCursor: rows.length > limit ? encodeCursor("dueDate", "asc", page[page.length - 1]) : null,
    total,
  };
}

// The ones among these ids that are the caller's, by id.
export async function myTasksById(accesses: NamedAccess[], ids: number[], today: string): Promise<Map<number, MyDayTask>> {
  const rows = ids.length
    ? await prisma.task.findMany({ where: { AND: [myTasksAcross(accesses), { id: { in: ids } }] }, select: taskSelect })
    : [];
  return new Map(rows.map((row) => [row.id, toMyDayTask(accesses, row, today)]));
}

// ---------------------------------------------------------------------------
// Due-soon reminders

// One TASK_DUE_SOON to the assignee of each open task due today or tomorrow (the server's UTC
// dates), once per due date: the task is claimed and marked (dueSoonNotifiedFor = its due date)
// in one UPDATE, so two runs (or two servers) can't both send it. Changing the due date or the
// assignee clears the mark. Deactivated assignees are skipped. `userIds` limits it to some
// assignees (used by the tests). Returns how many reminders were sent.
export async function sendDueSoonReminders(now = new Date(), userIds?: number[]): Promise<number> {
  const today = utcToday(now);
  const tomorrow = addDays(today, 1);
  const only = userIds ? Prisma.sql`AND t.assigned_to = ANY(${userIds}::int[])` : Prisma.empty;
  const claimed = await prisma.$queryRaw<{ id: number; assignedToId: number; title: string; workspaceId: number; dueDate: Date; priority: TaskPriority | null }[]>`
    UPDATE tasks t SET due_soon_notified_for = t.due_date
    FROM users u
    WHERE u.id = t.assigned_to AND u.is_active
      AND t.status = 'open'
      AND t.due_date BETWEEN ${today}::date AND ${tomorrow}::date
      AND (t.due_soon_notified_for IS NULL OR t.due_soon_notified_for <> t.due_date)
      ${only}
    RETURNING t.id, t.assigned_to AS "assignedToId", t.title, t.workspace_id AS "workspaceId", t.due_date AS "dueDate", t.priority`;
  if (!claimed.length) return 0;
  const workspaces = await prisma.workspace.findMany({
    where: { id: { in: [...new Set(claimed.map((row) => row.workspaceId))] } },
    select: { id: true, name: true },
  });
  const nameOf = new Map(workspaces.map((w) => [w.id, w.name]));
  return createNotifications(
    claimed.map((row) => ({
      userId: row.assignedToId,
      type: "TASK_DUE_SOON" as const,
      taskId: row.id,
      payload: {
        taskId: row.id,
        taskTitle: safeName(row.title),
        workspaceId: row.workspaceId,
        workspaceName: safeName(nameOf.get(row.workspaceId) ?? ""),
        dueDate: dayString(row.dueDate),
        priority: row.priority,
      },
    })),
  );
}

// Runs the reminders at startup and then every hour. unref() lets the process exit.
export function scheduleDueSoonReminders(): NodeJS.Timeout {
  const run = () =>
    void sendDueSoonReminders().catch((error: unknown) => {
      console.error("Task reminders failed:", error instanceof Error ? error.name : typeof error);
    });
  run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
  return timer;
}
