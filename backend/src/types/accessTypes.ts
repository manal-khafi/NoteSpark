import type { TaskStatus, TeamRole, Visibility, WorkspaceRole, WorkspaceType } from "@prisma/client";

// The caller's access to one workspace, loaded by loadWorkspaceAccess from the logged-in
// user (never from ids sent by the client). Policies only look at this and the resource.
export type WorkspaceAccess = {
  userId: number;
  workspaceId: number;
  type: WorkspaceType;
  role: WorkspaceRole;
  isOwner: boolean;
  // Teams of this workspace the caller belongs to.
  teams: { teamId: number; role: TeamRole }[];
};

// Set by requireTeamMember / requireTeamLead for routes with :teamId.
export type TeamAccess = {
  teamId: number;
  // The caller's role in the team, or null for a workspace admin who is not in the team.
  role: TeamRole | null;
  viaWorkspaceAdmin: boolean;
};

// The fields of a note that access decisions need.
export type NoteResource = {
  id: number;
  userId: number;
  workspaceId: number;
  teamId: number | null;
  visibility: Visibility;
};

// The fields of a tag that access decisions need. Tags are personal to one user in one workspace.
export type TagResource = {
  id: number;
  userId: number;
  workspaceId: number;
};

// A task with what its policies need: its people, and its source note (null when it has none,
// or when the note was deleted).
export type TaskResource = {
  id: number;
  workspaceId: number;
  createdById: number;
  assignedToId: number | null;
  status: TaskStatus;
  // The creator deleted their account, so they can't manage it any more.
  creatorDeleted?: boolean;
  note: NoteResource | null;
};

export type TeamResource = {
  id: number;
  workspaceId: number;
};

// A user's membership of a team, for the team member policies.
export type TeamMemberResource = {
  teamId: number;
  workspaceId: number;
  userId: number;
  role: TeamRole;
};

export type MemberResource = {
  userId: number;
  workspaceId: number;
  role: WorkspaceRole;
  isOwner: boolean;
};

// Who a task would be assigned to: the user id, and their own access to the workspace
// (null when they are not a member), so the same read rule applies to them as to anyone.
export type TaskAssignee = {
  userId: number;
  access: WorkspaceAccess | null;
  // false for a deactivated account, which keeps its memberships but can't be given new work.
  isActive?: boolean;
};

// An account that someone wants to give a team place or a task to.
export type AccountStatus = { isActive: boolean };

// A team workspace the user owns, with how many members it has (the owner included).
export type OwnedWorkspace = { id: number; name: string; type: "personal" | "team"; memberCount: number };

// Returned by GET /api/workspaces/:workspaceId/access.
export type AccessSummary = {
  workspaceId: number;
  type: WorkspaceType;
  role: WorkspaceRole;
  isOwner: boolean;
  teams: { id: number; name: string; role: TeamRole }[];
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
