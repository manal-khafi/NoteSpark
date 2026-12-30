import type { Prisma, TeamRole, WorkspaceRole } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { canNotifyAbout, canReadCommentParent, canSeeNotification, notificationRecipients } from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import type {
  NewNotification,
  NotificationItem,
  NotificationPage,
  NotificationPayload,
  NotificationPayloads,
  NotificationType,
} from "../types/notificationTypes";
import type { CommentParent, CommentTarget } from "../types/commentTypes";
import { HttpError } from "../utils/errorUtils";
import { loadWorkspaceAccess } from "./accessService";
import { safeName } from "./auditService";

// In-app notifications. See NOTIFICATIONS.md for how to add a type and call createNotification.
//
// Storage: the Notification model has no type or JSON column, so the stable type goes in
// `title` and the JSON payload in `message`. Nothing translated is stored: the app translates.

export const NOTIFICATION_NOT_FOUND = "Notification not found.";
export const MAX_PAGE_SIZE = 50;
export const DEFAULT_PAGE_SIZE = 20;
// Read notifications older than this are deleted by the daily cleanup.
export const READ_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Writing

// The only place rows are written, so tests can make it fail on purpose.
export const notificationStore = {
  insert(rows: Prisma.NotificationCreateManyInput[]) {
    return prisma.notification.createMany({ data: rows });
  },
};

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const LINK_OR_TOKEN = /https?:\/\/|token=/i;
const FORBIDDEN_KEY = /email|token|link|url|password|hash/i;

// Payloads hold ids, names, roles and counts only. Anything that looks like an email address, a
// token or a link is refused (the notification is not created).
function assertSafePayload(payload: NotificationPayload) {
  for (const [key, value] of Object.entries(payload)) {
    if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
      throw new Error("Notification payload values must be plain values.");
    }
    if (FORBIDDEN_KEY.test(key) || (typeof value === "string" && (EMAIL.test(value) || LINK_OR_TOKEN.test(value)))) {
      throw new Error("Notification payloads can't contain emails, tokens or links.");
    }
  }
}

// Creates notifications (one per row). Throws on invalid input or a database error: callers in
// the services use notifySafely so the main action never fails because of a notification.
export async function createNotifications(items: NewNotification[]): Promise<number> {
  if (!items.length) return 0;
  const rows = items.map((item) => {
    const payload = item.payload as NotificationPayload;
    assertSafePayload(payload);
    return {
      userId: item.userId,
      title: item.type,
      message: JSON.stringify(payload),
      noteId: item.noteId ?? null,
      taskId: item.taskId ?? null,
      commentId: item.commentId ?? null,
    };
  });
  const { count } = await notificationStore.insert(rows);
  return count;
}

export async function createNotification<T extends NotificationType>(item: NewNotification<T>): Promise<number> {
  return createNotifications([item as NewNotification]);
}

// Runs a notification task after the main action. Never throws: a failure is logged with a
// generic line only (no ids, names or addresses).
export async function notifySafely(task: () => Promise<unknown>): Promise<void> {
  try {
    await task();
  } catch (error) {
    console.error("Notification could not be created:", error instanceof Error ? error.name : typeof error);
  }
}

// ---------------------------------------------------------------------------
// Reading (the caller's own notifications only)

function toItem(row: {
  id: number;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: Date;
  noteId: number | null;
  taskId: number | null;
  commentId: number | null;
}): NotificationItem {
  let payload: NotificationPayload = {};
  try {
    const parsed: unknown = JSON.parse(row.message);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) payload = parsed as NotificationPayload;
  } catch {
    // Not JSON (not written by createNotification): shown with an empty payload.
  }
  return {
    id: row.id,
    type: row.title,
    payload,
    isRead: row.isRead,
    createdAt: row.createdAt,
    noteId: row.noteId,
    taskId: row.taskId,
    commentId: row.commentId,
  };
}

const invitationIdOf = (message: string): number | null => {
  try {
    const value: unknown = (JSON.parse(message) as { invitationId?: unknown }).invitationId;
    return typeof value === "number" ? value : null;
  } catch {
    return null;
  }
};

// Removes the user's INVITATION_RECEIVED notifications whose invitation can no longer be
// answered (accepted, declined, cancelled, expired, or deleted with its workspace), so the bell
// never offers a dead invitation. One small query when the user has none.
export async function pruneDeadInvitations(userId: number): Promise<void> {
  const rows = await prisma.notification.findMany({
    where: { userId, title: "INVITATION_RECEIVED" },
    select: { id: true, message: true },
  });
  if (!rows.length) return;
  const ids = rows.map((row) => invitationIdOf(row.message)).filter((id): id is number => id !== null);
  const live = new Set(
    (
      await prisma.invitation.findMany({
        where: { id: { in: ids }, status: "pending", expiresAt: { gt: new Date() } },
        select: { id: true },
      })
    ).map((invitation) => invitation.id),
  );
  const dead = rows.filter((row) => !live.has(invitationIdOf(row.message) ?? -1)).map((row) => row.id);
  if (dead.length) await prisma.notification.deleteMany({ where: { id: { in: dead }, userId } });
}

