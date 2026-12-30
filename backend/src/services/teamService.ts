import { Prisma } from "@prisma/client";
import type { TeamRole } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  canAddTeamMember,
  canChangeTeamMemberRole,
  canManageTeamMembers,
  canManageTeams,
  canRemoveTeamMember,
  canReceiveNewWork,
} from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import type { TeamMemberSummary, TeamSummary } from "../types/teamTypes";
import { HttpError } from "../utils/errorUtils";
import { FORBIDDEN, TEAM_NOT_FOUND, findTeamInWorkspace, lockWorkspaceAccess } from "./accessService";
import { record } from "./auditService";
import { MEMBER_DEACTIVATED } from "./memberService";
import {
  notifyAddedToTeam,
  notifyRemovedFromTeam,
  notifySafely,
  notifyTeamDeleted,
  notifyTeamRoleChanged,
} from "./notificationService";

async function teamName(tx: Prisma.TransactionClient, teamId: number): Promise<string> {
  return (await tx.team.findUniqueOrThrow({ where: { id: teamId }, select: { name: true } })).name;
}

export const PERSONAL_NO_TEAMS = "Your Personal space has no teams.";
export const TEAM_NAME_TAKEN = "A team with this name already exists in this workspace.";
export const TEAM_MEMBER_NOT_FOUND = "This person isn’t in this team.";
export const ALREADY_IN_TEAM = "This person is already in this team.";
export const NOT_WORKSPACE_MEMBER = "Choose a member of this workspace.";
export const ONLY_ADMINS_ADD_LEADS = "Only workspace admins can add a Team Lead.";

const isAdmin = (access: WorkspaceAccess) => access.role === "admin";

// Any member. A personal workspace has no teams, so its list is empty.
export async function listTeams(access: WorkspaceAccess): Promise<TeamSummary[]> {
  if (access.type === "personal") return [];
  const teams = await prisma.team.findMany({
    where: { workspaceId: access.workspaceId },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, createdAt: true, _count: { select: { members: true } } },
  });
  const orphans = isAdmin(access)
    ? await prisma.note.groupBy({
        by: ["teamId"],
        where: { workspaceId: access.workspaceId, teamId: { not: null }, user: { deletedAt: { not: null } } },
        _count: { _all: true },
      })
    : [];
  const orphansOf = (teamId: number) => orphans.find((row) => row.teamId === teamId)?._count._all ?? 0;
  return teams.map(({ _count, ...team }) => ({
    ...team,
    ...(orphansOf(team.id) ? { deletedAuthorNotes: orphansOf(team.id) } : {}),
    memberCount: _count.members,
    myRole: access.teams.find((t) => t.teamId === team.id)?.role ?? null,
  }));
}

// Team names are unique in a workspace, whatever their case. The workspace row is locked by
// the caller, so two requests cannot both pass this check.
async function assertNameFree(tx: Prisma.TransactionClient, workspaceId: number, name: string, exceptId?: number) {
  const existing = await tx.team.findFirst({
    where: {
      workspaceId,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: { id: true },
  });
  if (existing) throw new HttpError(409, TEAM_NAME_TAKEN, "TEAM_NAME_TAKEN");
}

function assertCanManageTeams(access: WorkspaceAccess) {
  if (access.type === "personal") throw new HttpError(403, PERSONAL_NO_TEAMS);
  if (!canManageTeams(access)) throw new HttpError(403, FORBIDDEN);
}

async function teamOr404(tx: Prisma.TransactionClient, access: WorkspaceAccess, teamId: number) {
  const team = await findTeamInWorkspace(access, teamId, tx);
  if (!team) throw new HttpError(404, TEAM_NOT_FOUND);
  return team;
}

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function createTeam(access: WorkspaceAccess, name: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const fresh = await lockWorkspaceAccess(tx, access);
      assertCanManageTeams(fresh);
      await assertNameFree(tx, fresh.workspaceId, name);
      const team = await tx.team.create({
        data: { workspaceId: fresh.workspaceId, name },
        select: { id: true, name: true, createdAt: true },
      });
      await record(
        {
          workspaceId: fresh.workspaceId,
          actorId: fresh.userId,
          action: "TEAM_CREATED",
          entityType: "team",
          entityId: team.id,
          metadata: { teamId: team.id, teamName: team.name },
        },
        tx,
      );
      return { ...team, memberCount: 0, myRole: null };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, TEAM_NAME_TAKEN, "TEAM_NAME_TAKEN");
    throw error;
  }
}

