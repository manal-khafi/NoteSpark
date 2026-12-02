import type { TeamRole, WorkspaceRole } from "@prisma/client";
import type { WorkspaceSummary } from "./workspaceTypes";

// One invitation in the admin list. A pending invitation past its expiry is shown as expired.
// The token and its hash are never part of it.
export type InvitationSummary = {
  id: number;
  email: string;
  workspaceRole: WorkspaceRole;
  team: { id: number; name: string } | null;
  teamRole: TeamRole | null;
  status: "pending" | "expired";
  invitedBy: { firstName: string; lastName: string };
  createdAt: Date;
  expiresAt: Date;
};

export type InvitationEmailStatus = "sent" | "failed";

// The result for one address of POST /invitations. `link` is only returned to the admin who
// made the request, so they can copy it.
export type InvitationResult =
  | { email: string; status: "alreadyMember" | "alreadyInvited" }
  | { email: string; status: InvitationEmailStatus; invitation: InvitationSummary; link: string };

// What the invitee sees before accepting (GET /api/invitations/preview).
export type InvitationPreview = {
  workspaceName: string;
  inviterFirstName: string;
  email: string;
  workspaceRole: WorkspaceRole;
  team: { name: string; role: TeamRole } | null;
  expiresAt: Date;
};

export type AcceptedInvitation = {
  workspace: WorkspaceSummary;
  alreadyMember: boolean;
  // A team was chosen but has been deleted since: the user joined the workspace only.
  teamRemoved: boolean;
};
