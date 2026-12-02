import type { TeamAccess, WorkspaceAccess } from "./accessTypes";
import type { AuthUser } from "./authTypes";

declare global {
  namespace Express {
    interface Request {
      // Set by requireAuth for every authenticated request.
      user?: AuthUser;
      // Set by loadWorkspaceContext on routes with :workspaceId.
      workspaceAccess?: WorkspaceAccess;
      // Set by requireTeamMember / requireTeamLead on routes with :teamId.
      teamAccess?: TeamAccess;
    }
  }
}

export {};
