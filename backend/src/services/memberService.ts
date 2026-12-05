import type { Prisma, WorkspaceRole } from "@prisma/client";
import bcrypt from "bcryptjs";
import { prisma } from "../lib/prismaClient";
import { unassignMemberTasks } from "./taskService";
import {
  canReceiveNewWork,
  canChangeMemberRole,
  canLeaveWorkspace,
  canRemoveMember,
  canTransferOwnership,
  canViewMembers,
} from "../policies/accessPolicies";
import type { MemberResource, WorkspaceAccess } from "../types/accessTypes";
import type { MemberSummary } from "../types/memberTypes";
import { HttpError } from "../utils/errorUtils";
import { FORBIDDEN, lockWorkspaceAccess } from "./accessService";
import { record } from "./auditService";
import {
  notifyOwnershipTransferred,
  notifyRemovedFromWorkspace,
  notifyRoleChanged,
  notifySafely,
} from "./notificationService";
import { MAX_OWNED_TEAM_WORKSPACES } from "./workspaceService";

export const MEMBER_NOT_FOUND = "Member not found.";
export const PERSONAL_NO_MEMBERS = "Your Personal space has no members to manage.";
export const SELF_ROLE_CHANGE = "You can’t change your own role.";
export const SELF_REMOVE = "To leave this workspace, use Leave workspace.";
export const OWNER_PROTECTED = "The owner can’t be demoted or removed. Transfer ownership first.";
export const OWNER_MUST_TRANSFER = "Transfer ownership to another member before leaving this workspace.";
export const CANNOT_LEAVE_PERSONAL = "You can’t leave your Personal space.";
export const INCORRECT_PASSWORD = "The password is incorrect. Please try again.";
export const TRANSFER_TO_SELF = "Choose another member to become the owner.";
export const TARGET_OWNS_TOO_MANY = "This member already owns 10 team workspaces and can’t own another one.";
export const OWNERSHIP_CHANGED = "The workspace changed. Please try again.";
export const MEMBER_DEACTIVATED = "This member’s account is deactivated.";

const isAdmin = (access: WorkspaceAccess) => access.role === "admin";

// Any member of a team workspace. Ordered: owner, admins, then members, each by name.
export async function listMembers(access: WorkspaceAccess): Promise<MemberSummary[]> {
  if (!canViewMembers(access)) throw new HttpError(403, PERSONAL_NO_MEMBERS);
  const withEmail = isAdmin(access);
  const rows = await prisma.workspaceMember.findMany({
    where: { workspaceId: access.workspaceId },
    orderBy: [
      { isOwner: "desc" },
      { role: "asc" },
      { user: { firstName: "asc" } },
      { user: { lastName: "asc" } },
      { userId: "asc" },
    ],
    select: {
      role: true,
      isOwner: true,
      joinedAt: true,
      user: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          avatarUrl: true,
          isActive: true,
          email: withEmail,
          teamMemberships: {
            where: { team: { workspaceId: access.workspaceId } },
            orderBy: { team: { name: "asc" } },
            select: { role: true, team: { select: { id: true, name: true } } },
          },
        },
      },
    },
  });
  return rows.map(({ role, isOwner, joinedAt, user }) => ({
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    avatarUrl: user.avatarUrl,
    role,
    isOwner,
    joinedAt,
    teams: user.teamMemberships.map(({ role: teamRole, team }) => ({ ...team, role: teamRole })),
    deactivated: !user.isActive,
    // Only selected (and only returned) for workspace admins.
    ...(withEmail && user.email ? { email: user.email } : {}),
  }));
}

async function findMember(
  tx: Prisma.TransactionClient,
  workspaceId: number,
  userId: number,
): Promise<MemberResource | null> {
  return tx.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
    select: { workspaceId: true, userId: true, role: true, isOwner: true },
  });
}

// The member's access goes; their notes stay. Used by remove and leave.
// - their team memberships in this workspace are deleted;
// - tasks of this workspace assigned to them become unassigned (their creators keep them), and
//   their reminders about those tasks are removed; tasks they created stay as they are;
// - their notes are kept: private ones stay readable by nobody, team ones stay with the team.
async function removeMembership(tx: Prisma.TransactionClient, workspaceId: number, userId: number) {
  await tx.teamMember.deleteMany({ where: { userId, team: { workspaceId } } });
  await unassignMemberTasks(tx, workspaceId, userId);
  await tx.workspaceMember.delete({ where: { workspaceId_userId: { workspaceId, userId } } });
}

// Admins only (requireWorkspaceRole runs first); checked again inside the transaction.
// A target who is not a member of this workspace (or of any) gets 404.
async function assertCanActOnMember(
  tx: Prisma.TransactionClient,
  access: WorkspaceAccess,
  userId: number,
  selfMessage: string,
  policy: (access: WorkspaceAccess, member: MemberResource) => boolean,
): Promise<MemberResource> {
  const fresh = await lockWorkspaceAccess(tx, access);
  if (!canViewMembers(fresh)) throw new HttpError(403, PERSONAL_NO_MEMBERS);
  if (!isAdmin(fresh)) throw new HttpError(403, FORBIDDEN);
  const member = await findMember(tx, fresh.workspaceId, userId);
  if (!member) throw new HttpError(404, MEMBER_NOT_FOUND);
  if (member.userId === fresh.userId) throw new HttpError(403, selfMessage);
  if (member.isOwner) throw new HttpError(403, OWNER_PROTECTED);
  if (!policy(fresh, member)) throw new HttpError(403, FORBIDDEN);
  return member;
}

