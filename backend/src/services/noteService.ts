import { Prisma } from "@prisma/client";
import type { Visibility } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import {
  canChangeNoteVisibility,
  canDeleteNote,
  canEditNote,
  canReadNote,
  canShareNoteWithTeam,
} from "../policies/accessPolicies";
import type { NoteResource, WorkspaceAccess } from "../types/accessTypes";
import type { AuditAction, AuditMetadata } from "../types/auditTypes";
import {
  NOTE_PREVIEW_LENGTH,
  type NoteDetail,
  type NoteItem,
  type NoteListItem,
  type NotePage,
  type NotePermissions,
  type NoteSort,
  type SortOrder,
} from "../types/noteTypes";
import { HttpError } from "../utils/errorUtils";
import type { CreateNoteInput, ListNotesQuery, NoteItemInput, UpdateNoteInput } from "../validators/noteValidator";
import {
  FORBIDDEN,
  NOTE_NOT_FOUND,
  TEAM_NOT_FOUND,
  WORKSPACE_NOT_FOUND,
  findTeamInWorkspace,
  loadWorkspaceAccess,
  lockWorkspaceAccess,
  readableNotesWhere,
} from "./accessService";
import { record, safeName } from "./auditService";
import { findNoteIdsByTags, getTagsForNotes } from "./tagService";

// Notes of a workspace. Every rule comes from the access policies (canReadNote, canEditNote,
// canDeleteNote, canChangeNoteVisibility, canShareNoteWithTeam) and readableNotesWhere; none is
// repeated here. A note the caller can't read is always 404 Note not found.
// Only team notes go to the audit log (created, deleted, visibility changed), with ids and a
// title snapshot, never content. No notifications. Nothing here logs titles, content or tags.
// See backend/NOTES.md.

export const PERSONAL_NOTES_PRIVATE = "Notes in your Personal space are always private.";
export const NOT_IN_TEAM = "You can only share a note with a team you belong to.";
export const ONLY_AUTHOR_VISIBILITY = "Only the author can change who sees this note.";
export const NOTE_CONFLICT = "This note was changed by someone else. Reload it or keep your version.";
export const ITEM_NOT_FOUND = "Unknown item.";
export const INVALID_CURSOR = "Invalid cursor.";

type Db = Prisma.TransactionClient;

const itemSelect = { id: true, content: true, position: true } as const;
// Position, then id (a stable order if two items ever share a position).
const bulletOrder: Prisma.NoteBulletOrderByWithRelationInput[] = [{ position: "asc" }, { id: "asc" }];
const takeawayOrder: Prisma.TakeawayOrderByWithRelationInput[] = [{ position: "asc" }, { id: "asc" }];

const listSelect = {
  id: true,
  userId: true,
  workspaceId: true,
  teamId: true,
  visibility: true,
  title: true,
  noteType: true,
  isPinned: true,
  isArchived: true,
  createdAt: true,
  updatedAt: true,
  team: { select: { id: true, name: true } },
  user: { select: { id: true, firstName: true, lastName: true } },
} as const;

const detailSelect = {
  ...listSelect,
  rawContent: true,
  bullets: { select: itemSelect, orderBy: bulletOrder },
  takeaways: { select: itemSelect, orderBy: takeawayOrder },
} satisfies Prisma.NoteSelect;

type ListRow = Prisma.NoteGetPayload<{ select: typeof listSelect }>;
type DetailRow = Prisma.NoteGetPayload<{ select: typeof detailSelect }>;

const authorOf = (row: ListRow) => ({ id: row.user.id, name: `${row.user.firstName} ${row.user.lastName}`.trim() });

function permissionsOf(access: WorkspaceAccess, note: NoteResource): NotePermissions {
  return {
    edit: canEditNote(access, note),
    delete: canDeleteNote(access, note),
    changeVisibility: canChangeNoteVisibility(access, note),
  };
}

