import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { canDeleteComment, canEditComment, canReadCommentParent, canSeeTaskNote } from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import {
  COMMENTS_PAGE,
  COMMENTS_PER_ITEM,
  type CommentItem,
  type CommentPage,
  type CommentParent,
  type CommentPerson,
  type CommentTarget,
} from "../types/commentTypes";
import { HttpError } from "../utils/errorUtils";
import { mentionedIds } from "../validators/commentValidator";
import { NOTE_NOT_FOUND, WORKSPACE_NOT_FOUND, loadWorkspaceAccess } from "./accessService";
import { record, safeName } from "./auditService";
import { notifyMentioned, notifySafely } from "./notificationService";
import { TASK_NOT_FOUND, resourceOf } from "./taskService";

// Comments on notes and tasks, with mentions. Who can read the note or task now can read and
// write its comments; anyone else gets its usual 404. Nothing here logs a comment's text, and it
// is never sent to the AI service. See backend/COMMENTS.md.

type Db = Prisma.TransactionClient;

export const COMMENT_NOT_FOUND = "Comment not found.";
export const COMMENT_EDIT_FORBIDDEN = "Only the comment’s author can edit it.";
export const COMMENT_DELETE_FORBIDDEN = "You can’t delete this comment.";
export const COMMENT_LIMIT_REACHED = `There can be up to ${COMMENTS_PER_ITEM} comments here. Delete some first.`;
export const MENTION_NOT_ALLOWED = "You can only mention people who can see this.";

const noteSelect = { id: true, title: true, userId: true, workspaceId: true, teamId: true, visibility: true } as const;
const taskSelect = {
  id: true,
  title: true,
  workspaceId: true,
  createdById: true,
  assignedToId: true,
  status: true,
  createdBy: { select: { deletedAt: true } },
  note: { select: noteSelect },
} as const;
const personSelect = { id: true, firstName: true, lastName: true } as const;
const commentSelect = {
  id: true,
  authorId: true,
  body: true,
  createdAt: true,
  editedAt: true,
  author: { select: personSelect },
  mentions: { select: { user: { select: personSelect } } },
} satisfies Prisma.CommentSelect;
type CommentRow = Prisma.CommentGetPayload<{ select: typeof commentSelect }>;

const personOf = (row: { id: number; firstName: string; lastName: string }): CommentPerson => ({
  id: row.id,
  name: `${row.firstName} ${row.lastName}`.trim(),
});
const whereOf = (target: CommentTarget) => (target.kind === "note" ? { noteId: target.id } : { taskId: target.id });

type Parent = CommentParent & { title: string };

// The note or task, if the caller can read it now; otherwise its usual 404.
async function readableParent(db: Db, access: WorkspaceAccess, target: CommentTarget): Promise<Parent> {
  const where = { id: target.id, workspaceId: access.workspaceId };
  let parent: Parent | null = null;
  if (target.kind === "note") {
    const row = await db.note.findFirst({ where, select: noteSelect });
    if (row) parent = { kind: "note", note: row, title: row.title };
  } else {
    const row = await db.task.findFirst({ where, select: taskSelect });
    if (row) parent = { kind: "task", task: resourceOf(row), title: row.title };
  }
  if (!parent || !canReadCommentParent(access, parent)) {
    throw new HttpError(404, target.kind === "note" ? NOTE_NOT_FOUND : TASK_NOT_FOUND);
  }
  return parent;
}

