import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { NOTE_NOT_FOUND, parseId } from "../services/accessService";
import {
  TAG_LIMITS,
  TAG_NOT_FOUND,
  attachTagByName,
  createTag,
  deleteTag,
  listTags,
  replaceNoteTags,
  updateTag,
} from "../services/tagService";
import { suggestTags } from "../services/tagSuggestionService";
import { HttpError } from "../utils/errorUtils";

// A malformed id gets the same 404 as a missing one.
function tagId(req: Request): number {
  const id = parseId(req.params.tagId);
  if (!id) throw new HttpError(404, TAG_NOT_FOUND);
  return id;
}

function noteId(req: Request): number {
  const id = parseId(req.params.noteId);
  if (!id) throw new HttpError(404, NOTE_NOT_FOUND);
  return id;
}

export async function getTags(req: Request, res: Response) {
  res.json({ tags: await listTags(workspaceAccessOf(req)), limits: TAG_LIMITS });
}

export async function postTag(req: Request, res: Response) {
  res.status(201).json({ tag: await createTag(workspaceAccessOf(req), req.body) });
}

export async function patchTag(req: Request, res: Response) {
  res.json({ tag: await updateTag(workspaceAccessOf(req), tagId(req), req.body) });
}

export async function removeTag(req: Request, res: Response) {
  await deleteTag(workspaceAccessOf(req), tagId(req));
  res.status(204).end();
}

export async function putNoteTags(req: Request, res: Response) {
  res.json({ tags: await replaceNoteTags(workspaceAccessOf(req), noteId(req), req.body.tagIds) });
}

export async function postNoteTag(req: Request, res: Response) {
  const result = await attachTagByName(workspaceAccessOf(req), noteId(req), req.body);
  res.status(result.created ? 201 : 200).json(result);
}

// Suggestions only: nothing is saved.
export async function postSuggestTags(req: Request, res: Response) {
  res.json(await suggestTags(workspaceAccessOf(req), noteId(req), req.body));
}