// The user's mentions on notes and tasks they can't read any more: left out of the list and the
// count (the title would tell them about it), and back if they get access again.
async function unreadableMentions(userId: number): Promise<number[]> {
  const note = { select: { id: true, userId: true, workspaceId: true, teamId: true, visibility: true } } as const;
  const rows = await prisma.notification.findMany({
    where: { userId, title: "COMMENT_MENTION" },
    select: {
      id: true,
      note,
      task: { select: { id: true, workspaceId: true, createdById: true, assignedToId: true, status: true, note } },
    },
  });
  const accesses = new Map<number, WorkspaceAccess | null>();
  const hidden: number[] = [];
  for (const row of rows) {
    const parent: CommentParent | null = row.note
      ? { kind: "note", note: row.note }
      : row.task
        ? { kind: "task", task: row.task }
        : null;
    const workspaceId = (row.note ?? row.task)?.workspaceId;
    if (workspaceId && !accesses.has(workspaceId)) accesses.set(workspaceId, await loadWorkspaceAccess(userId, workspaceId));
    const access = workspaceId ? accesses.get(workspaceId) : null;
    if (!parent || !access || !canReadCommentParent(access, parent)) hidden.push(row.id);
  }
  return hidden;
}

// Newest first. The cursor is the id of the last notification of the previous page.
export async function listNotifications(
  userId: number,
  options: { unreadOnly: boolean; limit: number; cursor: number | null },
): Promise<NotificationPage> {
  await pruneDeadInvitations(userId);
  const hidden = await unreadableMentions(userId);
  const rows = await prisma.notification.findMany({
    where: {
      userId,
      ...(hidden.length ? { NOT: { id: { in: hidden } } } : {}),
      ...(options.unreadOnly ? { isRead: false } : {}),
      ...(options.cursor ? { id: { lt: options.cursor } } : {}),
    },
    orderBy: { id: "desc" },
    take: options.limit + 1,
    select: { id: true, title: true, message: true, isRead: true, createdAt: true, noteId: true, taskId: true, commentId: true },
  });
  const page = rows.slice(0, options.limit);
  return {
    notifications: page.map(toItem),
    nextCursor: rows.length > options.limit ? page[page.length - 1].id : null,
  };
}

export async function countUnread(userId: number): Promise<number> {
  await pruneDeadInvitations(userId);
  const hidden = await unreadableMentions(userId);
  return prisma.notification.count({ where: { userId, isRead: false, ...(hidden.length ? { id: { notIn: hidden } } : {}) } });
}

async function ownNotification(userId: number, id: number) {
  const notification = await prisma.notification.findUnique({ where: { id }, select: { id: true, userId: true } });
  if (!notification || !canSeeNotification(userId, notification)) {
    throw new HttpError(404, NOTIFICATION_NOT_FOUND);
  }
  return notification;
}

export async function markRead(userId: number, id: number): Promise<void> {
  await ownNotification(userId, id);
  await prisma.notification.updateMany({ where: { id, userId }, data: { isRead: true } });
}

export async function markAllRead(userId: number): Promise<number> {
  const { count } = await prisma.notification.updateMany({ where: { userId, isRead: false }, data: { isRead: true } });
  return count;
}

export async function dismiss(userId: number, id: number): Promise<void> {
  await ownNotification(userId, id);
  await prisma.notification.deleteMany({ where: { id, userId } });
}

// ---------------------------------------------------------------------------
// Cleanup

// Deletes read notifications older than 90 days. Unread ones are kept, whatever their age.
// `userIds` limits it to some users (used by the tests).
export async function deleteOldReadNotifications(now = new Date(), userIds?: number[]): Promise<number> {
  const { count } = await prisma.notification.deleteMany({
    where: {
      isRead: true,
      createdAt: { lt: new Date(now.getTime() - READ_RETENTION_DAYS * DAY_MS) },
      ...(userIds ? { userId: { in: userIds } } : {}),
    },
  });
  return count;
}

// Runs the cleanup once at startup and then every 24 hours. unref() lets the process exit.
export function scheduleNotificationCleanup(): NodeJS.Timeout {
  const run = () =>
    void deleteOldReadNotifications().catch((error: unknown) => {
      console.error("Notification cleanup failed:", error instanceof Error ? error.name : typeof error);
    });
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return timer;
}