async function toDetail(db: Db, access: WorkspaceAccess, row: DetailRow): Promise<NoteDetail> {
  const tags = await getTagsForNotes(access.userId, access.workspaceId, [row.id], db);
  return {
    id: row.id,
    title: row.title,
    noteType: row.noteType,
    visibility: row.visibility,
    team: row.team,
    author: authorOf(row),
    isPinned: row.isPinned,
    isArchived: row.isArchived,
    rawContent: row.rawContent,
    bullets: row.bullets,
    takeaways: row.takeaways,
    tags: tags.get(row.id) ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    permissions: permissionsOf(access, row),
  };
}

// The caller's current access, reloaded inside the transaction (it may have changed since the
// request started). lock: also locks the workspace row, like the team actions do, so sharing
// with a team can't race with that team being deleted.
async function freshAccess(tx: Db, access: WorkspaceAccess, lock: boolean): Promise<WorkspaceAccess> {
  if (lock) return lockWorkspaceAccess(tx, access);
  const fresh = await loadWorkspaceAccess(access.userId, access.workspaceId, tx);
  if (!fresh) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return fresh;
}

// Locks the note row for the rest of the transaction (so two saves of the same note happen one
// at a time and the expectedUpdatedAt check can't be passed twice), then loads it.
async function lockedReadableNote(tx: Db, access: WorkspaceAccess, noteId: number): Promise<DetailRow> {
  await tx.$queryRaw`SELECT id FROM notes WHERE id = ${noteId} AND workspace_id = ${access.workspaceId} FOR UPDATE`;
  const note = await tx.note.findFirst({ where: { id: noteId, workspaceId: access.workspaceId }, select: detailSelect });
  if (!note || !canReadNote(access, note)) throw new HttpError(404, NOTE_NOT_FOUND);
  return note;
}

// The team a note may be shared with: one of this workspace (404 otherwise) that the author is
// in (canShareNoteWithTeam, 403 otherwise). Never in a Personal workspace.
async function shareableTeam(tx: Db, access: WorkspaceAccess, note: NoteResource, teamId: number) {
  if (access.type === "personal") throw new HttpError(400, PERSONAL_NOTES_PRIVATE, "PERSONAL_NOTES_PRIVATE");
  const team = await findTeamInWorkspace(access, teamId, tx);
  if (!team) throw new HttpError(404, TEAM_NOT_FOUND);
  if (!canShareNoteWithTeam(access, note, team)) throw new HttpError(403, NOT_IN_TEAM, "NOT_IN_TEAM");
  return tx.team.findUniqueOrThrow({ where: { id: team.id }, select: { id: true, name: true } });
}

async function recordNote(
  tx: Db,
  access: WorkspaceAccess,
  action: AuditAction,
  note: { id: number; title: string },
  metadata: AuditMetadata,
) {
  await record(
    {
      workspaceId: access.workspaceId,
      actorId: access.userId,
      action,
      entityType: "note",
      entityId: note.id,
      // A title snapshot (addresses and links hidden), never the note's content.
      metadata: { noteId: note.id, noteTitle: safeName(note.title), ...metadata },
    },
    tx,
  );
}

// ---------------------------------------------------------------------------
// Bullets and takeaways

type ItemStore = {
  findMany(args: { where: { noteId: number }; select: typeof itemSelect }): Promise<NoteItem[]>;
  deleteMany(args: { where: { noteId: number; id: { notIn: number[] } } }): Promise<unknown>;
  update(args: { where: { id: number }; data: { content: string; position: number } }): Promise<unknown>;
  createMany(args: { data: { noteId: number; content: string; position: number }[] }): Promise<unknown>;
};
const itemStore = (tx: Db, kind: "bullets" | "takeaways") =>
  (kind === "bullets" ? tx.noteBullet : tx.takeaway) as unknown as ItemStore;

