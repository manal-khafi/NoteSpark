import { Router } from "express";
import {
  deleteTeamMember,
  getTeamMembers,
  getTeams,
  patchTeam,
  patchTeamMember,
  postTeam,
  postTeamMember,
  removeTeam,
} from "../controllers/teamController";
import { loadWorkspaceContext, requireTeamLead, requireWorkspaceRole } from "../middlewares/accessMiddleware";
import { requireAuth } from "../middlewares/authMiddleware";
import { validateBody } from "../middlewares/validateMiddleware";
import { addTeamMemberSchema, changeTeamMemberRoleSchema, teamNameSchema } from "../validators/teamValidator";

// Mounted at /api/workspaces/:workspaceId. A team of another workspace is always 404.
// Roles are checked before the body; the services check everything again inside a transaction.
export const teamRoutes = Router({ mergeParams: true });
const member = [requireAuth, loadWorkspaceContext];
const admin = [...member, requireWorkspaceRole("admin")];

teamRoutes.get("/teams", ...member, getTeams);
teamRoutes.post("/teams", ...admin, validateBody(teamNameSchema), postTeam);
teamRoutes.patch("/teams/:teamId", ...admin, validateBody(teamNameSchema), patchTeam);
teamRoutes.delete("/teams/:teamId", ...admin, removeTeam);
teamRoutes.get("/teams/:teamId/members", ...member, getTeamMembers);
// requireTeamLead: the team's lead or a workspace admin (404 for a team of another workspace).
teamRoutes.post("/teams/:teamId/members", ...member, requireTeamLead, validateBody(addTeamMemberSchema), postTeamMember);
teamRoutes.patch(
  "/teams/:teamId/members/:userId",
  ...admin,
  validateBody(changeTeamMemberRoleSchema),
  patchTeamMember,
);
teamRoutes.delete("/teams/:teamId/members/:userId", ...member, deleteTeamMember);
