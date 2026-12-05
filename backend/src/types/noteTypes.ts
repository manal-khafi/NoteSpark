import type { NoteType, Visibility } from "@prisma/client";
import type { NoteTagSummary } from "./tagTypes";

// Notes: see backend/NOTES.md and ACCESS_RULES.md (Notes).

export const NOTE_TYPES = ["lecture", "team_meeting", "study_session", "general"] as const satisfies readonly NoteType[];
export const VISIBILITIES = ["private", "team"] as const satisfies readonly Visibility[];

export const NOTE_TITLE_MAX = 200;
export const NOTE_CONTENT_MAX = 100_000;
export const NOTE_ITEM_MAX = 1_000;
export const MAX_BULLETS = 200;
export const MAX_TAKEAWAYS = 50;
export const NOTE_PREVIEW_LENGTH = 200;
export const NOTE_PAGE_MAX = 50;
export const NOTE_PAGE_DEFAULT = 20;

export const NOTE_SORTS = ["updatedAt", "createdAt", "title"] as const;
export type NoteSort = (typeof NOTE_SORTS)[number];
export type SortOrder = "asc" | "desc";

// A bullet or a takeaway. Its id stays the same while it is edited or moved, so later features
// (tasks made from a takeaway) can point at it.
export type NoteItem = { id: number; content: string; position: number };

export type NoteAuthor = { id: number; name: string };
export type NoteTeam = { id: number; name: string };

// What the caller may do with the note, from the access policies (the buttons mirror them).
export type NotePermissions = {
  edit: boolean;
  delete: boolean;
  // Changing visibility (sharing with a team or making it private): the author only.
  changeVisibility: boolean;
};

// One note of GET /notes.
export type NoteListItem = {
  id: number;
  title: string;
  noteType: NoteType;
  visibility: Visibility;
  team: NoteTeam | null;
  author: NoteAuthor;
  isPinned: boolean;
  isArchived: boolean;
  bulletCount: number;
  takeawayCount: number;
  // The first NOTE_PREVIEW_LENGTH characters of rawContent.
  preview: string;
  // The caller's own tags only.
  tags: NoteTagSummary[];
  createdAt: Date;
  updatedAt: Date;
};

export type NotePage = { notes: NoteListItem[]; nextCursor: string | null };

// GET /notes/:noteId and the answer to every write.
export type NoteDetail = Omit<NoteListItem, "preview" | "bulletCount" | "takeawayCount"> & {
  rawContent: string;
  bullets: NoteItem[];
  takeaways: NoteItem[];
  permissions: NotePermissions;
};