export async function renameTeam(access: WorkspaceAccess, teamId: number, name: string) {
  try {
    return await prisma.$transaction(async (tx) => {
      const fresh = await lockWorkspaceAccess(tx, access);
      const team = await teamOr404(tx, fresh, teamId);
      assertCanManageTeams(fresh);
      await assertNameFree(tx, fresh.workspaceId, name, team.id);
      const before = await teamName(tx, team.id);
      const updated = await tx.team.update({ where: { id: team.id }, data: { name }, select: { id: true, name: true } });
      if (before !== updated.name) {
        await record(
          {
            workspaceId: fresh.workspaceId,
            actorId: fresh.userId,
            action: "TEAM_UPDATED",
            entityType: "team",
            entityId: team.id,
            metadata: { teamId: team.id, fromName: before, toName: updated.name, teamName: updated.name },
          },
          tx,
        );
      }
      return updated;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, TEAM_NAME_TAKEN, "TEAM_NAME_TAKEN");
    throw error;
  }
}

// Notes shared with the team go back to private (and lose the team) first, then the team and
// its memberships are deleted. Notes of other teams are not touched. Notes whose author deleted
// their account are deleted instead: as private notes nobody could ever read them.
export async function deleteTeam(access: WorkspaceAccess, teamId: number): Promise<{ notesMadePrivate: number }> {
  const deleted = await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    const team = await teamOr404(tx, fresh, teamId);
    assertCanManageTeams(fresh);
    const name = await teamName(tx, team.id);
    const members = await tx.teamMember.findMany({ where: { teamId: team.id }, select: { userId: true } });
    const orphans = await tx.note.deleteMany({
      where: { teamId: team.id, workspaceId: fresh.workspaceId, user: { deletedAt: { not: null } } },
    });
    const notes = await tx.note.updateMany({
      where: { teamId: team.id, workspaceId: fresh.workspaceId },
      data: { visibility: "private", teamId: null },
    });
    await tx.team.delete({ where: { id: team.id } });
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "TEAM_DELETED",
        entityType: "team",
        entityId: team.id,
        metadata: { teamId: team.id, teamName: name, memberCount: members.length, notesMadePrivate: notes.count, ...(orphans.count ? { notesDeleted: orphans.count } : {}) },
      },
      tx,
    );
    return { teamName: name, memberIds: members.map((m) => m.userId), notesMadePrivate: notes.count };
  });
  await notifySafely(() => notifyTeamDeleted(access, deleted));
  return { notesMadePrivate: deleted.notesMadePrivate };
}

// Any member of the workspace can see who is in a team. Leads first, then by name.
export async function listTeamMembers(access: WorkspaceAccess, teamId: number): Promise<TeamMemberSummary[]> {
  const team = await teamOr404(prisma, access, teamId);
  const withEmail = isAdmin(access);
  const rows = await prisma.teamMember.findMany({
    where: { teamId: team.id },
    orderBy: [{ role: "asc" }, { user: { firstName: "asc" } }, { user: { lastName: "asc" } }, { userId: "asc" }],
    select: {
      role: true,
      joinedAt: true,
      user: {
        select: { id: true, firstName: true, lastName: true, avatarUrl: true, isActive: true, email: withEmail },
      },
    },
  });
  return rows.map(({ role, joinedAt, user }) => ({
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
    role,
    joinedAt,
    deactivated: !user.isActive,
    ...(withEmail && user.email ? { email: user.email } : {}),
  }));
}

async function findTeamMember(tx: Prisma.TransactionClient, teamId: number, userId: number) {
  return tx.teamMember.findUnique({
    where: { teamId_userId: { teamId, userId } },
    select: { teamId: true, userId: true, role: true },
  });
}

