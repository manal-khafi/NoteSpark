import type { TeamRole, WorkspaceRole } from "@prisma/client";

// One member of a workspace, from GET /api/workspaces/:workspaceId/members.
// `email` is only present for workspace admins.
export type MemberSummary = {
  id: number;
  firstName: string;
  lastName: string;
  avatarUrl: string | null;
  role: WorkspaceRole;
  isOwner: boolean;
  joinedAt: Date;
  teams: { id: number; name: string; role: TeamRole }[];
  // true when the account is deactivated: the membership stays, shown with a badge.
  deactivated: boolean;
  email?: string;
};