export async function changeMemberRole(access: WorkspaceAccess, userId: number, role: WorkspaceRole) {
  const { result, previousRole } = await prisma.$transaction(async (tx) => {
    const member = await assertCanActOnMember(tx, access, userId, SELF_ROLE_CHANGE, canChangeMemberRole);
    const updated = await tx.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId: access.workspaceId, userId } },
      data: { role },
      select: { userId: true, role: true, isOwner: true },
    });
    if (member.role !== role) {
      await record(
        {
          workspaceId: access.workspaceId,
          actorId: access.userId,
          action: "MEMBER_ROLE_CHANGED",
          entityType: "member",
          entityId: userId,
          targetUserId: userId,
          metadata: { fromRole: member.role, toRole: role },
        },
        tx,
      );
    }
    return { result: { id: updated.userId, role: updated.role, isOwner: updated.isOwner }, previousRole: member.role };
  });
  // Only when the role really changed.
  if (previousRole !== role) await notifySafely(() => notifyRoleChanged(access, userId, role));
  return result;
}

export async function removeMember(access: WorkspaceAccess, userId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const member = await assertCanActOnMember(tx, access, userId, SELF_REMOVE, canRemoveMember);
    await removeMembership(tx, access.workspaceId, userId);
    await record(
      {
        workspaceId: access.workspaceId,
        actorId: access.userId,
        action: "MEMBER_REMOVED",
        entityType: "member",
        entityId: userId,
        targetUserId: userId,
        metadata: { role: member.role },
      },
      tx,
    );
  });
  await notifySafely(() => notifyRemovedFromWorkspace(access, userId));
}

// Any member except the owner (409: transfer first). A personal workspace cannot be left.
export async function leaveWorkspace(access: WorkspaceAccess): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    if (fresh.type === "personal") throw new HttpError(403, CANNOT_LEAVE_PERSONAL);
    if (fresh.isOwner) throw new HttpError(409, OWNER_MUST_TRANSFER, "OWNER_MUST_TRANSFER");
    if (!canLeaveWorkspace(fresh)) throw new HttpError(403, FORBIDDEN);
    await removeMembership(tx, fresh.workspaceId, fresh.userId);
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "MEMBER_LEFT",
        entityType: "member",
        entityId: fresh.userId,
        metadata: { role: fresh.role },
      },
      tx,
    );
  });
}

// The owner only. Accounts with a password confirm with it; Google-only accounts (no password)
// confirm in the dialog only. The target becomes admin and owner; the previous owner stays admin.
export async function transferOwnership(
  access: WorkspaceAccess,
  targetId: number,
  password: string | undefined,
): Promise<void> {
  if (access.type === "personal") throw new HttpError(403, "Your Personal space can’t be transferred.");
  if (!canTransferOwnership(access)) throw new HttpError(403, FORBIDDEN);

  const caller = await prisma.user.findUniqueOrThrow({
    where: { id: access.userId },
    select: { passwordHash: true },
  });
  if (caller.passwordHash) {
    const valid = password ? await bcrypt.compare(password, caller.passwordHash) : false;
    if (!valid) throw new HttpError(400, INCORRECT_PASSWORD, "PASSWORD_INCORRECT");
  }

  await prisma.$transaction(async (tx) => {
    const fresh = await lockWorkspaceAccess(tx, access);
    if (!canTransferOwnership(fresh)) throw new HttpError(403, FORBIDDEN);
    if (targetId === fresh.userId) throw new HttpError(400, TRANSFER_TO_SELF);
    const target = await findMember(tx, fresh.workspaceId, targetId);
    if (!target) throw new HttpError(404, MEMBER_NOT_FOUND);
    const targetAccount = await tx.user.findUniqueOrThrow({ where: { id: targetId }, select: { isActive: true } });
    if (!canReceiveNewWork(targetAccount)) throw new HttpError(400, MEMBER_DEACTIVATED, "MEMBER_DEACTIVATED");

    // The 10-workspace limit applies to the new owner too.
    const owned = await tx.workspaceMember.count({
      where: { userId: targetId, isOwner: true, workspace: { type: "team" } },
    });
    if (owned >= MAX_OWNED_TEAM_WORKSPACES) {
      throw new HttpError(409, TARGET_OWNS_TOO_MANY, "WORKSPACE_LIMIT");
    }

    const previous = await tx.workspaceMember.updateMany({
      where: { workspaceId: fresh.workspaceId, userId: fresh.userId, isOwner: true },
      data: { isOwner: false, role: "admin" },
    });
    if (previous.count !== 1) throw new HttpError(409, OWNERSHIP_CHANGED);
    await tx.workspaceMember.update({
      where: { workspaceId_userId: { workspaceId: fresh.workspaceId, userId: targetId } },
      data: { isOwner: true, role: "admin" },
    });
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: "OWNERSHIP_TRANSFERRED",
        entityType: "member",
        entityId: targetId,
        targetUserId: targetId,
        // The new owner becomes an admin if they were a member.
        metadata: { previousRole: target.role },
      },
      tx,
    );
  });
  await notifySafely(() => notifyOwnershipTransferred(access, targetId));
}
