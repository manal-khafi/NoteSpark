import type { WorkspaceRole } from "@prisma/client";
import type { Request, RequestHandler } from "express";
import { teamRoleOf } from "../policies/accessPolicies";
import {
  FORBIDDEN,
  TEAM_NOT_FOUND,
  WORKSPACE_NOT_FOUND,
  findTeamInWorkspace,
  loadWorkspaceAccess,
  parseId,
} from "../services/accessService";
import type { WorkspaceAccess } from "../types/accessTypes";
import { HttpError } from "../utils/errorUtils";

// Usage, after requireAuth, on routes with :workspaceId (and :teamId):
//   router.get("/:workspaceId/settings", requireAuth, loadWorkspaceContext, requireWorkspaceRole("admin"), handler)
//   router.post("/:workspaceId/teams/:teamId/members", requireAuth, loadWorkspaceContext, requireTeamLead, handler)
// In a nested router, create it with Router({ mergeParams: true }) so :workspaceId is visible.

// Loads the logged-in user's membership of :workspaceId into req.workspaceAccess.
// An unknown workspace and one the user does not belong to both get the same 404.
export const loadWorkspaceContext: RequestHandler = async (req, _res, next) => {
  if (!req.user) throw new HttpError(401, "Please log in to continue.");
  const workspaceId = parseId(req.params.workspaceId);
  const access = workspaceId ? await loadWorkspaceAccess(req.user.id, workspaceId) : null;
  if (!access) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  req.workspaceAccess = access;
  next();
};

// The workspace access set by loadWorkspaceContext; a route without it is a programming error.
export function workspaceAccessOf(req: Request): WorkspaceAccess {
  if (!req.workspaceAccess) throw new Error("loadWorkspaceContext must run before this handler.");
  return req.workspaceAccess;
}

// Members already know the workspace exists, so a missing role is a 403.
export function requireWorkspaceRole(...roles: WorkspaceRole[]): RequestHandler {
  return (req, _res, next) => {
    if (!roles.includes(workspaceAccessOf(req).role)) throw new HttpError(403, FORBIDDEN);
    next();
  };
}

// For routes with :teamId. The team must belong to the workspace in the route (otherwise 404,
// as for an unknown team). Workspace admins are allowed for team actions without being in the team.
function teamContext(requireLead: boolean): RequestHandler {
  return async (req, _res, next) => {
    const access = workspaceAccessOf(req);
    const teamId = parseId(req.params.teamId);
    const team = teamId ? await findTeamInWorkspace(access, teamId) : null;
    if (!team) throw new HttpError(404, TEAM_NOT_FOUND);

    const role = teamRoleOf(access, team.id);
    const isAdmin = access.role === "admin";
    const allowedByTeam = requireLead ? role === "lead" : role !== null;
    if (!allowedByTeam && !isAdmin) throw new HttpError(403, FORBIDDEN);

    req.teamAccess = { teamId: team.id, role, viaWorkspaceAdmin: !allowedByTeam };
    next();
  };
}

export const requireTeamMember = teamContext(false);
export const requireTeamLead = teamContext(true);