// ---------------------------------------------------------------------------
// Events (one helper per event). Each runs after the main transaction, through notifySafely.

async function workspaceOf(workspaceId: number) {
  return prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, type: true } });
}

async function nameOf(userId: number): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
  return user ? `${user.firstName} ${user.lastName}`.trim() : "";
}

// Sends one type to several people about a team workspace, never to the actor.
async function notifyPeople<T extends NotificationType>(
  workspaceId: number,
  type: T,
  userIds: number[],
  actorId: number | null,
  payload: (workspace: { workspaceId: number; workspaceName: string }) => NotificationPayloads[T],
): Promise<void> {
  const workspace = await workspaceOf(workspaceId);
  if (!workspace || !canNotifyAbout(workspace.type)) return;
  const recipients = notificationRecipients(userIds, actorId);
  if (!recipients.length) return;
  const data = payload({ workspaceId: workspace.id, workspaceName: workspace.name });
  await createNotifications(recipients.map((userId) => ({ userId, type, payload: data }) as NewNotification));
}

// Invitations ---------------------------------------------------------------

// Removes the INVITATION_RECEIVED notification(s) of these invitations (answered, cancelled or
// replaced by a resend).
export async function resolveInvitationNotifications(
  invitationIds: number[],
  db: Prisma.TransactionClient = prisma,
): Promise<void> {
  if (!invitationIds.length) return;
  await db.$executeRaw`
    DELETE FROM notifications
    WHERE title = 'INVITATION_RECEIVED'
      AND (CASE WHEN title = 'INVITATION_RECEIVED' THEN (message::jsonb ->> 'invitationId') END)::int = ANY(${invitationIds})`;
}

export type InvitationNotice = {
  invitationId: number;
  email: string;
  workspaceId: number;
  invitedById: number;
  workspaceRole: WorkspaceRole;
  team: { name: string; role: TeamRole } | null;
};

// For an address that already has an (active) account. A resend replaces the earlier
// notification of the same invitation (new date, unread again) instead of adding one.
export async function notifyInvitationReceived(invitations: InvitationNotice[]): Promise<void> {
  if (!invitations.length) return;
  const users = await prisma.user.findMany({
    where: { email: { in: invitations.map((i) => i.email) }, isActive: true },
    select: { id: true, email: true },
  });
  const byEmail = new Map(users.map((u) => [u.email, u.id]));
  const items: NewNotification[] = [];
  for (const invitation of invitations) {
    const userId = byEmail.get(invitation.email);
    if (!userId || userId === invitation.invitedById) continue;
    const workspace = await workspaceOf(invitation.workspaceId);
    if (!workspace || !canNotifyAbout(workspace.type)) continue;
    const payload: NotificationPayloads["INVITATION_RECEIVED"] = {
      invitationId: invitation.invitationId,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      inviterName: await nameOf(invitation.invitedById),
      role: invitation.workspaceRole,
      teamName: invitation.team?.name ?? null,
      teamRole: invitation.team?.role ?? null,
    };
    items.push({ userId, type: "INVITATION_RECEIVED", payload });
  }
  await resolveInvitationNotifications(items.map((i) => (i.payload as { invitationId: number }).invitationId));
  await createNotifications(items);
}

export type AnsweredInvitation = {
  invitationId: number;
  workspaceId: number;
  invitedById: number;
  userId: number;
  // false when the user was already a member (nothing changed: only the invitation is resolved).
  joined: boolean;
};

// Accepted: the inviter gets INVITATION_ACCEPTED; the other admins get MEMBER_JOINED (the
// inviter does not get both). Only people who are still members of the workspace are told.
export async function notifyInvitationAccepted(answer: AnsweredInvitation): Promise<void> {
  await resolveInvitationNotifications([answer.invitationId]);
  if (!answer.joined) return;
  const memberName = await nameOf(answer.userId);
  const admins = await prisma.workspaceMember.findMany({
    where: { workspaceId: answer.workspaceId, role: "admin" },
    select: { userId: true },
  });
  const inviterIsMember = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: answer.workspaceId, userId: answer.invitedById } },
    select: { userId: true },
  });
  if (inviterIsMember) {
    await notifyPeople(answer.workspaceId, "INVITATION_ACCEPTED", [answer.invitedById], answer.userId, (w) => ({
      ...w,
      memberName,
    }));
  }
  const others = admins.map((a) => a.userId).filter((id) => id !== answer.invitedById);
  await notifyPeople(answer.workspaceId, "MEMBER_JOINED", others, answer.userId, (w) => ({
    ...w,
    memberName,
    userId: answer.userId,
  }));
}

