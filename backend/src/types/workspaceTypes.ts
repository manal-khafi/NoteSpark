import type { WorkspaceRole, WorkspaceType } from "@prisma/client";
import type { AccessSummary } from "./accessTypes";

// One of the caller's workspaces, as listed by GET /api/workspaces.
export type WorkspaceSummary = {
  id: number;
  name: string;
  description: string | null;
  type: WorkspaceType;
  role: WorkspaceRole;
  isOwner: boolean;
  memberCount: number;
  createdAt: Date;
};

// Returned by GET /api/workspaces/:workspaceId: the workspace and the caller's access to it.
export type WorkspaceDetails = {
  workspace: Omit<WorkspaceSummary, "role" | "isOwner">;
  access: AccessSummary;
};
