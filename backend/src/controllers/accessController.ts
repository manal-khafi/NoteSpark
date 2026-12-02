import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { getAccessSummary } from "../services/accessService";

// The caller's role, ownership, workspace type, teams and permissions in this workspace.
export async function getWorkspaceAccess(req: Request, res: Response) {
  res.json(await getAccessSummary(workspaceAccessOf(req)));
}
