import { Prisma } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import { deactivationBlockers } from "../policies/accessPolicies";
import { accountDeletedEmail } from "../templates/emailTemplates";
import type { DeletionPreview } from "../types/userTypes";
import { HttpError } from "../utils/errorUtils";
import type { DeleteAccountInput } from "../validators/userValidator";
import { record, safeName } from "./auditService";
import { sendEmail } from "./emailService";
import { confirmIdentity } from "./identityService";
import { removeWorkspaceNotifications, resolveInvitationNotifications } from "./notificationService";
import { removeTwoFactor } from "./twoFactorService";

// Permanent account deletion (see ACCOUNT_DATA.md for what is deleted, anonymised and kept).
// The users row stays, without personal data, because shared notes, tasks and the activity log
// point to it. Everything happens in one transaction: all of it, or nothing.

type Tx = Prisma.TransactionClient;

export const DELETED_FIRST_NAME = "Deleted";
export const DELETED_LAST_NAME = "user";
export const DELETED_NAME = `${DELETED_FIRST_NAME} ${DELETED_LAST_NAME}`;
export const DELETE_TRANSFER_REQUIRED =
  "Transfer ownership of your team workspaces that have other members, or remove those members, before deleting your account.";
// Never a real address (.invalid is reserved), and unique like every email.
export const deletedEmail = (userId: number) => `deleted-${userId}@deleted.invalid`;

const DAY_MS = 24 * 60 * 60 * 1000;

// Someone other than this user (and not deleted) still reads the task: its creator, its
// assignee, or the readers of its note (a team note, or someone else's note).
const readByOthers = (userId: number) => Prisma.sql`(
  EXISTS (SELECT 1 FROM users p WHERE p.id IN (t.created_by, t.assigned_to) AND p.id <> ${userId} AND p.deleted_at IS NULL)
  OR EXISTS (
    SELECT 1 FROM notes n JOIN users a ON a.id = n.user_id
    WHERE n.id = t.note_id AND (n.visibility = 'team' OR (n.user_id <> ${userId} AND a.deleted_at IS NULL))
  )
)`;

async function ownedWorkspaces(db: Tx, userId: number) {
  const owned = await db.workspaceMember.findMany({
    where: { userId, isOwner: true },
    select: { workspace: { select: { id: true, name: true, type: true, _count: { select: { members: true } } } } },
    orderBy: { workspace: { name: "asc" } },
  });
  const workspaces = owned.map(({ workspace: { _count, ...workspace } }) => ({ ...workspace, memberCount: _count.members }));
  const blocking = deactivationBlockers(workspaces);
  // The Personal space, and team workspaces with nobody else in them.
  return { blocking, removable: workspaces.filter((w) => !blocking.includes(w)) };
}

