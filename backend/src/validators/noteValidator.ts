import { z } from "zod";
import {
  MAX_BULLETS,
  MAX_TAKEAWAYS,
  NOTE_CONTENT_MAX,
  NOTE_ITEM_MAX,
  NOTE_PAGE_DEFAULT,
  NOTE_LIST_SORTS,
  NOTE_PAGE_MAX,
  NOTE_SEARCH_MAX,
  NOTE_SEARCH_MAX_WORDS,
  NOTE_SEARCH_MIN,
  NOTE_TITLE_MAX,
  NOTE_TYPES,
  VISIBILITIES,
} from "../types/noteTypes";
import { isCalendarDate } from "../utils/calendarDate";
import { foldText } from "../utils/searchText";
import { tagFilterQuery } from "./tagValidator";

// Plain text only: stored as given (trimmed), never as HTML; the app shows it as text.
// Postgres text can't hold NUL characters, so they are refused.

export const TITLE_ERROR = `Use a title between 1 and ${NOTE_TITLE_MAX} characters.`;
export const CONTENT_ERROR = `Your notes can be up to ${NOTE_CONTENT_MAX.toLocaleString("en-US")} characters.`;
export const ITEM_ERROR = `Each item can be up to ${NOTE_ITEM_MAX.toLocaleString("en-US")} characters.`;
export const BULLETS_ERROR = `A note can have up to ${MAX_BULLETS} bullet points.`;
export const TAKEAWAYS_ERROR = `A note can have up to ${MAX_TAKEAWAYS} key takeaways.`;
export const TEAM_REQUIRED = "Choose a team to share this note with.";
export const TEAM_NOT_ALLOWED = "A private note has no team.";
export const TEAM_NEEDS_VISIBILITY = "Send visibility with teamId.";
export const NOTE_UPDATE_EMPTY = "Nothing to change.";
export const SEARCH_LENGTH_ERROR = `Search for ${NOTE_SEARCH_MIN} to ${NOTE_SEARCH_MAX} characters.`;
export const SEARCH_WORDS_ERROR = `Search for up to ${NOTE_SEARCH_MAX_WORDS} words.`;
export const RELEVANCE_NEEDS_SEARCH = "Sort by relevance needs a search.";

const chars = (value: string) => Array.from(value).length;
const noNul = (value: string) => !value.includes("\u0000");

const id = (message: string) =>
  z.number({ error: message }).int(message).positive(message).max(2_147_483_647, message);

// One line: runs of spaces (and new lines) become one space.
const title = z
  .string({ error: TITLE_ERROR })
  .transform((value) => value.replace(/\s+/g, " ").trim())
  .refine((value) => value.length > 0 && chars(value) <= NOTE_TITLE_MAX, TITLE_ERROR)
  .refine(noNul, TITLE_ERROR);

const rawContent = z
  .string({ error: CONTENT_ERROR })
  .transform((value) => value.trim())
  .refine((value) => chars(value) <= NOTE_CONTENT_MAX && noNul(value), CONTENT_ERROR);

const itemContent = z
  .string({ error: ITEM_ERROR })
  .transform((value) => value.trim())
  .refine((value) => value.length > 0 && chars(value) <= NOTE_ITEM_MAX && noNul(value), ITEM_ERROR);

// A bullet or takeaway: a string (a new item), or { id?, content } to keep an existing item's id.
const item = z.preprocess(
  (value) => (typeof value === "string" ? { content: value } : value),
  z.strictObject({ id: id("Unknown item.").optional(), content: itemContent }, { error: ITEM_ERROR }),
);

const items = (max: number, message: string) =>
  z
    .array(item, { error: message })
    .max(max, message)
    .refine((list) => {
      const ids = list.flatMap((entry) => (entry.id ? [entry.id] : []));
      return new Set(ids).size === ids.length;
    }, "Each item can appear only once.");

const noteType = z.enum(NOTE_TYPES, { error: "Choose a note type." });
const visibility = z.enum(VISIBILITIES, { error: "Choose private or team." });
const teamId = id("Choose a team to share this note with.");

