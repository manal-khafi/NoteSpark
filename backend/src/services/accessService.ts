import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  canAssignTaskToOthers,
  canBeTaskAssignee,
  canCreateTask,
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
export const ASSIGNEE_CANNOT_READ = "Choose someone who can access this note.";
export const ASSIGNEE_DEACTIVATED = "This member’s account is deactivated. Choose someone else.";

// Assigning a task (new or existing) to assigneeId; null means unassigned. Same rules as
// canAssignTask, with clear errors:
// - note not readable by the caller: 404;
// - assigning to yourself or nobody: allowed when the caller can create tasks on the note;
// - assigning to someone else: 403 unless the caller may (canAssignTaskToOthers). Only then is
//   the assignee looked up, so other callers cannot probe who is in the workspace:
//   400 when they are not a member, 400 when they are a member who cannot read the note.
export async function assertCanAssignTask(
  access: WorkspaceAccess,
  noteId: number,
  assigneeId: number | null,
): Promise<NoteResource> {
  const note = await assertNotePolicy(access, noteId, canCreateTask);
  if (assigneeId === null || assigneeId === access.userId) return note;

  if (!canAssignTaskToOthers(access, note)) throw new HttpError(403, FORBIDDEN);

  const assigneeAccess = await loadWorkspaceAccess(assigneeId, access.workspaceId);
  if (!assigneeAccess) throw new HttpError(400, ASSIGNEE_NOT_MEMBER);
  const assigneeAccount = await prisma.user.findUniqueOrThrow({ where: { id: assigneeId }, select: { isActive: true } });
  if (!assigneeAccount.isActive) throw new HttpError(400, ASSIGNEE_DEACTIVATED, "MEMBER_DEACTIVATED");
  if (!canBeTaskAssignee(note, { userId: assigneeId, access: assigneeAccess, isActive: assigneeAccount.isActive })) {
    throw new HttpError(400, ASSIGNEE_CANNOT_READ);
  }
  return note;
}

// Creating a task on a note, optionally assigned (same rules as assertCanAssignTask).
export async function assertCanCreateTask(
  access: WorkspaceAccess,
  noteId: number,
  assigneeId: number | null = null,
): Promise<NoteResource> {
  return assertCanAssignTask(access, noteId, assigneeId);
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
