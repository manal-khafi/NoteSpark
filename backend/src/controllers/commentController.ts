import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { NOTE_NOT_FOUND, parseId } from "../services/accessService";
import {
  COMMENT_NOT_FOUND,
  createComment,
  deleteComment,
  listComments,
  listMentionable,
  updateComment,
} from "../services/commentService";
import { TASK_NOT_FOUND } from "../services/taskService";
import type { CommentTarget } from "../types/commentTypes";
import { HttpError } from "../utils/errorUtils";

// The note or the task of the path. A malformed id gets the same 404 as a missing one.
function targetOf(req: Request): CommentTarget {
  const kind = req.params.noteId !== undefined ? "note" : "task";
  const id = parseId(kind === "note" ? req.params.noteId : req.params.taskId);
  if (!id) throw new HttpError(404, kind === "note" ? NOTE_NOT_FOUND : TASK_NOT_FOUND);
  return { kind, id };
}

function commentId(req: Request): number {
  const id = parseId(req.params.commentId);
  if (!id) throw new HttpError(404, COMMENT_NOT_FOUND);
  return id;
}

export async function getComments(req: Request, res: Response) {
  const before = req.query.before === undefined ? null : parseId(req.query.before);
  if (req.query.before !== undefined && !before) throw new HttpError(400, "Invalid cursor.");
  res.json(await listComments(workspaceAccessOf(req), targetOf(req), before));
}

export async function getMentionable(req: Request, res: Response) {
  res.json({ people: await listMentionable(workspaceAccessOf(req), targetOf(req)) });
}

export async function postComment(req: Request, res: Response) {
  res.status(201).json({ comment: await createComment(workspaceAccessOf(req), targetOf(req), req.body.body) });
}

export async function patchComment(req: Request, res: Response) {
  res.json({ comment: await updateComment(workspaceAccessOf(req), targetOf(req), commentId(req), req.body.body) });
}

export async function removeComment(req: Request, res: Response) {
  await deleteComment(workspaceAccessOf(req), targetOf(req), commentId(req));
  res.status(204).end();
}
