import type { TeamRole } from "@prisma/client";

// One team, from GET /api/workspaces/:workspaceId/teams. myRole is the caller's role in it.
export type TeamSummary = {
  id: number;
  name: string;
  memberCount: number;
  myRole: TeamRole | null;
  createdAt: Date;
};

// One member of a team. `email` is only present for workspace admins.
export type TeamMemberSummary = {
  id: number;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  role: TeamRole;
  joinedAt: Date;
  email?: string;
};
