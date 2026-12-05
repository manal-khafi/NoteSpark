import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prismaClient";
import { canManageTag, canTagNote } from "../policies/accessPolicies";
import type { WorkspaceAccess } from "../types/accessTypes";
import {
  DEFAULT_TAG_COLOR,
  MAX_TAGS_PER_NOTE,
  MAX_TAGS_PER_WORKSPACE,
  type NoteTagSummary,
  type TagColor,
  type TagLimits,
  type TagMatchMode,
  type TagSummary,
} from "../types/tagTypes";
import { HttpError } from "../utils/errorUtils";
import { NOTE_TAG_LIMIT } from "../validators/tagValidator";
import type { CreateTagInput, UpdateTagInput } from "../validators/tagValidator";
import { NOTE_NOT_FOUND, WORKSPACE_NOT_FOUND, loadWorkspaceAccess, readableNotesWhere } from "./accessService";

// Personal tags. Every query is limited to the caller (from the session) and the workspace in
// the route, so a tag of another user or another workspace is always the same 404.
// Nothing here writes to the audit log or sends notifications, and nothing is logged: tags are
// personal organisation data. See backend/TAGS.md.

export const TAG_NOT_FOUND = "Tag not found.";
export const TAG_EXISTS = "You already have a tag with this name.";
export const TAG_LIMIT_REACHED = `You can have up to ${MAX_TAGS_PER_WORKSPACE} tags in a workspace. Delete one to add another.`;

export const TAG_LIMITS: TagLimits = { tagsPerWorkspace: MAX_TAGS_PER_WORKSPACE, tagsPerNote: MAX_TAGS_PER_NOTE };

const tagSelect = { id: true, userId: true, workspaceId: true, name: true, color: true, createdAt: true } as const;
type TagRow = Prisma.TagGetPayload<{ select: typeof tagSelect }>;

const asColor = (color: string) => color as TagColor;
const toNoteTag = (tag: Pick<TagRow, "id" | "name" | "color">): NoteTagSummary => ({
  id: tag.id,
  name: tag.name,
  color: asColor(tag.color),
});

// Same order everywhere: by name (any case), then id.
const byName = (a: { name: string; id: number }, b: { name: string; id: number }) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.id - b.id;

function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

// Locks the caller's membership row for the rest of the transaction, so their tag changes in
// this workspace happen one at a time (the limits and the case-insensitive name check can't be
// passed twice at once), and reloads their access. A caller who is no longer a member gets 404.
async function lockMyTags(tx: Prisma.TransactionClient, access: WorkspaceAccess): Promise<WorkspaceAccess> {
  await tx.$queryRaw`SELECT id FROM workspace_members
    WHERE workspace_id = ${access.workspaceId} AND user_id = ${access.userId} FOR UPDATE`;
  const fresh = await loadWorkspaceAccess(access.userId, access.workspaceId, tx);
  if (!fresh) throw new HttpError(404, WORKSPACE_NOT_FOUND);
  return fresh;
}

async function myTagOr404(tx: Prisma.TransactionClient, access: WorkspaceAccess, tagId: number): Promise<TagRow> {
  const tag = await tx.tag.findFirst({
    where: { id: tagId, userId: access.userId, workspaceId: access.workspaceId },
    select: tagSelect,
  });
  if (!tag || !canManageTag(access, tag)) throw new HttpError(404, TAG_NOT_FOUND);
  return tag;
}

// The caller's tag with this name, whatever its case.
async function findByName(tx: Prisma.TransactionClient, access: WorkspaceAccess, name: string, exceptId?: number) {
  return tx.tag.findFirst({
    where: {
      userId: access.userId,
      workspaceId: access.workspaceId,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { NOT: { id: exceptId } } : {}),
    },
    select: tagSelect,
  });
}

async function assertBelowTagLimit(tx: Prisma.TransactionClient, access: WorkspaceAccess) {
  const count = await tx.tag.count({ where: { userId: access.userId, workspaceId: access.workspaceId } });
  if (count >= MAX_TAGS_PER_WORKSPACE) throw new HttpError(409, TAG_LIMIT_REACHED, "TAG_LIMIT_REACHED");
}

// The caller's tags with how many notes each is on, counting only notes they can read now.
async function summaries(
  access: WorkspaceAccess,
  where: Prisma.TagWhereInput = {},
  db: Prisma.TransactionClient = prisma,
): Promise<TagSummary[]> {
  const tags = await db.tag.findMany({
    where: { ...where, userId: access.userId, workspaceId: access.workspaceId },
    select: {
      id: true,
      name: true,
      color: true,
      createdAt: true,
      _count: { select: { notes: { where: { note: readableNotesWhere(access) } } } },
    },
  });
  return tags
    .map(({ _count, ...tag }) => ({ ...toNoteTag(tag), createdAt: tag.createdAt, noteCount: _count.notes }))
    .sort(byName);
}