// What the deletion would do, for the dialog. Counts and workspace names only.
export async function previewDeletion(userId: number): Promise<DeletionPreview> {
  const { blocking, removable } = await ownedWorkspaces(prisma, userId);
  const removedIds = removable.map((w) => w.id);
  const elsewhere = { userId, workspaceId: { notIn: removedIds } };
  const [privateNotes, teamNotes, [tasks], [comments], formerMembersNotes] = await Promise.all([
    prisma.note.count({ where: { ...elsewhere, visibility: "private" } }),
    prisma.note.count({ where: { ...elsewhere, visibility: "team" } }),
    prisma.$queryRaw<{ deleted: number; kept: number }[]>`
      SELECT (count(*) FILTER (WHERE NOT ${readByOthers(userId)}))::int AS deleted,
             (count(*) FILTER (WHERE ${readByOthers(userId)}))::int AS kept
      FROM tasks t WHERE t.created_by = ${userId} AND NOT (t.workspace_id = ANY(${removedIds}))`,
    // Their comments go with the note or task they are on, or stay with it.
    prisma.$queryRaw<{ deleted: number; kept: number }[]>`
      SELECT (count(*) FILTER (WHERE x.gone))::int AS deleted, (count(*) FILTER (WHERE NOT x.gone))::int AS kept
      FROM (
        SELECT CASE WHEN c.note_id IS NOT NULL THEN n.user_id = ${userId} AND n.visibility = 'private'
          ELSE (t.created_by = ${userId} OR t.assigned_to IS NOT DISTINCT FROM ${userId}) AND NOT ${readByOthers(userId)} END AS gone
        FROM comments c LEFT JOIN notes n ON n.id = c.note_id LEFT JOIN tasks t ON t.id = c.task_id
        WHERE c.author_id = ${userId} AND NOT (coalesce(n.workspace_id, t.workspace_id) = ANY(${removedIds}))
      ) x`,
    prisma.note.groupBy({
      by: ["workspaceId"],
      where: { workspaceId: { in: removedIds }, userId: { not: userId } },
      _count: { _all: true },
    }),
  ]);
  return {
    blockingWorkspaces: blocking.map(({ id, name }) => ({ id, name })),
    deletedWorkspaces: removable
      .filter((w) => w.type === "team")
      .map(({ id, name }) => ({
        id,
        name,
        otherPeoplesNotes: formerMembersNotes.find((row) => row.workspaceId === id)?._count._all ?? 0,
      })),
    privateNotesDeleted: privateNotes,
    teamNotesKept: teamNotes,
    tasksDeleted: tasks.deleted,
    tasksKept: tasks.kept,
    commentsDeleted: comments.deleted,
    commentsKept: comments.kept,
  };
}

// The fields of a notification payload that hold a person's name. Titles, workspace and team
// names are never looked at.
const NAME_FIELDS = ["actorName", "assignerName", "inviterName", "memberName", "inviteeName"] as const;

// Replaces the user's name in other people's notifications. A payload has no author id (except
// MEMBER_JOINED), so the name is compared: the whole field must equal the whole name, exactly.
// Someone with the very same full name in the same workspace can't be told apart.
async function anonymiseNotifications(tx: Tx, userId: number, names: string[], workspaceIds: number[]) {
  if (!names.length || !workspaceIds.length) return;
  // The name as a complete JSON string, quotes included: "Al" never finds "Alice". This only
  // narrows the rows; the parsed fields below decide.
  const tokens = names.map((name) => JSON.stringify(name));
  const rows = await tx.$queryRaw<{ id: number; message: string }[]>`
    SELECT id, message FROM notifications
    WHERE user_id <> ${userId}
      AND EXISTS (SELECT 1 FROM unnest(${tokens}::text[]) AS token WHERE strpos(message, token) > 0)`;
  for (const row of rows) {
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(row.message) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!payload || typeof payload !== "object" || !workspaceIds.includes(payload.workspaceId as number)) continue;
    // MEMBER_JOINED says who it is about: a namesake's stays.
    if (typeof payload.userId === "number" && payload.userId !== userId) continue;
    const fields = NAME_FIELDS.filter((field) => names.includes(payload[field] as string));
    if (!fields.length) continue;
    for (const field of fields) payload[field] = DELETED_NAME;
    await tx.notification.update({ where: { id: row.id }, data: { message: JSON.stringify(payload) } });
  }
}

type Account = { firstName: string; lastName: string; email: string };

// The user's current name, and earlier ones from the activity log's snapshots (after a rename).
async function namesOf(tx: Tx, userId: number, user: Account): Promise<string[]> {
  const past = await tx.$queryRaw<{ name: string | null }[]>`
    SELECT DISTINCT metadata ->> 'actorName' AS name FROM audit_logs WHERE user_id = ${userId}
    UNION
    SELECT DISTINCT metadata ->> 'targetName' FROM audit_logs WHERE metadata ->> 'targetUserId' = ${String(userId)}`;
  const current = `${user.firstName} ${user.lastName}`.trim();
  return [...new Set([current, safeName(current), ...past.map((row) => row.name ?? "")])].filter(
    // "…" is what safeName leaves of a hidden address: it could be anyone's.
    (name) => name !== "" && !name.includes("…") && name !== DELETED_NAME,
  );
}

