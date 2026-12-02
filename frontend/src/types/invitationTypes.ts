import type { TeamRole } from "./memberTypes";
import type { Workspace, WorkspaceRole } from "./workspaceTypes";

// One invitation in the admin list. No token, hash or link is ever part of it.
export type Invitation = {
  id: number;
  email: string;
  workspaceRole: WorkspaceRole;
  team: { id: number; name: string } | null;
  teamRole: TeamRole | null;
  status: "pending" | "expired";
  invitedBy: { firstName: string; lastName: string };
  createdAt: string;
  expiresAt: string;
};

// The result for one address of POST /invitations. `link` is only sent to the admin.
export type InvitationResult =
  | { email: string; status: "alreadyMember" | "alreadyInvited" }
  | { email: string; status: "sent" | "failed"; invitation: Invitation; link: string };

export type InvitationInput = {
  emails: string[];
  workspaceRole: WorkspaceRole;
  teamId: number | null;
  teamRole: TeamRole | null;
  language: "en" | "fr" | "ar";
};

// What the invitee sees before accepting.
export type InvitationPreview = {
  workspaceName: string;
  inviterFirstName: string;
  email: string;
  workspaceRole: WorkspaceRole;
  team: { name: string; role: TeamRole } | null;
  expiresAt: string;
};

export type AcceptedInvitation = {
  workspace: Workspace;
  alreadyMember: boolean;
  teamRemoved: boolean;
};