export async function notifyInvitationDeclined(answer: Omit<AnsweredInvitation, "joined">): Promise<void> {
  await resolveInvitationNotifications([answer.invitationId]);
  const inviterIsMember = await prisma.workspaceMember.findUnique({
    where: { workspaceId_userId: { workspaceId: answer.workspaceId, userId: answer.invitedById } },
    select: { userId: true },
  });
  if (!inviterIsMember) return;
  const inviteeName = await nameOf(answer.userId);
  await notifyPeople(answer.workspaceId, "INVITATION_DECLINED", [answer.invitedById], answer.userId, (w) => ({
    ...w,
    inviteeName,
  }));
}

// Members -------------------------------------------------------------------

export async function notifyRoleChanged(access: WorkspaceAccess, userId: number, role: WorkspaceRole): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "ROLE_CHANGED", [userId], access.userId, (w) => ({ ...w, role, actorName }));
}

export async function notifyRemovedFromWorkspace(access: WorkspaceAccess, userId: number): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "REMOVED_FROM_WORKSPACE", [userId], access.userId, (w) => ({
    ...w,
    actorName,
  }));
}

export async function notifyOwnershipTransferred(access: WorkspaceAccess, newOwnerId: number): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "OWNERSHIP_TRANSFERRED", [newOwnerId], access.userId, (w) => ({
    ...w,
    actorName,
  }));
}

// Teams ---------------------------------------------------------------------

type TeamEvent = { teamId: number; teamName: string };

export async function notifyAddedToTeam(
  access: WorkspaceAccess,
  team: TeamEvent,
  userId: number,
  role: TeamRole,
): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "ADDED_TO_TEAM", [userId], access.userId, (w) => ({
    ...w,
    ...team,
    role,
    actorName,
  }));
}

export async function notifyTeamRoleChanged(
  access: WorkspaceAccess,
  team: TeamEvent,
  userId: number,
  role: TeamRole,
): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "TEAM_ROLE_CHANGED", [userId], access.userId, (w) => ({
    ...w,
    ...team,
    role,
    actorName,
  }));
}

export async function notifyRemovedFromTeam(access: WorkspaceAccess, team: TeamEvent, userId: number): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "REMOVED_FROM_TEAM", [userId], access.userId, (w) => ({
    ...w,
    ...team,
    actorName,
  }));
}

export async function notifyTeamDeleted(
  access: WorkspaceAccess,
  team: { teamName: string; memberIds: number[]; notesMadePrivate: number },
): Promise<void> {
  const actorName = await nameOf(access.userId);
  await notifyPeople(access.workspaceId, "TEAM_DELETED", team.memberIds, access.userId, (w) => ({
    ...w,
    teamName: team.teamName,
    notesMadePrivate: team.notesMadePrivate,
    actorName,
  }));
}

// Comments --------------------------------------------------------------------

// At most one unread mention per person and note or task: a new one replaces it.
export async function notifyMentioned(
  access: WorkspaceAccess,
  target: CommentTarget,
  comment: { commentId: number; title: string },
  userIds: number[],
): Promise<void> {
  const workspace = await workspaceOf(access.workspaceId);
  const recipients = notificationRecipients(userIds, access.userId);
  if (!workspace || !canNotifyAbout(workspace.type) || !recipients.length) return;
  const about = target.kind === "note" ? { noteId: target.id } : { taskId: target.id };
  const payload = {
    workspaceId: workspace.id,
    workspaceName: safeName(workspace.name),
    commentId: comment.commentId,
    itemTitle: comment.title,
    actorName: safeName(await nameOf(access.userId)),
  };
  await prisma.notification.deleteMany({
    where: { userId: { in: recipients }, title: "COMMENT_MENTION", isRead: false, ...about },
  });
  await createNotifications(
    recipients.map((userId) => ({ userId, type: "COMMENT_MENTION", payload, commentId: comment.commentId, ...about }) as NewNotification),
  );
}

// Workspaces ------------------------------------------------------------------

// After a workspace is deleted: its notifications point nowhere, so they go too. Compared as text,
// as createNotifications writes it (quotes inside values are escaped, so only the real key
// matches): one unreadable row can't make this fail.
export async function removeWorkspaceNotifications(workspaceId: number, db: Prisma.TransactionClient = prisma): Promise<void> {
  await db.$executeRaw`
    DELETE FROM notifications
    WHERE note_id IS NULL AND task_id IS NULL
      AND message ~ ${`"workspaceId":${Number(workspaceId)}[,}]`}`;
}
