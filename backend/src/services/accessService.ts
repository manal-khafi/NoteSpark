import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  canBeTaskAssignee,
  canDeleteNote,
  canDeleteWorkspace,
  canEditNote,
  canInvite,
  canManageMembers,
  canManageTeams,
  canManageWorkspaceSettings,
  canReadNote,
  canUpdateWorkspace,
  canViewAuditLog,
} from "../policies/accessPolicies";
import type { AccessSummary, NoteResource, WorkspaceAccess } from "../types/accessTypes";
import { HttpError } from "../utils/errorUtils";

// One message for "does not exist" and "not allowed", so ids reveal nothing.
export const WORKSPACE_NOT_FOUND = "Workspace not found.";
export const TEAM_NOT_FOUND = "Team not found.";
export const NOTE_NOT_FOUND = "Note not found.";
export const FORBIDDEN = "You don’t have permission to do this.";

// Route ids are positive integers; anything else is treated as not found.
export function parseId(value: unknown): number | null {
  if (typeof value !== "string" || !/^[1-9]\d{0,9}$/.test(value)) return null;
  const id = Number(value);
  return id <= 2_147_483_647 ? id : null; // Postgres INTEGER
}

// The caller's membership of a workspace, with their teams in it; null when the workspace
// does not exist or the caller is not a member (the two cases are not told apart).
// Pass a transaction client to read it inside a transaction.
export async function loadWorkspaceAccess(
  userId: number,
  workspaceId: number,
  db: Prisma.TransactionClient = prisma,
): Promise<WorkspaceAccess | null> {
  const membership = await db.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { role: true, isOwner: true, workspace: { select: { type: true } } },
  });
  if (!membership) return null;
  const teams = await db.teamMember.findMany({
    where: { userId, team: { workspaceId } },
    select: { teamId: true, role: true },
    orderBy: { teamId: "asc" },
  });
  return {
    userId,
    workspaceId,
    type: membership.workspace.type,
    role: membership.role,
    isOwner: membership.isOwner,
    teams,
  };
}

// The caller's access in every workspace they are a member of now, with its name: two queries,
// however many workspaces there are.
export type NamedAccess = WorkspaceAccess & { workspaceName: string };
export async function loadAllAccesses(userId: number): Promise<NamedAccess[]> {
  const [memberships, teams] = await Promise.all([
    prisma.workspaceMember.findMany({
      where: { userId },
      select: { workspaceId: true, role: true, isOwner: true, workspace: { select: { type: true, name: true } } },
      orderBy: { workspaceId: "asc" },
    }),
    prisma.teamMember.findMany({
      where: { userId },
      select: { teamId: true, role: true, team: { select: { workspaceId: true } } },
      orderBy: { teamId: "asc" },
    }),
  ]);
  return memberships.map((m) => ({
    userId,
    workspaceId: m.workspaceId,
    type: m.workspace.type,
    role: m.role,
    isOwner: m.isOwner,
    teams: teams.filter((t) => t.team.workspaceId === m.workspaceId).map(({ teamId, role }) => ({ teamId, role })),
    workspaceName: m.workspace.name,
  }));
}

export async function getAccessSummary(access: WorkspaceAccess): Promise<AccessSummary> {
  const teams = await prisma.teamMember.findMany({
    where: { userId: access.userId, team: { workspaceId: access.workspaceId } },
    select: { role: true, team: { select: { id: true, name: true } } },
    orderBy: { team: { name: "asc" } },
  });
  return {
    workspaceId: access.workspaceId,
    type: access.type,
    role: access.role,
    isOwner: access.isOwner,
    teams: teams.map(({ team, role }) => ({ id: team.id, name: team.name, role })),
    permissions: {
      manageMembers: canManageMembers(access),
      manageTeams: canManageTeams(access),
      invite: canInvite(access),
      manageWorkspaceSettings: canManageWorkspaceSettings(access),
      viewAuditLog: canViewAuditLog(access),
      updateWorkspace: canUpdateWorkspace(access),
      deleteWorkspace: canDeleteWorkspace(access),
    },
  };
}

// ---------------------------------------------------------------------------
// Notes: load one in the caller's workspace and enforce a policy.

const noteResourceSelect = {
  id: true,
  userId: true,
  workspaceId: true,
  teamId: true,
  visibility: true,
} as const;

// Only looks inside the caller's workspace, so a note id from another workspace is not found.
async function findNoteInWorkspace(access: WorkspaceAccess, noteId: number) {
  return prisma.note.findFirst({
    where: { id: noteId, workspaceId: access.workspaceId },
    select: noteResourceSelect,
  });
}

// canReadNote as a database filter, for lists and counts: notes of this workspace that are the
// caller's own, or team notes of a team they belong to (any team note for workspace admins).
// Keep it in step with canReadNote; tests/tagRoutes.test.ts checks that they agree.
export function readableNotesWhere(access: WorkspaceAccess): Prisma.NoteWhereInput {
  const teamNotes: Prisma.NoteWhereInput =
    access.role === "admin"
      ? { visibility: "team" }
      : { visibility: "team", teamId: { in: access.teams.map((team) => team.teamId) } };
  return { workspaceId: access.workspaceId, OR: [{ userId: access.userId }, teamNotes] };
}

