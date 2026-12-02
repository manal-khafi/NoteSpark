import type { WorkspaceRole } from "./workspaceTypes";

export type TeamRole = "lead" | "member";

// One member of a team workspace, from GET /api/workspaces/:workspaceId/members.
// `email` is only sent to workspace admins.
export type Member = {
  id: number;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  isOwner: boolean;
  joinedAt: string;
  teams: { id: number; name: string; role: TeamRole }[];
  email?: string;
};
