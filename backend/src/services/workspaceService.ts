import { prisma } from "../lib/prismaClient";
import { canDeleteWorkspace, canUpdateWorkspace } from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import type { WorkspaceDetails, WorkspaceSummary } from "../types/workspaceTypes";
import { HttpError } from "../utils/errorUtils";
import { record } from "./auditService";
import { notifySafely, removeWorkspaceNotifications } from "./notificationService";
import type { CreateWorkspaceInput, UpdateWorkspaceInput } from "../validators/workspaceValidator";
import { FORBIDDEN, WORKSPACE_NOT_FOUND, getAccessSummary } from "./accessService";

// Each user can own at most this many team workspaces (their Personal space is not counted).
export const MAX_OWNED_TEAM_WORKSPACES = 10;
export const WORKSPACE_LIMIT_MESSAGE =
  "You can own up to 10 team workspaces. Delete one you no longer need to create another.";
export const PERSONAL_NOT_EDITABLE = "Your Personal space can’t be renamed or edited.";
export const PERSONAL_NOT_DELETABLE = "Your Personal space can’t be deleted.";
export const CONFIRM_NAME_MISMATCH = "Type the workspace name exactly to confirm.";

export const workspaceSelect = {
  id: true,
  name: true,
  description: true,
  type: true,
  aiLevel: true,
  createdAt: true,
  _count: { select: { members: true } },
} as const;

type SelectedWorkspace = {
  id: number;
  name: string;
  description: string | null;
  type: WorkspaceSummary["type"];
  aiLevel: WorkspaceSummary["aiLevel"];
  createdAt: Date;
  _count: { members: number };
};

export function toWorkspace({ _count, ...workspace }: SelectedWorkspace) {
  return { ...workspace, memberCount: _count.members };
}

// The caller's workspaces only: Personal first (the enum orders personal before team), then by name.
export async function listWorkspacesFor(userId: number): Promise<WorkspaceSummary[]> {
  const memberships = await prisma.workspaceMember.findMany({
    where: { userId },
    orderBy: [{ workspace: { type: "asc" } }, { workspace: { name: "asc" } }, { workspaceId: "asc" }],
    select: { role: true, isOwner: true, workspace: { select: workspaceSelect } },
  });
  return memberships.map(({ role, isOwner, workspace }) => ({ ...toWorkspace(workspace), role, isOwner }));
}

// Always a team workspace: the only Personal space is the one created with the account.
// The caller becomes its owner and admin, in the same transaction.
export async function createTeamWorkspace(userId: number, input: CreateWorkspaceInput): Promise<WorkspaceSummary> {
  return prisma.$transaction(async (tx) => {
    // Locks the user's row, so two requests at the same moment cannot both pass the limit.
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
    const owned = await tx.workspaceMember.count({
      where: { userId, isOwner: true, workspace: { type: "team" } },
    });
    if (owned >= MAX_OWNED_TEAM_WORKSPACES) {
      throw new HttpError(409, WORKSPACE_LIMIT_MESSAGE, "WORKSPACE_LIMIT");
    }
    const workspace = await tx.workspace.create({
      data: {
        name: input.name,
        description: input.description ?? null,
        type: "team",
        members: { create: { userId, role: "admin", isOwner: true } },
      },
      select: workspaceSelect,
    });
    await record(
      {
        workspaceId: workspace.id,
        actorId: userId,
        action: "WORKSPACE_CREATED",
        entityType: "workspace",
        entityId: workspace.id,
        metadata: { workspaceName: workspace.name },
      },
      tx,
    );
    return { ...toWorkspace(workspace), role: "admin" as const, isOwner: true };
  });
}

export async function getWorkspaceDetails(access: WorkspaceAccess): Promise<WorkspaceDetails> {
  const workspace = await prisma.workspace.findUnique({
    where: { id: access.workspaceId },
    select: workspaceSelect,
  });
  if (!workspace) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return { workspace: toWorkspace(workspace), access: await getAccessSummary(access) };
}

