import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { NOTE_NOT_FOUND, parseId } from "../services/accessService";
import {
  TASK_NOT_FOUND,
  createTask,
  deleteTask,
  getTask,
  listNoteTasks,
  listTasks,
  setTaskStatus,
  updateTask,
} from "../services/taskService";
import { addSubtask, deleteSubtask, updateSubtask } from "../services/subtaskService";
import { HttpError } from "../utils/errorUtils";
import { isCalendarDate, listTasksQuery } from "../validators/taskValidator";

// A malformed id gets the same 404 as a missing one.
function taskId(req: Request): number {
  const id = parseId(req.params.taskId);
  if (!id) throw new HttpError(404, TASK_NOT_FOUND);
  return id;
}

// ?today=YYYY-MM-DD: the caller's date, for overdue, due today and the next date of a repeating
// task (see TASKS.md).
function todayOf(req: Request): string | undefined {
  const today = req.query.today;
  if (today === undefined) return undefined;
  if (typeof today !== "string" || !isCalendarDate(today)) throw new HttpError(400, "Invalid today date.");
  return today;
}

export async function getTasks(req: Request, res: Response) {
  const query = listTasksQuery.safeParse(req.query);
  if (!query.success) throw new HttpError(400, query.error.issues[0]?.message ?? "Invalid request.");
  res.json(await listTasks(workspaceAccessOf(req), query.data));
}

export async function postTask(req: Request, res: Response) {
  res.status(201).json({ task: await createTask(workspaceAccessOf(req), req.body) });
}

export async function getOneTask(req: Request, res: Response) {
  res.json({ task: await getTask(workspaceAccessOf(req), taskId(req), todayOf(req)) });
}

export async function patchTask(req: Request, res: Response) {
  res.json(await updateTask(workspaceAccessOf(req), taskId(req), req.body, todayOf(req)));
}

export async function completeTask(req: Request, res: Response) {
  res.json(await setTaskStatus(workspaceAccessOf(req), taskId(req), "completed", todayOf(req)));
}

export async function reopenTask(req: Request, res: Response) {
  res.json(await setTaskStatus(workspaceAccessOf(req), taskId(req), "open", todayOf(req)));
}

export async function removeTask(req: Request, res: Response) {
  await deleteTask(workspaceAccessOf(req), taskId(req));
  res.status(204).end();
}

// The checklist: each change answers with all of it.
export async function postSubtask(req: Request, res: Response) {
  res.status(201).json({ checklist: await addSubtask(workspaceAccessOf(req), taskId(req), req.body) });
}

export async function patchSubtask(req: Request, res: Response) {
  res.json({ checklist: await updateSubtask(workspaceAccessOf(req), taskId(req), parseId(req.params.subtaskId), req.body) });
}

export async function removeSubtask(req: Request, res: Response) {
  res.json({ checklist: await deleteSubtask(workspaceAccessOf(req), taskId(req), parseId(req.params.subtaskId)) });
}

export async function getNoteTasks(req: Request, res: Response) {
  const noteId = parseId(req.params.noteId);
  if (!noteId) throw new HttpError(404, NOTE_NOT_FOUND);
  res.json(await listNoteTasks(workspaceAccessOf(req), noteId, todayOf(req)));
}
