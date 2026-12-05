import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { NOTE_NOT_FOUND, parseId } from "../services/accessService";
import { applyStructure, getAiStatus, previewStructure } from "../services/aiService";
import { HttpError } from "../utils/errorUtils";

// A malformed id gets the same 404 as a missing one.
function noteId(req: Request): number {
  const id = parseId(req.params.noteId);
  if (!id) throw new HttpError(404, NOTE_NOT_FOUND);
  return id;
}

// Suggestions only: the note is not changed.
export async function postStructureNote(req: Request, res: Response) {
  res.json(await previewStructure(workspaceAccessOf(req), noteId(req), req.body));
}

export async function postApplyStructure(req: Request, res: Response) {
  res.json(await applyStructure(workspaceAccessOf(req), noteId(req), req.body));
}

export async function getStatus(_req: Request, res: Response) {
  res.json(await getAiStatus());
}
