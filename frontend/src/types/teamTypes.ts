import type { TeamRole } from "./memberTypes";

// One team, from GET /api/workspaces/:workspaceId/teams. myRole is the caller's role in it.
export type Team = {
  id: number;
  name: string;
  memberCount: number;
  myRole: TeamRole | null;
  // Admins only: notes of this team whose authors deleted their account (deleted with the team).
  deletedAuthorNotes?: number;
  createdAt: string;
};

// One member of a team. `email` is only sent to workspace admins.
export type TeamMember = {
  id: number;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  role: TeamRole;
  joinedAt: string;
  // A deactivated account keeps its place; shown with a badge, never offered for new work.
  deactivated: boolean;
  email?: string;
};
