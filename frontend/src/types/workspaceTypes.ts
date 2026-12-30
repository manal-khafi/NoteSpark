import type { AiLevel } from "./aiTypes";

export type WorkspaceType = "personal" | "team";
export type WorkspaceRole = "admin" | "member";

// One of the user's workspaces, from GET /api/workspaces.
export type Workspace = {
  id: number;
  name: string;
  description: string | null;
  type: WorkspaceType;
  aiLevel: AiLevel;
  role: WorkspaceRole;
  isOwner: boolean;
  memberCount: number;
  createdAt: string;
};

// The user's access to one workspace, from GET /api/workspaces/:workspaceId/access.
export type WorkspaceAccess = {
  workspaceId: number;
  type: WorkspaceType;
  role: WorkspaceRole;
  isOwner: boolean;
  teams: { id: number; name: string; role: "lead" | "member" }[];
  permissions: {
    manageMembers: boolean;
    manageTeams: boolean;
    invite: boolean;
    manageWorkspaceSettings: boolean;
    viewAuditLog: boolean;
    updateWorkspace: boolean;
    deleteWorkspace: boolean;
  };
};

export type WorkspaceInput = {
  name: string;
  description: string;
};