async function summaryOf(tx: Prisma.TransactionClient, access: WorkspaceAccess, tagId: number): Promise<TagSummary> {
  const [tag] = await summaries(access, { id: tagId }, tx);
  if (!tag) throw new HttpError(404, TAG_NOT_FOUND);
  return tag;
}

// ---------------------------------------------------------------------------
// Tags

export async function listTags(access: WorkspaceAccess): Promise<TagSummary[]> {
  return summaries(access);
}

export async function createTag(access: WorkspaceAccess, input: CreateTagInput): Promise<TagSummary> {
  try {
    return await prisma.$transaction(async (tx) => {
      const fresh = await lockMyTags(tx, access);
      if (await findByName(tx, fresh, input.name)) throw new HttpError(409, TAG_EXISTS, "TAG_EXISTS");
      await assertBelowTagLimit(tx, fresh);
      const tag = await tx.tag.create({
        data: {
          userId: fresh.userId,
          workspaceId: fresh.workspaceId,
          name: input.name,
          color: input.color ?? DEFAULT_TAG_COLOR,
        },
        select: tagSelect,
      });
      return { ...toNoteTag(tag), createdAt: tag.createdAt, noteCount: 0 };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, TAG_EXISTS, "TAG_EXISTS");
    throw error;
  }
}

// Renaming to the same name in another case is allowed (it is the same tag).
export async function updateTag(access: WorkspaceAccess, tagId: number, input: UpdateTagInput): Promise<TagSummary> {
  try {
    return await prisma.$transaction(async (tx) => {
      const fresh = await lockMyTags(tx, access);
      const tag = await myTagOr404(tx, fresh, tagId);
      if (input.name !== undefined && (await findByName(tx, fresh, input.name, tag.id))) {
        throw new HttpError(409, TAG_EXISTS, "TAG_EXISTS");
      }
      await tx.tag.update({
        where: { id: tag.id },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.color !== undefined ? { color: input.color } : {}),
        },
      });
      return summaryOf(tx, fresh, tag.id);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, TAG_EXISTS, "TAG_EXISTS");
    throw error;
  }
}

// Removes the tag and its links to notes (database cascade). The notes are not touched.
export async function deleteTag(access: WorkspaceAccess, tagId: number): Promise<void> {
  const { count } = await prisma.tag.deleteMany({
    where: { id: tagId, userId: access.userId, workspaceId: access.workspaceId },
  });
  if (count === 0) throw new HttpError(404, TAG_NOT_FOUND);
}

// ---------------------------------------------------------------------------
// Tags on a note. Only note_tags rows are written, so the note itself (and its updatedAt) never
// changes. Other people's tags on the same note are never read or touched.

// The note must be in this workspace and readable by the caller, otherwise the usual 404.
async function noteToTagOr404(tx: Prisma.TransactionClient, access: WorkspaceAccess, noteId: number) {
  const note = await tx.note.findFirst({
    where: { id: noteId, workspaceId: access.workspaceId },
    select: { id: true, userId: true, workspaceId: true, teamId: true, visibility: true },
  });
  if (!note || !canTagNote(access, note)) throw new HttpError(404, NOTE_NOT_FOUND);
  return note;
}

async function myTagsOnNote(tx: Prisma.TransactionClient, access: WorkspaceAccess, noteId: number) {
  const tags = await getTagsForNotes(access.userId, access.workspaceId, [noteId], tx);
  return tags.get(noteId) ?? [];
}

// Replaces the caller's tags on the note with tagIds (at most MAX_TAGS_PER_NOTE, checked by the
// validator). Every id must be one of the caller's tags in this workspace, otherwise 404 and
// nothing changes.
export async function replaceNoteTags(
  access: WorkspaceAccess,
  noteId: number,
  tagIds: number[],
): Promise<NoteTagSummary[]> {
  return prisma.$transaction(async (tx) => {
    const fresh = await lockMyTags(tx, access);
    const note = await noteToTagOr404(tx, fresh, noteId);
    const ids = [...new Set(tagIds)];
    if (ids.length > MAX_TAGS_PER_NOTE) throw new HttpError(400, NOTE_TAG_LIMIT, "NOTE_TAG_LIMIT_REACHED");
    const owned = await tx.tag.count({ where: { id: { in: ids }, userId: fresh.userId, workspaceId: fresh.workspaceId } });
    if (owned !== ids.length) throw new HttpError(404, TAG_NOT_FOUND);

    await tx.noteTag.deleteMany({
      where: { noteId: note.id, tagId: { notIn: ids }, tag: { userId: fresh.userId, workspaceId: fresh.workspaceId } },
    });
    if (ids.length) {
      await tx.noteTag.createMany({ data: ids.map((tagId) => ({ noteId: note.id, tagId })), skipDuplicates: true });
    }
    return myTagsOnNote(tx, fresh, note.id);
  });
}