// Replaces the whole list, in the order given (position 0, 1, 2...). An item sent with its id
// keeps it (so whatever points at it later, such as a task, stays linked); items left out are
// deleted; items without an id are new. Only rows that really change are written.
async function replaceItems(tx: Db, kind: "bullets" | "takeaways", noteId: number, list: NoteItemInput[]) {
  const store = itemStore(tx, kind);
  const existing = new Map((await store.findMany({ where: { noteId }, select: itemSelect })).map((i) => [i.id, i]));
  const kept = list.flatMap((entry) => (entry.id ? [entry.id] : []));
  if (kept.some((id) => !existing.has(id))) throw new HttpError(400, ITEM_NOT_FOUND, "ITEM_NOT_FOUND");
  await store.deleteMany({ where: { noteId, id: { notIn: kept } } });
  const created: { noteId: number; content: string; position: number }[] = [];
  for (const [position, entry] of list.entries()) {
    const before = entry.id ? existing.get(entry.id) : undefined;
    if (!before) created.push({ noteId, content: entry.content, position });
    else if (before.content !== entry.content || before.position !== position) {
      await store.update({ where: { id: before.id }, data: { content: entry.content, position } });
    }
  }
  if (created.length) await store.createMany({ data: created });
}

// ---------------------------------------------------------------------------
// Create, read, update, delete

export async function createNote(access: WorkspaceAccess, input: CreateNoteInput): Promise<NoteDetail> {
  const shared = input.visibility === "team";
  return prisma.$transaction(async (tx) => {
    const fresh = await freshAccess(tx, access, shared);
    const draft: NoteResource = { id: 0, userId: fresh.userId, workspaceId: fresh.workspaceId, teamId: null, visibility: "private" };
    const team = shared ? await shareableTeam(tx, fresh, draft, input.teamId!) : null;
    const note = await tx.note.create({
      data: {
        userId: fresh.userId,
        workspaceId: fresh.workspaceId,
        title: input.title,
        noteType: input.noteType,
        rawContent: input.rawContent,
        visibility: team ? "team" : "private",
        teamId: team?.id ?? null,
        bullets: { create: input.bullets.map((entry, position) => ({ content: entry.content, position })) },
        takeaways: { create: input.takeaways.map((entry, position) => ({ content: entry.content, position })) },
      },
      select: detailSelect,
    });
    if (team) await recordNote(tx, fresh, "NOTE_CREATED", note, { teamId: team.id, teamName: team.name });
    return toDetail(tx, fresh, note);
  });
}

export async function getNote(access: WorkspaceAccess, noteId: number): Promise<NoteDetail> {
  const note = await prisma.note.findFirst({ where: { id: noteId, workspaceId: access.workspaceId }, select: detailSelect });
  if (!note || !canReadNote(access, note)) throw new HttpError(404, NOTE_NOT_FOUND);
  return toDetail(prisma, access, note);
}