// Workspace admins, or a lead of this team (plain members only). The person must already be a
// member of the workspace.
export async function addTeamMember(access: WorkspaceAccess, teamId: number, userId: number, role: TeamRole) {
  const { result, team } = await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    const team = await teamOr404(tx, fresh, teamId);
    if (fresh.type === "personal") throw new HttpError(403, PERSONAL_NO_TEAMS);
    if (!canManageTeamMembers(fresh, team.id)) throw new HttpError(403, FORBIDDEN);
    if (!canAddTeamMember(fresh, team.id, role)) throw new HttpError(403, ONLY_ADMINS_ADD_LEADS);

    const member = await tx.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId: fresh.workspaceId, userId } },
      select: { userId: true, user: { select: { isActive: true } } },
    });
    if (!member) throw new HttpError(400, NOT_WORKSPACE_MEMBER);
    if (!canReceiveNewWork(member.user)) throw new HttpError(400, MEMBER_DEACTIVATED, "MEMBER_DEACTIVATED");
    if (await findTeamMember(tx, team.id, userId)) throw new HttpError(409, ALREADY_IN_TEAM, "ALREADY_IN_TEAM");

    const created = await tx.teamMember.create({
      data: { teamId: team.id, userId, role },
      select: { userId: true, role: true },
    });
    const added = { teamId: team.id, teamName: await teamName(tx, team.id) };
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "TEAM_MEMBER_ADDED",
        entityType: "team",
        entityId: team.id,
        targetUserId: userId,
        metadata: { ...added, role },
      },
      tx,
    );
    return { result: { id: created.userId, role: created.role }, team: added };
  });
  await notifySafely(() => notifyAddedToTeam(access, team, userId, role));
  return result;
}

// Workspace admins only.
export async function changeTeamMemberRole(access: WorkspaceAccess, teamId: number, userId: number, role: TeamRole) {
  const { result, team, previousRole } = await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    const team = await teamOr404(tx, fresh, teamId);
    if (fresh.type === "personal") throw new HttpError(403, PERSONAL_NO_TEAMS);
    if (!canChangeTeamMemberRole(fresh)) throw new HttpError(403, FORBIDDEN);
    const target = await findTeamMember(tx, team.id, userId);
    if (!target) throw new HttpError(404, TEAM_MEMBER_NOT_FOUND);
    const updated = await tx.teamMember.update({
      where: { teamId_userId: { teamId: team.id, userId } },
      data: { role },
      select: { userId: true, role: true },
    });
    const changed = { teamId: team.id, teamName: await teamName(tx, team.id) };
    if (target.role !== role) {
      await record(
        {
          workspaceId: fresh.workspaceId,
          actorId: fresh.userId,
          action: "TEAM_ROLE_CHANGED",
          entityType: "team",
          entityId: team.id,
          targetUserId: userId,
          metadata: { ...changed, fromRole: target.role, toRole: role },
        },
        tx,
      );
    }
    return { result: { id: updated.userId, role: updated.role }, team: changed, previousRole: target.role };
  });
  // Only when the role really changed.
  if (previousRole !== role) await notifySafely(() => notifyTeamRoleChanged(access, team, userId, role));
  return result;
}

// Workspace admins; a lead for plain members of their team; anyone for themselves.
export async function removeTeamMember(access: WorkspaceAccess, teamId: number, userId: number): Promise<void> {
  const team = await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    const team = await teamOr404(tx, fresh, teamId);
    if (fresh.type === "personal") throw new HttpError(403, PERSONAL_NO_TEAMS);
    const target = await findTeamMember(tx, team.id, userId);
    if (!target) throw new HttpError(404, TEAM_MEMBER_NOT_FOUND);
    if (!canRemoveTeamMember(fresh, { ...target, workspaceId: fresh.workspaceId })) {
      throw new HttpError(403, FORBIDDEN);
    }
    await tx.teamMember.delete({ where: { teamId_userId: { teamId: team.id, userId } } });
    const removed = { teamId: team.id, teamName: await teamName(tx, team.id) };
    // Leaving a team yourself is recorded too (actor and target are the same person).
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "TEAM_MEMBER_REMOVED",
        entityType: "team",
        entityId: team.id,
        targetUserId: userId,
        metadata: { ...removed, self: userId === fresh.userId },
      },
      tx,
    );
    return removed;
  });
  // Someone leaving a team themselves is not told about it.
  await notifySafely(() => notifyRemovedFromTeam(access, team, userId));
}