async function anonymiseAuditLog(tx: Tx, userId: number, email: string) {
  await tx.auditLog.deleteMany({ where: { userId, workspaceId: null } });
  await tx.$executeRaw`
    UPDATE audit_logs SET metadata = jsonb_set(metadata, '{actorName}', to_jsonb(${DELETED_NAME}::text))
    WHERE user_id = ${userId}`;
  await tx.$executeRaw`
    UPDATE audit_logs SET metadata = jsonb_set(metadata, '{targetName}', to_jsonb(${DELETED_NAME}::text))
    WHERE metadata ->> 'targetUserId' = ${String(userId)}`;
  await tx.$executeRaw`
    UPDATE audit_logs SET metadata = jsonb_set(metadata, '{email}', to_jsonb(${DELETED_NAME}::text))
    WHERE lower(metadata ->> 'email') = ${email.toLowerCase()}`;
}

function refuseIfBlocked(blocking: { id: number; name: string }[]) {
  if (!blocking.length) return;
  throw new HttpError(409, DELETE_TRANSFER_REQUIRED, "OWNERSHIP_TRANSFER_REQUIRED", {
    workspaces: blocking.map(({ id, name }) => ({ id, name })),
  });
}

async function deleteInTransaction(tx: Tx, userId: number) {
  // Locks the account (anything that would add a row pointing to it waits) and the team
  // workspaces it owns, so nobody joins one between the check and the deletion.
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId} FOR UPDATE`;
  await tx.$queryRaw`
    SELECT w.id FROM workspaces w
    JOIN workspace_members m ON m.workspace_id = w.id
    WHERE m.user_id = ${userId} AND m.is_owner = true
    FOR UPDATE OF w`;
  const user = await tx.user.findFirst({
    where: { id: userId, deletedAt: null, isActive: true },
    select: { firstName: true, lastName: true, email: true, preferredLanguage: true },
  });
  if (!user) throw new HttpError(409, "This account was already closed.");
  const { blocking, removable } = await ownedWorkspaces(tx, userId);
  refuseIfBlocked(blocking);

  // Read before anything is changed.
  const names = await namesOf(tx, userId, user);
  const left = await tx.workspaceMember.findMany({
    where: { userId, workspaceId: { notIn: removable.map((w) => w.id) } },
    select: { workspaceId: true, role: true },
  });
  const seen = await tx.$queryRaw<{ id: number }[]>`
    SELECT DISTINCT workspace_id AS id FROM audit_logs
    WHERE workspace_id IS NOT NULL AND (user_id = ${userId} OR metadata ->> 'targetUserId' = ${String(userId)})`;
  const knownWorkspaces = [...new Set([...left.map((m) => m.workspaceId), ...seen.map((row) => row.id)])];

  // 1. The Personal space and the team workspaces with nobody else, with everything in them.
  for (const workspace of removable) await removeWorkspaceNotifications(workspace.id, tx);
  await tx.workspace.deleteMany({ where: { id: { in: removable.map((w) => w.id) } } });

  // 2. Workspaces that stay (and ones the user left earlier). Tasks first: whether others read
  //    them depends on the notes. Then private notes; a kept task loses its link to one.
  //    Comments go with their note or task; the others stay, by "Deleted user".
  await tx.$executeRaw`
    DELETE FROM tasks t WHERE (t.created_by = ${userId} OR t.assigned_to = ${userId}) AND NOT ${readByOthers(userId)}`;
  await tx.task.updateMany({ where: { assignedToId: userId }, data: { assignedToId: null, dueSoonNotifiedFor: null } });
  await tx.note.deleteMany({ where: { userId, visibility: "private" } });
  await tx.tag.deleteMany({ where: { userId } });
  await tx.teamMember.deleteMany({ where: { userId } });
  await tx.workspaceMember.deleteMany({ where: { userId } });

  // 3. Invitations: the ones to this address go; pending ones they sent are cancelled.
  await tx.invitation.deleteMany({ where: { email: { equals: user.email, mode: "insensitive" } } });
  const pending = await tx.invitation.findMany({ where: { invitedById: userId, status: "pending" }, select: { id: true } });
  const pendingIds = pending.map((invitation) => invitation.id);
  await tx.invitation.updateMany({ where: { id: { in: pendingIds } }, data: { status: "cancelled" } });
  await resolveInvitationNotifications(pendingIds, tx);

  // 4. Their own notifications and tokens, and their name wherever a copy was kept.
  await tx.notification.deleteMany({ where: { userId } });
  await tx.passwordResetToken.deleteMany({ where: { userId } });
  await tx.emailVerificationToken.deleteMany({ where: { userId } });
  await removeTwoFactor(tx, userId);
  await anonymiseNotifications(tx, userId, names, knownWorkspaces);
  await anonymiseAuditLog(tx, userId, user.email);

  // 5. The account itself. aiLevel stays: it still protects the team notes left behind.
  await tx.user.update({
    where: { id: userId },
    data: {
      firstName: DELETED_FIRST_NAME,
      lastName: DELETED_LAST_NAME,
      email: deletedEmail(userId),
      passwordHash: null,
      googleId: null,
      avatarUrl: null,
      preferredLanguage: "en",
      emailVerifiedAt: null,
      isActive: false,
      deactivatedAt: null,
      deactivatedBy: null,
      deletedAt: new Date(),
    },
  });

  // 6. Nameless entries: written after the name is gone.
  for (const { workspaceId, role } of left) {
    await record(
      {
        workspaceId,
        actorId: userId,
        action: "MEMBER_LEFT",
        entityType: "member",
        entityId: userId,
        metadata: { role, accountDeleted: true },
      },
      tx,
    );
  }
  await record({ actorId: userId, action: "ACCOUNT_DELETED", entityType: "user", entityId: userId }, tx);
  return user;
}

export async function deleteAccount(userId: number, input: DeleteAccountInput): Promise<void> {
  // Checked first, so a refusal doesn't use up a recovery code; checked again in the transaction.
  refuseIfBlocked((await ownedWorkspaces(prisma, userId)).blocking);
  await confirmIdentity(userId, input);
  const user = await prisma.$transaction((tx) => deleteInTransaction(tx, userId), { maxWait: 10_000, timeout: 45_000 });
  // Only once the deletion is saved, and never awaited: a failed email changes nothing.
  void sendDeletedEmailInBackground(user);
}

// Never throws; a failure is logged without any details (no address or name).
async function sendDeletedEmailInBackground(user: Account & { preferredLanguage: "en" | "fr" | "ar" }): Promise<void> {
  try {
    const url = new URL("/", envConfig.frontendUrl).toString();
    const { subject, html, text } = accountDeletedEmail(user.preferredLanguage, user.firstName, url);
    await sendEmail(user.email, subject, html, text);
  } catch (error) {
    console.error("Account deleted email could not be sent:", error instanceof Error ? error.name : typeof error);
  }
}

// ---------------------------------------------------------------------------
// What deleted accounts leave behind can later lose its last reader (a team is deleted, a task is
// unassigned, a request was still running). Rows nobody can ever read again are removed.
export async function purgeUnreadableLeftovers(db: Tx = prisma): Promise<void> {
  await db.note.deleteMany({ where: { visibility: "private", user: { deletedAt: { not: null } } } });
  await db.$executeRaw`
    DELETE FROM tasks t USING users c
    WHERE c.id = t.created_by AND c.deleted_at IS NOT NULL AND NOT ${readByOthers(0)}`;
}

// Once at startup and then every 24 hours. unref() lets the process exit.
export function scheduleLeftoverCleanup(): NodeJS.Timeout {
  const run = () =>
    void purgeUnreadableLeftovers().catch((error: unknown) => {
      console.error("Deleted accounts cleanup failed:", error instanceof Error ? error.name : typeof error);
    });
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return timer;
}
