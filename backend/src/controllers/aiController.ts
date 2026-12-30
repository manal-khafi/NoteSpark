import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { NOTE_NOT_FOUND, parseId } from "../services/accessService";
import { effectiveAiLevel, getNoteAiLevel } from "../services/aiLevelService";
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

// The level in effect and whose setting decided it: { level, limitedBy }, nothing else.
export async function getAiLevelForNote(req: Request, res: Response) {
  res.json(await getNoteAiLevel(workspaceAccessOf(req), noteId(req)));
}

// The same for a note that isn't saved yet: its author is the caller.
export async function getAiLevelForNewNote(req: Request, res: Response) {
  res.json(await effectiveAiLevel(workspaceAccessOf(req), null));
}

export async function getStatus(_req: Request, res: Response) {
  res.json(await getAiStatus());
}