// Attaches the caller's tag with this name (any case) to the note, creating the tag when they
// have none. created says whether a new tag was made. Already on the note: nothing changes.
export async function attachTagByName(
  access: WorkspaceAccess,
  noteId: number,
  input: CreateTagInput,
): Promise<{ tag: NoteTagSummary; created: boolean; tags: NoteTagSummary[] }> {
  try {
    return await prisma.$transaction(async (tx) => {
      const fresh = await lockMyTags(tx, access);
      const note = await noteToTagOr404(tx, fresh, noteId);
      const current = await myTagsOnNote(tx, fresh, note.id);
      const existing = await findByName(tx, fresh, input.name);
      if (existing && current.some((tag) => tag.id === existing.id)) {
        return { tag: toNoteTag(existing), created: false, tags: current };
      }
      // Checked before creating anything, so a refused attach never leaves a new tag behind.
      if (current.length >= MAX_TAGS_PER_NOTE) throw new HttpError(409, NOTE_TAG_LIMIT, "NOTE_TAG_LIMIT_REACHED");

      let tag = existing;
      if (!tag) {
        await assertBelowTagLimit(tx, fresh);
        tag = await tx.tag.create({
          data: {
            userId: fresh.userId,
            workspaceId: fresh.workspaceId,
            name: input.name,
            color: input.color ?? DEFAULT_TAG_COLOR,
          },
          select: tagSelect,
        });
      }
      await tx.noteTag.create({ data: { noteId: note.id, tagId: tag.id } });
      return { tag: toNoteTag(tag), created: !existing, tags: await myTagsOnNote(tx, fresh, note.id) };
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError(409, TAG_EXISTS, "TAG_EXISTS");
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Helpers for the notes module. Both only ever use the caller's own tags, and NEITHER checks
// whether the caller can read the notes: combine them with readableNotesWhere (or the notes
// service's own visibility filter). See backend/TAGS.md.

// The caller's tags on each of these notes, in one query. Every note id asked for is in the
// map (with [] when it has none of the caller's tags).
export async function getTagsForNotes(
  userId: number,
  workspaceId: number,
  noteIds: number[],
  db: Prisma.TransactionClient = prisma,
): Promise<Map<number, NoteTagSummary[]>> {
  const ids = [...new Set(noteIds)];
  const result = new Map<number, NoteTagSummary[]>(ids.map((id) => [id, []]));
  if (!ids.length) return result;
  const rows = await db.$queryRaw<{ noteId: number; id: number; name: string; color: string }[]>`
    SELECT nt.note_id AS "noteId", t.id, t.name, t.color
    FROM note_tags nt
    JOIN tags t ON t.id = nt.tag_id
    WHERE t.user_id = ${userId} AND t.workspace_id = ${workspaceId} AND nt.note_id = ANY(${ids}::int[])`;
  for (const row of rows) result.get(row.noteId)?.push(toNoteTag(row));
  for (const tags of result.values()) tags.sort(byName);
  return result;
}

// Ids of the notes carrying the caller's tags: ANY of them, or ALL of them. A tag id that is not
// the caller's in this workspace never matches (so with ALL, nothing matches). An empty tagIds
// gives []: no tag filter means do not call this.
export async function findNoteIdsByTags(
  userId: number,
  workspaceId: number,
  tagIds: number[],
  mode: TagMatchMode = "any",
): Promise<number[]> {
  const ids = [...new Set(tagIds)];
  if (!ids.length) return [];
  const needed = mode === "all" ? ids.length : 1;
  const rows = await prisma.$queryRaw<{ noteId: number }[]>`
    SELECT nt.note_id AS "noteId"
    FROM note_tags nt
    JOIN tags t ON t.id = nt.tag_id
    WHERE t.user_id = ${userId} AND t.workspace_id = ${workspaceId} AND nt.tag_id = ANY(${ids}::int[])
    GROUP BY nt.note_id
    HAVING COUNT(*) >= ${needed}
    ORDER BY nt.note_id`;
  return rows.map((row) => row.noteId);
}
