import type { TeamRole } from "./memberTypes";

// One team, from GET /api/workspaces/:workspaceId/teams. myRole is the caller's role in it.
export type Team = {
  id: number;
  name: string;
  memberCount: number;
  myRole: TeamRole | null;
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
  email?: string;
};
