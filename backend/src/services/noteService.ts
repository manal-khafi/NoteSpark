import { createHash } from "node:crypto";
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
  NOTE_SNIPPET_LENGTH,
  SEARCH_FIELDS,
  type NoteDetail,
  type NoteItem,
  type NoteListItem,
  type NotePage,
  type NotePermissions,
  type NoteSnippet,
  type NoteSort,
  type SortOrder,
} from "../types/noteTypes";
import type { NoteTagSummary } from "../types/tagTypes";
import { HttpError } from "../utils/errorUtils";
import { FOLD_FROM, FOLD_TO, containsPattern, findRanges, foldText, makeSnippet } from "../utils/searchText";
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
  readableTasksWhere,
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
export const COMMENTS_WILL_BE_SHARED = "The team will also see the comments already here. Confirm to share them.";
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
  noteDate: true,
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
    noteDate: row.noteDate.toISOString().slice(0, 10),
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
        // Midnight UTC of that day (the calendar reads the UTC date); now when left out.
        ...(input.noteDate ? { noteDate: new Date(`${input.noteDate}T00:00:00.000Z`) } : {}),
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
    // Before anything is written: a team that gets the note also reads the comments already on it
    // and on its tasks. More of them than the person confirmed: ask again.
    if (visibilityChanged && visibility?.teamId) {
      const comments = await tx.comment.count({ where: { OR: [{ noteId: note.id }, { task: { noteId: note.id } }] } });
      if (comments > (input.confirmComments ?? 0)) {
        throw new HttpError(409, COMMENTS_WILL_BE_SHARED, "COMMENTS_WILL_BE_SHARED", { comments });
      }
    }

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

// For the AI apply step (aiService), inside its own transaction: the note locked, with the same
// checks as updateNote (404 not readable, 403 not editable, 409 stale expectedUpdatedAt).
export async function lockEditableNote(tx: Db, access: WorkspaceAccess, noteId: number, expectedUpdatedAt: string) {
  const fresh = await freshAccess(tx, access, false);
  const note = await lockedReadableNote(tx, fresh, noteId);
  if (!canEditNote(fresh, note)) throw new HttpError(403, FORBIDDEN);
  if (new Date(expectedUpdatedAt).getTime() !== note.updatedAt.getTime()) {
    throw new HttpError(409, NOTE_CONFLICT, "NOTE_CONFLICT", { updatedAt: note.updatedAt.toISOString() });
  }
  return { fresh, note };
}