// Admins of a team workspace. A personal workspace gets its own clear 403.
export function assertCanUpdateWorkspace(access: WorkspaceAccess): void {
  if (access.type === "personal") throw new HttpError(403, PERSONAL_NOT_EDITABLE);
  if (!canUpdateWorkspace(access)) throw new HttpError(403, FORBIDDEN);
}

// The owner of a team workspace, never another admin, never a personal workspace.
export function assertCanDeleteWorkspace(access: WorkspaceAccess): void {
  if (access.type === "personal") throw new HttpError(403, PERSONAL_NOT_DELETABLE);
  if (!canDeleteWorkspace(access)) throw new HttpError(403, FORBIDDEN);
}

export async function updateWorkspace(access: WorkspaceAccess, input: UpdateWorkspaceInput) {
  assertCanUpdateWorkspace(access);
  const workspace = await prisma.$transaction(async (tx) => {
    const before = await tx.workspace.findUniqueOrThrow({
      where: { id: access.workspaceId },
      select: { name: true, description: true, aiLevel: true },
    });
    const updated = await tx.workspace.update({
      where: { id: access.workspaceId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.aiLevel !== undefined ? { aiLevel: input.aiLevel } : {}),
      },
      select: workspaceSelect,
    });
    // Only what really changed. The description's text is never logged.
    const renamed = before.name !== updated.name;
    const descriptionChanged = before.description !== updated.description;
    if (renamed || descriptionChanged) {
      await record(
        {
          workspaceId: access.workspaceId,
          actorId: access.userId,
          action: "WORKSPACE_UPDATED",
          entityType: "workspace",
          entityId: access.workspaceId,
          metadata: {
            ...(renamed ? { fromName: before.name, toName: updated.name } : {}),
            descriptionChanged,
          },
        },
        tx,
      );
    }
    // Its own entry, so the activity log always says when the AI level changed.
    if (before.aiLevel !== updated.aiLevel) {
      await record(
        {
          workspaceId: access.workspaceId,
          actorId: access.userId,
          action: "WORKSPACE_UPDATED",
          entityType: "workspace",
          entityId: access.workspaceId,
          metadata: { fromAiLevel: before.aiLevel, toAiLevel: updated.aiLevel },
        },
        tx,
      );
    }
    return updated;
  });
  return { ...toWorkspace(workspace), role: access.role, isOwner: access.isOwner };
}

// The owner of a team workspace, after typing its exact name. Everything in the workspace
// (members, teams, invitations, notes with their tasks, tags and audit log) goes with it through
// the database cascades, in one transaction.
export async function deleteWorkspace(access: WorkspaceAccess, confirmName: string): Promise<void> {
  assertCanDeleteWorkspace(access);

  await prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.findUnique({
      where: { id: access.workspaceId },
      select: { name: true },
    });
    if (!workspace) throw new HttpError(404, WORKSPACE_NOT_FOUND);
    if (workspace.name !== confirmName) {
      throw new HttpError(400, CONFIRM_NAME_MISMATCH, "CONFIRM_NAME_MISMATCH");
    }
    // Checked again inside the delete, in case the workspace was renamed or the ownership
    // changed since the access was loaded.
    const deleted = await tx.workspace.deleteMany({
      where: {
        id: access.workspaceId,
        type: "team",
        name: confirmName,
        members: { some: { userId: access.userId, isOwner: true } },
      },
    });
    if (deleted.count !== 1) throw new HttpError(409, "The workspace changed. Please try again.");
    // The workspace's own entries go with it (cascade). This one is kept without a workspace,
    // so the deletion itself stays on record (it is not shown in any screen).
    await record(
      {
        workspaceId: null,
        actorId: access.userId,
        action: "WORKSPACE_DELETED",
        entityType: "workspace",
        entityId: access.workspaceId,
        metadata: { workspaceName: workspace.name },
      },
      tx,
    );
  });
  // Its notifications would point nowhere.
  await notifySafely(() => removeWorkspaceNotifications(access.workspaceId));
}