// Not readable: 404. Readable but not editable (canEditNote): 403. Visibility: the author only
// (canChangeNoteVisibility, 403). Stale expectedUpdatedAt: 409 NOTE_CONFLICT, nothing saved.
export async function updateNote(access: WorkspaceAccess, noteId: number, input: UpdateNoteInput): Promise<NoteDetail> {
  const visibilityChange = input.visibility !== undefined;
  return prisma.$transaction(async (tx) => {
    // Workspace first, then the note: the same order as deleting a team, so they can't deadlock.
    const fresh = await freshAccess(tx, access, visibilityChange);
    const note = await lockedReadableNote(tx, fresh, noteId);
    if (!canEditNote(fresh, note)) throw new HttpError(403, FORBIDDEN);
    if (visibilityChange && !canChangeNoteVisibility(fresh, note)) {
      throw new HttpError(403, ONLY_AUTHOR_VISIBILITY, "ONLY_AUTHOR_VISIBILITY");
    }
    if (input.expectedUpdatedAt && new Date(input.expectedUpdatedAt).getTime() !== note.updatedAt.getTime()) {
      throw new HttpError(409, NOTE_CONFLICT, "NOTE_CONFLICT", { updatedAt: note.updatedAt.toISOString() });
    }

    let visibility: { visibility: Visibility; teamId: number | null } | null = null;
    let teamName: string | null = null;
    if (input.visibility === "team") {
      const team = await shareableTeam(tx, fresh, note, input.teamId as number);
      visibility = { visibility: "team", teamId: team.id };
      teamName = team.name;
    } else if (input.visibility === "private") {
      visibility = { visibility: "private", teamId: null };
    }
    const visibilityChanged =
      visibility !== null && (visibility.visibility !== note.visibility || visibility.teamId !== note.teamId);

    if (input.bullets) await replaceItems(tx, "bullets", note.id, input.bullets);
    if (input.takeaways) await replaceItems(tx, "takeaways", note.id, input.takeaways);
    const updated = await tx.note.update({
      where: { id: note.id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.noteType !== undefined ? { noteType: input.noteType } : {}),
        ...(input.rawContent !== undefined ? { rawContent: input.rawContent } : {}),
        ...(input.isPinned !== undefined ? { isPinned: input.isPinned } : {}),
        ...(input.isArchived !== undefined ? { isArchived: input.isArchived } : {}),
        ...(visibilityChanged ? visibility : {}),
        // Always moves, also when only bullets or takeaways changed, so expectedUpdatedAt catches it.
        updatedAt: new Date(),
      },
      select: detailSelect,
    });
    if (visibilityChanged) {
      await recordNote(tx, fresh, "NOTE_VISIBILITY_CHANGED", updated, {
        fromVisibility: note.visibility,
        toVisibility: updated.visibility,
        fromTeamId: note.teamId,
        fromTeamName: note.team?.name ?? null,
        teamId: updated.teamId,
        teamName,
      });
    }
    return toDetail(tx, fresh, updated);
  });
}

// Hard delete: bullets, takeaways, tag links and tasks go with it (database cascade).
export async function deleteNote(access: WorkspaceAccess, noteId: number): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const fresh = await freshAccess(tx, access, false);
    const note = await lockedReadableNote(tx, fresh, noteId);
    if (!canDeleteNote(fresh, note)) throw new HttpError(403, FORBIDDEN);
    await tx.note.delete({ where: { id: note.id } });
    if (note.visibility === "team") {
      await recordNote(tx, fresh, "NOTE_DELETED", note, { teamId: note.teamId, teamName: note.team?.name ?? null });
    }
  });
}

// A private copy for the caller, from any note they can read: content, bullets and takeaways;
// not the tags (they are personal), the pin or the archive state.
export async function duplicateNote(access: WorkspaceAccess, noteId: number, title?: string): Promise<NoteDetail> {
  return prisma.$transaction(async (tx) => {
    const fresh = await freshAccess(tx, access, false);
    const source = await tx.note.findFirst({ where: { id: noteId, workspaceId: fresh.workspaceId }, select: detailSelect });
    if (!source || !canReadNote(fresh, source)) throw new HttpError(404, NOTE_NOT_FOUND);
    const copy = await tx.note.create({
      data: {
        userId: fresh.userId,
        workspaceId: fresh.workspaceId,
        title: title ?? source.title,
        noteType: source.noteType,
        rawContent: source.rawContent,
        visibility: "private",
        teamId: null,
        bullets: { create: source.bullets.map(({ content }, position) => ({ content, position })) },
        takeaways: { create: source.takeaways.map(({ content }, position) => ({ content, position })) },
      },
      select: detailSelect,
    });
    return toDetail(tx, fresh, copy);
  });
}

// ---------------------------------------------------------------------------
// List

type Cursor = { s: NoteSort; o: SortOrder; p: boolean; v: string; id: number };

function encodeCursor(sort: NoteSort, order: SortOrder, row: ListRow): string {
  const value = sort === "title" ? row.title : row[sort].toISOString();
  return Buffer.from(JSON.stringify({ s: sort, o: order, p: row.isPinned, v: value, id: row.id } satisfies Cursor)).toString(
    "base64url",
  );
}

