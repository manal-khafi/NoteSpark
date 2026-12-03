import type { Request, Response } from "express";
import { workspaceAccessOf } from "../middlewares/accessMiddleware";
import { canViewAuditLog } from "../policies/accessPolicies";
import { listAccountActivity, listWorkspaceAudit } from "../services/auditService";
import { FORBIDDEN, WORKSPACE_NOT_FOUND } from "../services/accessService";
import type { AuditAction, AuditCategory } from "../types/auditTypes";
import { HttpError } from "../utils/errorUtils";
import { activityQuery, workspaceAuditQuery } from "../validators/auditValidator";

function parse<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new HttpError(400, result.error.issues[0]?.message ?? "Invalid request.");
  return result.data;
}

// Workspace admins of a team workspace. A Personal workspace has no activity log: 404.
export async function getWorkspaceAudit(req: Request, res: Response) {
  const access = workspaceAccessOf(req);
  if (access.type === "personal") throw new HttpError(404, WORKSPACE_NOT_FOUND);
  if (!canViewAuditLog(access)) throw new HttpError(403, FORBIDDEN);
  const query = parse(workspaceAuditQuery, req.query);
  res.json(
    await listWorkspaceAudit(access.workspaceId, {
      ...query,
      action: query.action as AuditAction | AuditCategory | null,
    }),
  );
}

// The caller's own account events only.
export async function getMyActivity(req: Request, res: Response) {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  res.json(await listAccountActivity(req.user.id, parse(activityQuery, req.query)));
}
