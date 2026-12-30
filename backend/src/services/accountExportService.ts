import type { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { loadWorkspaceAccess, readableTasksWhere } from "./accessService";

// "Download my data": one JSON document with everything the user wrote or is part of (see
// ACCOUNT_DATA.md). Never other people's notes, names or addresses, and never a password hash,
// a Google id or a token. Produced in pieces, so many long notes never sit in memory together.

export const EXPORT_FORMAT = "notespark-export";
export const EXPORT_VERSION = 1;
const NOTES_PER_PAGE = 50;

const day = (date: Date | null) => (date ? date.toISOString().slice(0, 10) : null);

// The tasks they created, wherever they are; and, only in workspaces they are still in and only
// while they can read them, the ones assigned to them or completed by them.
async function tasksWhere(userId: number, workspaceIds: number[]): Promise<Prisma.TaskWhereInput> {
  const accesses = await Promise.all(workspaceIds.map((id) => loadWorkspaceAccess(userId, id)));
  const mine: Prisma.TaskWhereInput = { OR: [{ assignedToId: userId }, { completedById: userId }] };
  return {
    OR: [
      { createdById: userId },
      ...accesses.filter((access) => access !== null).map((access) => ({ AND: [readableTasksWhere(access), mine] })),
    ],
  };
}

async function sections(userId: number): Promise<Record<string, unknown>> {
  const [user, memberships, teams, tags, sent, notifications, activity] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: {
        twoFactor: { select: { enabledAt: true } },
        _count: { select: { recoveryCodes: { where: { usedAt: null } } } },
      },
    }),
    prisma.workspaceMember.findMany({ where: { userId }, include: { workspace: true }, orderBy: { id: "asc" } }),
    prisma.teamMember.findMany({ where: { userId }, include: { team: true }, orderBy: { id: "asc" } }),
    prisma.tag.findMany({
      where: { userId },
      orderBy: { id: "asc" },
      include: { workspace: { select: { name: true } }, notes: { select: { note: { select: { id: true, title: true, userId: true } } } } },
    }),
    prisma.invitation.findMany({
      where: { invitedById: userId },
      orderBy: { id: "asc" },
      include: { workspace: { select: { name: true } } },
    }),
    prisma.notification.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    prisma.auditLog.findMany({
      where: { userId },
      orderBy: { id: "asc" },
      select: { action: true, createdAt: true, workspace: { select: { name: true } } },
    }),
  ]);
  const received = await prisma.invitation.findMany({
    where: { email: { equals: user.email, mode: "insensitive" } },
    orderBy: { id: "asc" },
    include: { workspace: { select: { name: true } } },
  });
  const tasks = await prisma.task.findMany({
    where: await tasksWhere(userId, memberships.map((m) => m.workspaceId)),
    orderBy: { id: "asc" },
    include: { workspace: { select: { name: true } }, note: { select: { id: true, title: true, userId: true } } },
  });
  const invitation = (i: (typeof sent)[number]) => ({
    workspace: i.workspace.name,
    role: i.workspaceRole,
    status: i.status,
    createdAt: i.createdAt,
    expiresAt: i.expiresAt,
    acceptedAt: i.acceptedAt,
  });
  return {
    profile: {
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      photoUrl: user.avatarUrl,
      language: user.preferredLanguage,
      aiLevel: user.aiLevel,
      createdAt: user.createdAt,
      emailVerifiedAt: user.emailVerifiedAt,
      hasPassword: user.passwordHash !== null,
      googleConnected: user.googleId !== null,
      // Never the secret or a code.
      twoFactor: {
        enabled: !!user.twoFactor?.enabledAt,
        enabledAt: user.twoFactor?.enabledAt ?? null,
        recoveryCodesLeft: user._count.recoveryCodes,
      },
    },
    workspaces: memberships.map((m) => ({
      name: m.workspace.name,
      description: m.workspace.description,
      type: m.workspace.type,
      role: m.role,
      isOwner: m.isOwner,
      joinedAt: m.joinedAt,
      teams: teams
        .filter((t) => t.team.workspaceId === m.workspaceId)
        .map((t) => ({ name: t.team.name, role: t.role, joinedAt: t.joinedAt })),
    })),
    tags: tags.map((tag) => ({
      name: tag.name,
      color: tag.color,
      workspace: tag.workspace.name,
      createdAt: tag.createdAt,
      onMyNotes: tag.notes.filter(({ note }) => note.userId === userId).map(({ note }) => ({ id: note.id, title: note.title })),
      onOtherPeoplesNotes: tag.notes.filter(({ note }) => note.userId !== userId).length,
    })),
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      description: task.description,
      status: task.status,
      dueDate: day(task.dueDate),
      workspace: task.workspace.name,
      createdByMe: task.createdById === userId,
      assignedToMe: task.assignedToId === userId,
      completedByMe: task.completedById === userId,
      fromMyNote: task.note?.userId === userId ? { id: task.note.id, title: task.note.title } : null,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      completedAt: task.completedAt,
    })),
    invitationsSent: sent.map(invitation),
    invitationsReceived: received.map(invitation),
    notifications: notifications.map((n) => ({
      type: n.title,
      workspace: workspaceNameIn(n.message),
      isRead: n.isRead,
      createdAt: n.createdAt,
    })),
    activity: activity.map((a) => ({ action: a.action, workspace: a.workspace?.name ?? null, createdAt: a.createdAt })),
  };
}

function workspaceNameIn(message: string): string | null {
  try {
    const { workspaceName } = JSON.parse(message) as { workspaceName?: unknown };
    return typeof workspaceName === "string" ? workspaceName : null;
  } catch {
    return null;
  }
}

async function* notes(userId: number): AsyncGenerator<unknown> {
  let after = 0;
  for (;;) {
    const page = await prisma.note.findMany({
      where: { userId, id: { gt: after } },
      orderBy: { id: "asc" },
      take: NOTES_PER_PAGE,
      include: {
        workspace: { select: { name: true } },
        team: { select: { name: true } },
        bullets: { orderBy: { position: "asc" }, select: { content: true } },
        takeaways: { orderBy: { position: "asc" }, select: { content: true } },
        tags: { where: { tag: { userId } }, select: { tag: { select: { name: true } } } },
      },
    });
    for (const note of page) {
      yield {
        id: note.id,
        title: note.title,
        type: note.noteType,
        text: note.rawContent,
        bullets: note.bullets.map((b) => b.content),
        takeaways: note.takeaways.map((k) => k.content),
        tags: note.tags.map(({ tag }) => tag.name),
        workspace: note.workspace.name,
        visibility: note.visibility,
        team: note.team?.name ?? null,
        isPinned: note.isPinned,
        isArchived: note.isArchived,
        noteDate: note.noteDate,
        createdAt: note.createdAt,
        updatedAt: note.updatedAt,
      };
    }
    if (page.length < NOTES_PER_PAGE) return;
    after = page[page.length - 1].id;
  }
}

// The document, in pieces. Everything but the notes is read before the first piece.
export async function* exportAccount(userId: number): AsyncGenerator<string> {
  const head = { format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date(), ...(await sections(userId)) };
  yield `${JSON.stringify(head).slice(0, -1)},"notes":[`;
  let first = true;
  for await (const note of notes(userId)) {
    yield (first ? "" : ",") + JSON.stringify(note);
    first = false;
  }
  yield "]}";
}