// canReadTask as a database filter: tasks of this workspace the caller created or is assigned
// to, or whose source note they can read (readableNotesWhere). Keep it in step with
// canReadTask; tests/taskRoutes.test.ts checks that they agree.
export function readableTasksWhere(access: WorkspaceAccess): Prisma.TaskWhereInput {
  return {
    workspaceId: access.workspaceId,
    OR: [{ createdById: access.userId }, { assignedToId: access.userId }, { note: { is: readableNotesWhere(access) } }],
  };
}

// A note the caller cannot read gets the same 404 as a note that does not exist.
export async function assertCanReadNote(access: WorkspaceAccess, noteId: number): Promise<NoteResource> {
  const note = await findNoteInWorkspace(access, noteId);
  if (!note || !canReadNote(access, note)) throw new HttpError(404, NOTE_NOT_FOUND);
  return note;
}

// Not readable: 404 (as above). Readable but not editable: 403, since the caller already
// knows the note exists.
export async function assertCanEditNote(access: WorkspaceAccess, noteId: number): Promise<NoteResource> {
  const note = await assertCanReadNote(access, noteId);
  if (!canEditNote(access, note)) throw new HttpError(403, FORBIDDEN);
  return note;
}

export async function assertCanDeleteNote(access: WorkspaceAccess, noteId: number): Promise<NoteResource> {
  const note = await assertCanReadNote(access, noteId);
  if (!canDeleteNote(access, note)) throw new HttpError(403, FORBIDDEN);
  return note;
}

// Generic form for other note policies (for example canAssignTask): 404 when unreadable,
// 403 when readable but the policy refuses.
export async function assertNotePolicy(
  access: WorkspaceAccess,
  noteId: number,
  policy: (access: WorkspaceAccess, note: NoteResource) => boolean,
): Promise<NoteResource> {
  const note = await assertCanReadNote(access, noteId);
  if (!policy(access, note)) throw new HttpError(403, FORBIDDEN);
  return note;
}

// ---------------------------------------------------------------------------
// Tasks

export const ASSIGNEE_NOT_MEMBER = "Choose a member of this workspace.";
export const ASSIGNEE_DEACTIVATED = "This member’s account is deactivated. Choose someone else.";
export const ASSIGNEE_PERSONAL = "In your Personal space, tasks can only be assigned to you.";

// Checks that a task can go to assigneeId in the caller's workspace (canBeTaskAssignee), with
// clear errors: 400 when they are not a member, MEMBER_DEACTIVATED for a deactivated account,
// and 400 for anyone but the owner in a Personal workspace. Whether the caller may assign at
// all is checked before (canAssignTask). Pass a transaction client to check inside one.
export async function assertTaskAssignee(
  access: WorkspaceAccess,
  assigneeId: number,
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  if (access.type === "personal" && assigneeId !== access.userId) throw new HttpError(400, ASSIGNEE_PERSONAL);
  const assigneeAccess = await loadWorkspaceAccess(assigneeId, access.workspaceId, db);
  if (!assigneeAccess) throw new HttpError(400, ASSIGNEE_NOT_MEMBER);
  const account = await db.user.findUniqueOrThrow({ where: { id: assigneeId }, select: { isActive: true } });
  if (!account.isActive) throw new HttpError(400, ASSIGNEE_DEACTIVATED, "MEMBER_DEACTIVATED");
  if (!canBeTaskAssignee(access.workspaceId, { userId: assigneeId, access: assigneeAccess, isActive: account.isActive })) {
    throw new HttpError(400, assigneeAccess.type === "personal" ? ASSIGNEE_PERSONAL : ASSIGNEE_NOT_MEMBER);
  }
}

// Locks the workspace row for the rest of the transaction, so changes to its members and teams
// happen one at a time, and reloads the caller's access (it may have changed since the request
// started). A caller who is no longer a member gets the usual 404.
export async function lockWorkspaceAccess(
  tx: Prisma.TransactionClient,
  access: WorkspaceAccess,
): Promise<WorkspaceAccess> {
  await tx.$queryRaw`SELECT id FROM workspaces WHERE id = ${access.workspaceId} FOR UPDATE`;
  const fresh = await loadWorkspaceAccess(access.userId, access.workspaceId, tx);
  if (!fresh) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return fresh;
}

// A team of the caller's workspace, or a 404 (also for a team id from another workspace).
export async function findTeamInWorkspace(
  access: WorkspaceAccess,
  teamId: number,
  db: Prisma.TransactionClient = prisma,
) {
  return db.team.findFirst({
    where: { id: teamId, workspaceId: access.workspaceId },
    select: { id: true, workspaceId: true },
  });
}