function decodeCursor(raw: string, sort: NoteSort, order: SortOrder): Cursor {
  try {
    const cursor = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as Cursor;
    const valid =
      cursor.s === sort &&
      cursor.o === order &&
      typeof cursor.p === "boolean" &&
      typeof cursor.v === "string" &&
      Number.isInteger(cursor.id) &&
      (sort === "title" || !Number.isNaN(new Date(cursor.v).getTime()));
    if (valid) return cursor;
  } catch {
    // Falls through to the same 400.
  }
  throw new HttpError(400, INVALID_CURSOR);
}

// Notes after the cursor in the order: pinned first, then the sort field, then id.
function afterCursor(cursor: Cursor, sort: NoteSort, order: SortOrder): Prisma.NoteWhereInput {
  const cmp = order === "desc" ? "lt" : "gt";
  const value = sort === "title" ? cursor.v : new Date(cursor.v);
  const samePin: Prisma.NoteWhereInput[] = [
    { isPinned: cursor.p, [sort]: { [cmp]: value } },
    { isPinned: cursor.p, [sort]: value, id: { [cmp]: cursor.id } },
  ];
  return { OR: cursor.p ? [...samePin, { isPinned: false }] : samePin };
}

// Only notes the caller can read (readableNotesWhere), filtered, pinned first. A fixed number of
// queries whatever the page size: the notes (with team, author and counts), their previews, and
// the caller's tags on them (plus one for a tag filter).
export async function listNotes(access: WorkspaceAccess, query: ListNotesQuery): Promise<NotePage> {
  const { sort, order, limit } = query;
  const where: Prisma.NoteWhereInput[] = [readableNotesWhere(access)];
  if (query.visibility) where.push({ visibility: query.visibility });
  if (query.teamId) where.push({ teamId: query.teamId });
  if (query.noteType) where.push({ noteType: query.noteType });
  if (query.archived !== "all") where.push({ isArchived: query.archived === "true" });
  if (query.pinned !== undefined) where.push({ isPinned: query.pinned });
  if (query.authorId) where.push({ userId: query.authorId === "me" ? access.userId : query.authorId });
  if (query.createdFrom || query.createdTo) {
    where.push({ createdAt: { ...(query.createdFrom ? { gte: query.createdFrom } : {}), ...(query.createdTo ? { lte: query.createdTo } : {}) } });
  }
  if (query.tags.tagIds.length) {
    // The caller's own tags; combined with readableNotesWhere above (the helper doesn't check visibility).
    const ids = await findNoteIdsByTags(access.userId, access.workspaceId, query.tags.tagIds, query.tags.mode);
    where.push({ id: { in: ids } });
  }
  if (query.cursor) where.push(afterCursor(decodeCursor(query.cursor, sort, order), sort, order));

  const rows = await prisma.note.findMany({
    where: { AND: where },
    orderBy: [{ isPinned: "desc" }, { [sort]: order }, { id: order }],
    take: limit + 1,
    select: { ...listSelect, _count: { select: { bullets: true, takeaways: true } } },
  });
  const page = rows.slice(0, limit);
  const ids = page.map((row) => row.id);
  const [previews, tags] = await Promise.all([
    ids.length
      ? prisma.$queryRaw<{ id: number; preview: string }[]>`
          SELECT id, LEFT(raw_content, ${NOTE_PREVIEW_LENGTH}::int) AS preview FROM notes WHERE id = ANY(${ids}::int[])`
      : Promise.resolve([]),
    getTagsForNotes(access.userId, access.workspaceId, ids),
  ]);
  const previewOf = new Map(previews.map((row) => [row.id, row.preview]));
  const notes: NoteListItem[] = page.map(({ _count, ...row }) => ({
    id: row.id,
    title: row.title,
    noteType: row.noteType,
    visibility: row.visibility,
    team: row.team,
    author: authorOf(row),
    isPinned: row.isPinned,
    isArchived: row.isArchived,
    bulletCount: _count.bullets,
    takeawayCount: _count.takeaways,
    preview: previewOf.get(row.id) ?? "",
    tags: tags.get(row.id) ?? [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
  return { notes, nextCursor: rows.length > limit ? encodeCursor(sort, order, page[page.length - 1]) : null };
}