export const NOTE_DATE_ERROR = "Use a note date like 2026-03-18.";

// The client never chooses the author, the workspace or the timestamps: anything else in the
// body (authorId, userId, workspaceId, createdAt...) is refused with "Invalid request.".
export const createNoteSchema = z
  .strictObject(
    {
      title,
      noteType: noteType.default("general"),
      rawContent: rawContent.default(""),
      visibility: visibility.default("private"),
      teamId: teamId.optional(),
      bullets: items(MAX_BULLETS, BULLETS_ERROR).default([]),
      takeaways: items(MAX_TAKEAWAYS, TAKEAWAYS_ERROR).default([]),
      // The note's day (a lecture or meeting date, YYYY-MM-DD), for the calendar. Today (UTC)
      // when left out.
      noteDate: z.string({ error: NOTE_DATE_ERROR }).refine(isCalendarDate, NOTE_DATE_ERROR).optional(),
    },
    { error: "Invalid request." },
  )
  .refine((body) => body.visibility !== "team" || body.teamId !== undefined, TEAM_REQUIRED)
  .refine((body) => body.visibility !== "private" || body.teamId === undefined, TEAM_NOT_ALLOWED)
  // A new note has no items yet, so ids mean nothing here.
  .refine((body) => [...body.bullets, ...body.takeaways].every((entry) => !entry.id), "Unknown item.");

export const updateNoteSchema = z
  .strictObject(
    {
      title: title.optional(),
      noteType: noteType.optional(),
      rawContent: rawContent.optional(),
      visibility: visibility.optional(),
      // null (or left out) with visibility private.
      teamId: teamId.nullable().optional(),
      isPinned: z.boolean({ error: "isPinned must be true or false." }).optional(),
      isArchived: z.boolean({ error: "isArchived must be true or false." }).optional(),
      bullets: items(MAX_BULLETS, BULLETS_ERROR).optional(),
      takeaways: items(MAX_TAKEAWAYS, TAKEAWAYS_ERROR).optional(),
      // The note's updatedAt as the client last saw it: 409 NOTE_CONFLICT when it has changed since.
      expectedUpdatedAt: z.iso.datetime({ error: "Invalid expectedUpdatedAt." }).optional(),
      // How many comments the person was told the new team will see (409 COMMENTS_WILL_BE_SHARED).
      confirmComments: z.number({ error: "Invalid confirmComments." }).int().min(0).optional(),
    },
    { error: "Invalid request." },
  )
  .refine(
    ({ expectedUpdatedAt: _ignored, confirmComments: _confirmed, ...changes }) => Object.values(changes).some((value) => value !== undefined),
    NOTE_UPDATE_EMPTY,
  )
  .refine((body) => body.teamId === undefined || body.visibility !== undefined, TEAM_NEEDS_VISIBILITY)
  .refine((body) => body.visibility !== "team" || typeof body.teamId === "number", TEAM_REQUIRED)
  .refine((body) => body.visibility !== "private" || !body.teamId, TEAM_NOT_ALLOWED);

export const duplicateNoteSchema = z.strictObject({ title: title.optional() }, { error: "Invalid request." });

// ---------------------------------------------------------------------------
// GET /notes

const LIMIT_ERROR = `limit must be a number from 1 to ${NOTE_PAGE_MAX}.`;
const bool = (name: string) =>
  z.enum(["true", "false"], { error: `${name} must be true or false.` }).transform((value) => value === "true");
// An ISO date (2026-03-18) or date and time.
const date = (label: string) =>
  z
    .string({ error: `Invalid ${label} date.` })
    .regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/, `Invalid ${label} date.`)
    .transform((value) => new Date(value))
    .refine((value) => !Number.isNaN(value.getTime()), `Invalid ${label} date.`);
const numericId = (message: string) =>
  z.string({ error: message }).regex(/^[1-9]\d{0,9}$/, message).transform(Number).pipe(id(message));

