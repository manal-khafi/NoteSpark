import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import {
  createTeamWorkspace,
  deleteWorkspace,
  getWorkspaceDetails,
  listWorkspacesFor,
  updateWorkspace,
} from "../services/workspaceService";
import { HttpError } from "../utils/errorUtils";

// The user always comes from the session (requireAuth), never from the request body.
function sessionUserId(req: Request): number {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  return req.user.id;
}

export async function listWorkspaces(req: Request, res: Response) {
  res.json({ workspaces: await listWorkspacesFor(sessionUserId(req)) });
}

export async function createWorkspace(req: Request, res: Response) {
  res.status(201).json({ workspace: await createTeamWorkspace(sessionUserId(req), req.body) });
}

export async function getWorkspace(req: Request, res: Response) {
  res.json(await getWorkspaceDetails(workspaceAccessOf(req)));
}

export async function patchWorkspace(req: Request, res: Response) {
  res.json({ workspace: await updateWorkspace(workspaceAccessOf(req), req.body) });
}

export async function removeWorkspace(req: Request, res: Response) {
  await deleteWorkspace(workspaceAccessOf(req), req.body.confirmName);
  res.status(204).end();
}