// For a change: the caller's current access, and the parent locked until the end, so its readers
// can't change between the check and the save. Always in the order account, note, task.
async function lockParent(tx: Db, access: WorkspaceAccess, target: CommentTarget) {
  await tx.$queryRaw`SELECT id FROM users WHERE id = ${access.userId} FOR KEY SHARE`;
  if (target.kind === "note") {
    await tx.$queryRaw`SELECT id FROM notes WHERE id = ${target.id} AND workspace_id = ${access.workspaceId} FOR UPDATE`;
  } else {
    await tx.$queryRaw`
      SELECT n.id FROM notes n JOIN tasks t ON t.note_id = n.id
      WHERE t.id = ${target.id} AND t.workspace_id = ${access.workspaceId} FOR SHARE OF n`;
    await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${target.id} AND workspace_id = ${access.workspaceId} FOR UPDATE`;
  }
  const fresh = await loadWorkspaceAccess(access.userId, access.workspaceId, tx);
  if (!fresh) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return { fresh, parent: await readableParent(tx, fresh, target) };
}

const toItem = (access: WorkspaceAccess, parent: CommentParent, row: CommentRow): CommentItem => ({
  id: row.id,
  author: personOf(row.author),
  body: row.body,
  mentions: row.mentions.map(({ user }) => personOf(user)),
  createdAt: row.createdAt,
  editedAt: row.editedAt,
  permissions: { edit: canEditComment(access, parent, row), delete: canDeleteComment(access, parent, row) },
});

// The latest page, or the one before a comment id; oldest first.
export async function listComments(access: WorkspaceAccess, target: CommentTarget, before: number | null): Promise<CommentPage> {
  const parent = await readableParent(prisma, access, target);
  const [rows, total] = await Promise.all([
    prisma.comment.findMany({
      where: { ...whereOf(target), ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: "desc" },
      take: COMMENTS_PAGE + 1,
      select: commentSelect,
    }),
    prisma.comment.count({ where: whereOf(target) }),
  ]);
  const page = rows.slice(0, COMMENTS_PAGE).reverse();
  return {
    comments: page.map((row) => toItem(access, parent, row)),
    total,
    earlierCursor: rows.length > COMMENTS_PAGE ? page[0].id : null,
  };
}

// Who the caller can mention: the other active members who can read the note or task now. When
// the task's note is hidden from the caller, only the people they already see on the task (its
// creator, its assignee, and who commented), so the list never tells who can read that note.
async function mentionable(db: Db, access: WorkspaceAccess, target: CommentTarget, parent: CommentParent): Promise<CommentPerson[]> {
  if (access.type === "personal") return [];
  const members = await db.workspaceMember.findMany({
    where: { workspaceId: access.workspaceId, userId: { not: access.userId }, user: { isActive: true, deletedAt: null } },
    select: {
      role: true,
      isOwner: true,
      user: {
        select: {
          ...personSelect,
          teamMemberships: { where: { team: { workspaceId: access.workspaceId } }, select: { teamId: true, role: true } },
        },
      },
    },
    orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }, { userId: "asc" }],
  });
  let people = members.filter((m) =>
    canReadCommentParent(
      {
        userId: m.user.id,
        workspaceId: access.workspaceId,
        type: access.type,
        role: m.role,
        isOwner: m.isOwner,
        teams: m.user.teamMemberships,
      },
      parent,
    ),
  );
  if (parent.kind === "task" && parent.task.note && !canSeeTaskNote(access, parent.task)) {
    const authors = await db.comment.findMany({ where: whereOf(target), distinct: ["authorId"], select: { authorId: true } });
    const seen = new Set([parent.task.createdById, parent.task.assignedToId, ...authors.map((a) => a.authorId)]);
    people = people.filter((m) => seen.has(m.user.id));
  }
  return people.map((m) => personOf(m.user));
}

export async function listMentionable(access: WorkspaceAccess, target: CommentTarget): Promise<CommentPerson[]> {
  return mentionable(prisma, access, target, await readableParent(prisma, access, target));
}

// The people newly mentioned in `body`, all allowed (else 400, the same for any id).
async function newMentions(tx: Db, access: WorkspaceAccess, target: CommentTarget, parent: CommentParent, body: string, already: number[]) {
  const added = mentionedIds(body).filter((id) => !already.includes(id));
  if (!added.length) return [];
  const allowed = new Set((await mentionable(tx, access, target, parent)).map((person) => person.id));
  if (added.some((id) => !allowed.has(id))) throw new HttpError(400, MENTION_NOT_ALLOWED, "MENTION_NOT_ALLOWED");
  return added;
}

export async function createComment(access: WorkspaceAccess, target: CommentTarget, body: string): Promise<CommentItem> {
  const { item, title, mentioned } = await prisma.$transaction(async (tx) => {
    const { fresh, parent } = await lockParent(tx, access, target);
    const count = await tx.comment.count({ where: whereOf(target) });
    if (count >= COMMENTS_PER_ITEM) throw new HttpError(409, COMMENT_LIMIT_REACHED, "COMMENT_LIMIT_REACHED");
    const mentioned = await newMentions(tx, fresh, target, parent, body, []);
    const row = await tx.comment.create({
      data: { ...whereOf(target), authorId: fresh.userId, body, mentions: { create: mentioned.map((userId) => ({ userId })) } },
      select: commentSelect,
    });
    return { item: toItem(fresh, parent, row), title: parent.title, mentioned };
  });
  await notifySafely(() => notifyMentioned(access, target, { commentId: item.id, title: safeName(title) }, mentioned));
  return item;
}

async function findComment(tx: Db, target: CommentTarget, commentId: number): Promise<CommentRow> {
  const row = await tx.comment.findFirst({ where: { id: commentId, ...whereOf(target) }, select: commentSelect });
  if (!row) throw new HttpError(404, COMMENT_NOT_FOUND);
  return row;
}

// The author only. Someone already mentioned stays allowed, and isn't notified again.
export async function updateComment(access: WorkspaceAccess, target: CommentTarget, commentId: number, body: string): Promise<CommentItem> {
  const { item, title, added } = await prisma.$transaction(async (tx) => {
    const { fresh, parent } = await lockParent(tx, access, target);
    const row = await findComment(tx, target, commentId);
    if (!canEditComment(fresh, parent, row)) throw new HttpError(403, COMMENT_EDIT_FORBIDDEN, "COMMENT_EDIT_FORBIDDEN");
    if (row.body === body) return { item: toItem(fresh, parent, row), title: parent.title, added: [] };
    const before = row.mentions.map(({ user }) => user.id);
    const added = await newMentions(tx, fresh, target, parent, body, before);
    const removed = before.filter((id) => !mentionedIds(body).includes(id));
    // No longer mentioned: their notification about this comment goes too.
    await tx.notification.deleteMany({ where: { commentId, userId: { in: removed } } });
    const updated = await tx.comment.update({
      where: { id: commentId },
      data: {
        body,
        editedAt: new Date(),
        mentions: { deleteMany: { userId: { in: removed } }, create: added.map((userId) => ({ userId })) },
      },
      select: commentSelect,
    });
    return { item: toItem(fresh, parent, updated), title: parent.title, added };
  });
  await notifySafely(() => notifyMentioned(access, target, { commentId, title: safeName(title) }, added));
  return item;
}

// Its mentions and notifications go with it. Deleting someone else's comment on a team note, or
// on a task of one, is recorded: who, whose and where, never the text.
export async function deleteComment(access: WorkspaceAccess, target: CommentTarget, commentId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const { fresh, parent } = await lockParent(tx, access, target);
    const row = await findComment(tx, target, commentId);
    if (!canDeleteComment(fresh, parent, row)) throw new HttpError(403, COMMENT_DELETE_FORBIDDEN, "COMMENT_DELETE_FORBIDDEN");
    await tx.comment.delete({ where: { id: commentId } });
    const note = parent.kind === "note" ? parent.note : parent.task.note;
    if (row.authorId === fresh.userId || note?.visibility !== "team") return;
    await record(
      {
        workspaceId: fresh.workspaceId,
        actorId: fresh.userId,
        action: parent.kind === "note" ? "NOTE_COMMENT_DELETED" : "TASK_COMMENT_DELETED",
        entityType: parent.kind,
        entityId: target.id,
        targetUserId: row.authorId,
        metadata:
          parent.kind === "note"
            ? { noteId: target.id, noteTitle: safeName(parent.title) }
            : { taskId: target.id, taskTitle: safeName(parent.title), noteId: note.id },
      },
      tx,
    );
  });
}