export const listNotesQuery = z
  .strictObject(
    {
      visibility: visibility.optional(),
      teamId: numericId("Invalid teamId.").optional(),
      noteType: noteType.optional(),
      // false (default): active notes; true: archived only; all: both.
      archived: z.enum(["true", "false", "all"], { error: "archived must be true, false or all." }).default("false"),
      pinned: bool("pinned").optional(),
      // Notes with an open task, with tasks all completed, or with no task (only tasks the
      // caller can read count).
      taskStatus: z.enum(["open", "completed", "none"], { error: "taskStatus must be open, completed or none." }).optional(),
      // "me" or a member's id.
      authorId: z.union([z.literal("me"), numericId("Invalid authorId.")]).optional(),
      createdFrom: date("createdFrom").optional(),
      createdTo: date("createdTo").optional(),
      tagId: z.string().optional(),
      tagIds: z.string().optional(),
      tagMatch: z.string().optional(),
      // Search text: every word must appear (in the title, the content, a bullet, a takeaway or
      // one of the caller's tags), ignoring case and accents. Turned into folded words below.
      q: z
        .string({ error: SEARCH_LENGTH_ERROR })
        .transform((value) => value.normalize("NFC").replace(/\s+/g, " ").trim())
        .refine((value) => chars(value) >= NOTE_SEARCH_MIN && chars(value) <= NOTE_SEARCH_MAX, SEARCH_LENGTH_ERROR)
        .refine(noNul, SEARCH_LENGTH_ERROR)
        .optional(),
      // Default: relevance with a search, updatedAt without.
      sort: z.enum(NOTE_LIST_SORTS, { error: "sort must be relevance, updatedAt, createdAt or title." }).optional(),
      // Default: newest first for dates, A to Z for titles.
      order: z.enum(["asc", "desc"], { error: "order must be asc or desc." }).optional(),
      limit: z.coerce
        .number({ error: LIMIT_ERROR })
        .int(LIMIT_ERROR)
        .min(1, LIMIT_ERROR)
        .max(NOTE_PAGE_MAX, LIMIT_ERROR)
        .default(NOTE_PAGE_DEFAULT),
      cursor: z.string().max(500, "Invalid cursor.").optional(),
    },
    { error: "Unknown filter." },
  )
  .transform(({ tagId, tagIds, tagMatch, q, sort: askedSort, ...rest }, ctx) => {
    const tags = tagFilterQuery.safeParse({ tagId, tagIds, tagMatch });
    if (!tags.success) {
      ctx.addIssue({ code: "custom", message: tags.error.issues[0]?.message ?? "Invalid tag filter." });
      return z.NEVER;
    }
    // Folded, unique words; a word made only of marks (an Arabic vowel sign) folds to nothing.
    const words = q ? [...new Set(q.split(" ").map(foldText).filter(Boolean))] : [];
    if (q && !words.length) {
      ctx.addIssue({ code: "custom", message: SEARCH_LENGTH_ERROR });
      return z.NEVER;
    }
    if (words.length > NOTE_SEARCH_MAX_WORDS) {
      ctx.addIssue({ code: "custom", message: SEARCH_WORDS_ERROR });
      return z.NEVER;
    }
    if (askedSort === "relevance" && !q) {
      ctx.addIssue({ code: "custom", message: RELEVANCE_NEEDS_SEARCH });
      return z.NEVER;
    }
    const sort = askedSort ?? (q ? "relevance" : "updatedAt");
    // Relevance is always best first.
    const order = sort === "relevance" ? "desc" : (rest.order ?? (sort === "title" ? "asc" : "desc"));
    return { ...rest, sort, order, tags: tags.data, search: words.length ? { words } : null };
  });

export type CreateNoteInput = z.infer<typeof createNoteSchema>;
export type UpdateNoteInput = z.infer<typeof updateNoteSchema>;
export type NoteItemInput = { id?: number; content: string };
export type ListNotesQuery = z.infer<typeof listNotesQuery>;
