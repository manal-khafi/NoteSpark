import type { TagRef } from "./tagTypes";

// Notes from the API (see backend/NOTES.md). Text is plain text: always render it as text.

export const NOTE_TYPES = ["lecture", "team_meeting", "study_session", "general"] as const;
export type NoteType = (typeof NOTE_TYPES)[number];
export type Visibility = "private" | "team";

// The labels and colors of the demo's note types (same translation keys).
export const NOTE_TYPE_LABELS: Record<NoteType, string> = {
  lecture: "Lecture",
  team_meeting: "Team Meeting",
  study_session: "Study Session",
  general: "General",
};
export const NOTE_TYPE_STYLES: Record<NoteType, string> = {
  lecture: "purple",
  team_meeting: "blue",
  study_session: "green",
  general: "gray",
};

export const NOTE_TITLE_MAX = 200;
export const NOTE_CONTENT_MAX = 100_000;
export const NOTE_ITEM_MAX = 1_000;
export const MAX_BULLETS = 200;
export const MAX_TAKEAWAYS = 50;
export const NOTE_PAGE_SIZE = 20;

export type NoteItem = { id: number; content: string; position: number };
export type NoteAuthor = { id: number; name: string };
export type NoteTeam = { id: number; name: string };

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
  preview: string;
  tags: TagRef[];
  createdAt: string;
  updatedAt: string;
};

export type NotePage = { notes: NoteListItem[]; nextCursor: string | null };

export type NoteDetail = Omit<NoteListItem, "preview" | "bulletCount" | "takeawayCount"> & {
  rawContent: string;
  bullets: NoteItem[];
  takeaways: NoteItem[];
  permissions: { edit: boolean; delete: boolean; changeVisibility: boolean };
};

// An item sent to the server: a string is new, { id, content } keeps an existing item.
export type NoteItemInput = string | { id: number; content: string };

export type NoteInput = {
  title: string;
  noteType: NoteType;
  rawContent: string;
  visibility: Visibility;
  teamId?: number;
  bullets: NoteItemInput[];
  takeaways: NoteItemInput[];
};

export type NoteChanges = Partial<Omit<NoteInput, "teamId">> & {
  teamId?: number | null;
  isPinned?: boolean;
  isArchived?: boolean;
  expectedUpdatedAt?: string;
};

export type NoteSort = "updatedAt" | "createdAt" | "title";

export type NoteFilters = {
  visibility: Visibility | "";
  teamId: number | null;
  noteType: NoteType | "";
  authorId: "me" | number | null;
  archived: "false" | "true" | "all";
  tagIds: number[];
  tagMatch: "any" | "all";
  sort: NoteSort;
};

export const DEFAULT_NOTE_FILTERS: NoteFilters = {
  visibility: "",
  teamId: null,
  noteType: "",
  authorId: null,
  archived: "false",
  tagIds: [],
  tagMatch: "any",
  sort: "updatedAt",
};