// Writes new bullet and takeaway lists (same rules as updateNote; rawContent untouched).
export async function writeNoteItems(
  tx: Db,
  fresh: WorkspaceAccess,
  noteId: number,
  bullets: NoteItemInput[],
  takeaways: NoteItemInput[],
): Promise<NoteDetail> {
  await replaceItems(tx, "bullets", noteId, bullets);
  await replaceItems(tx, "takeaways", noteId, takeaways);
  const updated = await tx.note.update({ where: { id: noteId }, data: { updatedAt: new Date() }, select: detailSelect });
  return toDetail(tx, fresh, updated);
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

function encodeCursor(sort: NoteSort, order: SortOrder, row: Pick<ListRow, "id" | "title" | "isPinned" | "createdAt" | "updatedAt">): string {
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

// ---------------------------------------------------------------------------
// Search (q). See backend/NOTES.md, Search.

// Where a note's best match is: 0 title, 1 content, 2 a bullet or a takeaway, 3 a tag.
type Match = { id: number; rank: number };
type Candidate = { id: number; isPinned: boolean; updatedAt: Date; rank: number };

const folded = (column: string) => Prisma.sql`translate(lower(${Prisma.raw(column)}), ${FOLD_FROM}, ${FOLD_TO})`;

// The search conditions of each field, for one LIKE (one word) or LIKE ANY (any word).
function fieldMatches(access: WorkspaceAccess, like: Prisma.Sql) {
  return {
    title: Prisma.sql`${folded("n.title")} ${like}`,
    content: Prisma.sql`${folded("n.raw_content")} ${like}`,
    items: Prisma.sql`(EXISTS (SELECT 1 FROM note_bullets b WHERE b.note_id = n.id AND ${folded("b.content")} ${like})
      OR EXISTS (SELECT 1 FROM takeaways k WHERE k.note_id = n.id AND ${folded("k.content")} ${like}))`,
    // The caller's own tags only: another user's tag name never matches.
    tag: Prisma.sql`EXISTS (SELECT 1 FROM note_tags nt JOIN tags t ON t.id = nt.tag_id
      WHERE nt.note_id = n.id AND t.user_id = ${access.userId} AND t.workspace_id = ${access.workspaceId}
      AND ${folded("t.name")} ${like})`,
  };
}

// Which of these notes contain every word (each word in any field), and their rank. Only called
// with ids that already passed readableNotesWhere and the filters, so it never reads a note the
// caller can't see. LIKE on folded text: case and accents ignored; % _ \ in words are escaped.
async function matchNotes(access: WorkspaceAccess, noteIds: number[], words: string[]): Promise<Match[]> {
  if (!noteIds.length) return [];
  const every = words.map((word) => {
    const field = fieldMatches(access, Prisma.sql`LIKE ${containsPattern(word)}`);
    return Prisma.sql`(${field.title} OR ${field.content} OR ${field.items} OR ${field.tag})`;
  });
  const any = fieldMatches(access, Prisma.sql`LIKE ANY(${words.map(containsPattern)}::text[])`);
  return prisma.$queryRaw<Match[]>`
    SELECT n.id, (CASE WHEN ${any.title} THEN 0 WHEN ${any.content} THEN 1 WHEN ${any.items} THEN 2 ELSE 3 END)::int AS rank
    FROM notes n
    WHERE n.id = ANY(${noteIds}::int[]) AND ${Prisma.join(every, " AND ")}`;
}

// Relevance order: rank, then pinned first, then the most recently updated, then id.
const byRelevance = (a: Candidate, b: Candidate) =>
  a.rank - b.rank ||
  Number(b.isPinned) - Number(a.isPinned) ||
  b.updatedAt.getTime() - a.updatedAt.getTime() ||
  b.id - a.id;

// The relevance cursor has the same shape as the others plus the rank (r) and a hash of the
// search words (h): a cursor from another search is refused.
type RelevanceCursor = { s: "relevance"; o: "desc"; r: number; p: boolean; v: string; id: number; h: string };
const searchHash = (words: string[]) => createHash("sha256").update(words.join("\u0000")).digest("base64url").slice(0, 12);

function encodeRelevanceCursor(row: Candidate, words: string[]): string {
  const cursor: RelevanceCursor = { s: "relevance", o: "desc", r: row.rank, p: row.isPinned, v: row.updatedAt.toISOString(), id: row.id, h: searchHash(words) };
  return Buffer.from(JSON.stringify(cursor)).toString("base64url");
}

function decodeRelevanceCursor(raw: string, words: string[]): Candidate {
  try {
    const c = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as RelevanceCursor;
    const updatedAt = new Date(c.v);
    if (
      c.s === "relevance" &&
      c.o === "desc" &&
      Number.isInteger(c.r) &&
      typeof c.p === "boolean" &&
      typeof c.v === "string" &&
      !Number.isNaN(updatedAt.getTime()) &&
      Number.isInteger(c.id) &&
      c.h === searchHash(words)
    ) {
      return { id: c.id, rank: c.r, isPinned: c.p, updatedAt };
    }
  } catch {
    // Falls through to the same 400.
  }
  throw new HttpError(400, INVALID_CURSOR);
}

type SearchInfo = Required<Pick<NoteListItem, "matchedIn" | "titleMatches" | "snippet">>;

// Where each note of the page matched, and its snippet. Two queries for the whole page: the
// content of the notes whose content matches, and their first matching bullet and takeaway.
async function searchInfo(
  ids: number[],
  titles: Map<number, string>,
  tags: Map<number, NoteTagSummary[]>,
  words: string[],
): Promise<Map<number, SearchInfo>> {
  const patterns = words.map(containsPattern);
  const [contents, items] = ids.length
    ? await Promise.all([
        prisma.$queryRaw<{ id: number; text: string }[]>`
          SELECT id, raw_content AS text FROM notes n
          WHERE n.id = ANY(${ids}::int[]) AND ${folded("n.raw_content")} LIKE ANY(${patterns}::text[])`,
        prisma.$queryRaw<{ id: number; kind: "bullet" | "takeaway"; text: string }[]>`
          SELECT DISTINCT ON (note_id, kind) note_id AS id, kind, content AS text FROM (
            SELECT b.note_id, 'bullet' AS kind, b.content, b.position, b.id FROM note_bullets b
            WHERE b.note_id = ANY(${ids}::int[]) AND ${folded("b.content")} LIKE ANY(${patterns}::text[])
            UNION ALL
            SELECT k.note_id, 'takeaway' AS kind, k.content, k.position, k.id FROM takeaways k
            WHERE k.note_id = ANY(${ids}::int[]) AND ${folded("k.content")} LIKE ANY(${patterns}::text[])
          ) found
          ORDER BY note_id, kind, position, id`,
      ])
    : [[], []];
  const contentOf = new Map(contents.map((row) => [row.id, row.text]));
  const itemOf = new Map(items.map((row) => [`${row.id}:${row.kind}`, row.text]));

  return new Map(
    ids.map((id) => {
      const titleMatches = findRanges(titles.get(id) ?? "", words);
      const texts = {
        content: contentOf.get(id) ?? "",
        bullet: itemOf.get(`${id}:bullet`) ?? "",
        takeaway: itemOf.get(`${id}:takeaway`) ?? "",
      };
      const found = {
        content: findRanges(texts.content, words),
        bullet: findRanges(texts.bullet, words),
        takeaway: findRanges(texts.takeaway, words),
      };
      const tagMatch = (tags.get(id) ?? []).some((tag) => words.some((word) => foldText(tag.name).includes(word)));
      const matchedIn = SEARCH_FIELDS.filter((field) =>
        field === "title" ? titleMatches.length > 0 : field === "tag" ? tagMatch : found[field].length > 0,
      );
      let snippet: NoteSnippet | null = null;
      for (const field of ["content", "bullet", "takeaway"] as const) {
        if (!found[field].length) continue;
        const cut = makeSnippet(texts[field], found[field], NOTE_SNIPPET_LENGTH);
        if (!cut.ranges.length) continue;
        snippet = { field, text: cut.text, start: cut.ranges[0].start, length: cut.ranges[0].length, ranges: cut.ranges };
        break;
      }
      return [id, { matchedIn, titleMatches, snippet }];
    }),
  );
}

// ---------------------------------------------------------------------------

// Only notes the caller can read (readableNotesWhere), filtered, pinned first. A fixed number of
// queries whatever the page size: the notes (with team, author and counts), their previews, and
// the caller's tags on them (plus one for a tag filter). A search (q) adds a fixed number more:
// the readable, filtered ids, the match, and the page's snippets.
export async function listNotes(access: WorkspaceAccess, query: ListNotesQuery): Promise<NotePage> {
  const { sort, order, limit, search } = query;
  const where: Prisma.NoteWhereInput[] = [readableNotesWhere(access)];
  if (query.visibility) where.push({ visibility: query.visibility });
  if (query.teamId) where.push({ teamId: query.teamId });
  if (query.noteType) where.push({ noteType: query.noteType });
  if (query.archived !== "all") where.push({ isArchived: query.archived === "true" });
  if (query.pinned !== undefined) where.push({ isPinned: query.pinned });
  if (query.taskStatus) {
    // Only tasks the caller can read (readableTasksWhere), on top of readableNotesWhere above.
    const readable = readableTasksWhere(access);
    const openTask: Prisma.NoteWhereInput = { tasks: { some: { AND: [readable, { status: "open" }] } } };
    where.push(
      query.taskStatus === "open"
        ? openTask
        : query.taskStatus === "completed"
          ? { tasks: { some: readable }, NOT: openTask }
          : { tasks: { none: readable } },
    );
  }
  if (query.authorId) where.push({ userId: query.authorId === "me" ? access.userId : query.authorId });
  if (query.createdFrom || query.createdTo) {
    where.push({ createdAt: { ...(query.createdFrom ? { gte: query.createdFrom } : {}), ...(query.createdTo ? { lte: query.createdTo } : {}) } });
  }
  if (query.tags.tagIds.length) {
    // The caller's own tags; combined with readableNotesWhere above (the helper doesn't check visibility).
    const ids = await findNoteIdsByTags(access.userId, access.workspaceId, query.tags.tagIds, query.tags.mode);
    where.push({ id: { in: ids } });
  }

  let pageIds: number[];
  let nextCursor: string | null;
  if (search) {
    // The readable, filtered notes first; the text match only runs on them.
    const candidates = await prisma.note.findMany({ where: { AND: where }, select: { id: true, isPinned: true, updatedAt: true } });
    const matches = await matchNotes(access, candidates.map((row) => row.id), search.words);
    const rankOf = new Map(matches.map((row) => [row.id, row.rank]));
    if (sort === "relevance") {
      let ranked = candidates
        .filter((row) => rankOf.has(row.id))
        .map((row) => ({ ...row, rank: rankOf.get(row.id)! }))
        .sort(byRelevance);
      const total = rankOf.size;
      if (query.cursor) {
        const after = decodeRelevanceCursor(query.cursor, search.words);
        ranked = ranked.filter((row) => byRelevance(row, after) > 0);
      }
      const page = ranked.slice(0, limit);
      pageIds = page.map((row) => row.id);
      nextCursor = ranked.length > limit ? encodeRelevanceCursor(page[page.length - 1], search.words) : null;
      return loadPage(access, pageIds, nextCursor, total, search.words);
    }
    where.push({ id: { in: [...rankOf.keys()] } });
  }

  const listSort = sort as NoteSort;
  const filtered: Prisma.NoteWhereInput = { AND: [...where] };
  if (query.cursor) where.push(afterCursor(decodeCursor(query.cursor, listSort, order), listSort, order));
  const [rows, total] = await Promise.all([
    prisma.note.findMany({
      where: { AND: where },
      orderBy: [{ isPinned: "desc" }, { [listSort]: order }, { id: order }],
      take: limit + 1,
      select: { id: true, title: true, isPinned: true, createdAt: true, updatedAt: true },
    }),
    prisma.note.count({ where: filtered }),
  ]);
  const page = rows.slice(0, limit);
  pageIds = page.map((row) => row.id);
  nextCursor = rows.length > limit ? encodeCursor(listSort, order, page[page.length - 1]) : null;
  return loadPage(access, pageIds, nextCursor, total, search?.words ?? null);
}

// The notes of one page, in the given order, with counts, previews, the caller's tags and, for a
// search, where they matched.
async function loadPage(
  access: WorkspaceAccess,
  ids: number[],
  nextCursor: string | null,
  total: number,
  words: string[] | null,
): Promise<NotePage> {
  const [rows, previews, tags] = ids.length
    ? await Promise.all([
        prisma.note.findMany({
          where: { id: { in: ids } },
          select: { ...listSelect, _count: { select: { bullets: true, takeaways: true } } },
        }),
        prisma.$queryRaw<{ id: number; preview: string }[]>`
          SELECT id, LEFT(raw_content, ${NOTE_PREVIEW_LENGTH}::int) AS preview FROM notes WHERE id = ANY(${ids}::int[])`,
        getTagsForNotes(access.userId, access.workspaceId, ids),
      ])
    : [[], [], new Map<number, NoteTagSummary[]>()];
  const byId = new Map(rows.map((row) => [row.id, row]));
  const previewOf = new Map(previews.map((row) => [row.id, row.preview]));
  const info = words ? await searchInfo(ids, new Map(rows.map((row) => [row.id, row.title])), tags, words) : null;
  const notes: NoteListItem[] = ids.flatMap((id) => {
    const found = byId.get(id);
    if (!found) return []; // Deleted between the two queries.
    const { _count, ...row } = found;
    return [
      {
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
        ...(info ? info.get(row.id) : {}),
      },
    ];
  });
  return { notes, nextCursor, total };
}
