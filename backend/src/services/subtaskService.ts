import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { canEditTask } from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import { SUBTASKS_MAX, type SubtaskItem } from "../types/taskTypes";
import { HttpError } from "../utils/errorUtils";
import type { CreateSubtaskInput, UpdateSubtaskInput } from "../validators/taskValidator";
import { TASK_EDIT_FORBIDDEN, checklistSelect, freshAccess, lockedReadableTask, resourceOf } from "./taskService";

// The checklist of a task (TASKS.md, Checklist). Whoever reads the task reads it (getTask); whoever
// can edit the task (canEditTask) changes it. Each change answers with the whole checklist as it is
// now, so the app also gets what someone else just changed. Nothing is logged or notified.

export const SUBTASK_NOT_FOUND = "Subtask not found.";
export const SUBTASK_LIMIT_REACHED = `A task can have up to ${SUBTASKS_MAX} subtasks.`;

const notFound = () => new HttpError(404, SUBTASK_NOT_FOUND, "SUBTASK_NOT_FOUND");

// The task stays locked until the change is saved: one change at a time, so the limit holds.
async function change(
  access: WorkspaceAccess,
  taskId: number,
  apply: (tx: Prisma.TransactionClient, count: number) => Promise<unknown>,
): Promise<SubtaskItem[]> {
  return prisma.$transaction(async (tx) => {
    const fresh = await freshAccess(tx, access);
    const row = await lockedReadableTask(tx, fresh, taskId);
    if (!canEditTask(fresh, resourceOf(row))) throw new HttpError(403, TASK_EDIT_FORBIDDEN, "TASK_EDIT_FORBIDDEN");
    await apply(tx, row.subtasks.length);
    // Work has started on it: reopening the task before it no longer removes it (TASKS.md).
    if (row.repeatUntouched) await tx.task.update({ where: { id: taskId }, data: { repeatUntouched: false } });
    return tx.subtask.findMany({ where: { taskId }, ...checklistSelect });
  });
}

export const addSubtask = (access: WorkspaceAccess, taskId: number, input: CreateSubtaskInput) =>
  change(access, taskId, async (tx, count) => {
    if (count >= SUBTASKS_MAX) throw new HttpError(409, SUBTASK_LIMIT_REACHED, "SUBTASK_LIMIT_REACHED");
    await tx.subtask.create({ data: { taskId, title: input.title } });
  });

// Only inside its own task: another task's subtask is a 404, like one that was deleted.
export const updateSubtask = (access: WorkspaceAccess, taskId: number, subtaskId: number | null, input: UpdateSubtaskInput) =>
  change(access, taskId, async (tx) => {
    if (!subtaskId) throw notFound();
    const { count } = await tx.subtask.updateMany({ where: { id: subtaskId, taskId }, data: input });
    if (!count) throw notFound();
  });

export const deleteSubtask = (access: WorkspaceAccess, taskId: number, subtaskId: number | null) =>
  change(access, taskId, async (tx) => {
    if (!subtaskId) throw notFound();
    const { count } = await tx.subtask.deleteMany({ where: { id: subtaskId, taskId } });
    if (!count) throw notFound();
  });
