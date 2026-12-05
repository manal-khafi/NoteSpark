import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { NOTE_NOT_FOUND, parseId } from "../services/accessService";
import { createNote, deleteNote, duplicateNote, getNote, listNotes, updateNote } from "../services/noteService";
import { HttpError } from "../utils/errorUtils";
import { listNotesQuery } from "../validators/noteValidator";

// A malformed id gets the same 404 as a missing one.
function noteId(req: Request): number {
  const id = parseId(req.params.noteId);
  if (!id) throw new HttpError(404, NOTE_NOT_FOUND);
  return id;
}

export async function getNotes(req: Request, res: Response) {
  const query = listNotesQuery.safeParse(req.query);
  if (!query.success) throw new HttpError(400, query.error.issues[0]?.message ?? "Invalid request.");
  res.json(await listNotes(workspaceAccessOf(req), query.data));
}

export async function postNote(req: Request, res: Response) {
  res.status(201).json({ note: await createNote(workspaceAccessOf(req), req.body) });
}

export async function getOneNote(req: Request, res: Response) {
  res.json({ note: await getNote(workspaceAccessOf(req), noteId(req)) });
}

export async function patchNote(req: Request, res: Response) {
  res.json({ note: await updateNote(workspaceAccessOf(req), noteId(req), req.body) });
}

export async function removeNote(req: Request, res: Response) {
  await deleteNote(workspaceAccessOf(req), noteId(req));
  res.status(204).end();
}

export async function postDuplicate(req: Request, res: Response) {
  res.status(201).json({ note: await duplicateNote(workspaceAccessOf(req), noteId(req), req.body.title) });
}
