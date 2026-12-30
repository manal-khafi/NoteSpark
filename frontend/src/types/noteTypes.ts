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
export const NOTE_SEARCH_MIN = 2;
export const NOTE_SEARCH_MAX = 100;

// Search results (GET /notes?q=): where a note matched, and plain-text positions to highlight.
export const SEARCH_FIELDS = ["title", "content", "bullet", "takeaway", "tag"] as const;
export type SearchField = (typeof SEARCH_FIELDS)[number];
export type TextRange = { start: number; length: number };
export type NoteSnippet = { field: "content" | "bullet" | "takeaway"; text: string; start: number; length: number; ranges: TextRange[] };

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
  // Only in search results.
  matchedIn?: SearchField[];
  titleMatches?: TextRange[];
  snippet?: NoteSnippet | null;
};

// total: every note that matches, over all pages.
export type NotePage = { notes: NoteListItem[]; nextCursor: string | null; total: number };

export type NoteDetail = Omit<
  NoteListItem,
  "preview" | "bulletCount" | "takeawayCount" | "matchedIn" | "titleMatches" | "snippet"
> & {
  rawContent: string;
  // The note's day (YYYY-MM-DD), shown on the calendar.
  noteDate: string;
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
  // The note's day (YYYY-MM-DD), for the calendar; set when the note is created.
  noteDate?: string;
};

export type NoteChanges = Partial<Omit<NoteInput, "teamId" | "noteDate">> & {
  teamId?: number | null;
  isPinned?: boolean;
  isArchived?: boolean;
  expectedUpdatedAt?: string;
  // The comments the person accepted to show to the new team (409 COMMENTS_WILL_BE_SHARED).
  confirmComments?: number;
};

export type StructureMode = "append" | "replace";

export type AiSuggestedTask = {
  title: string;
  description: string | null;
  dueDate: string | null;
};

// Who built the suggestions: an external model, the AI service's own rules, or (the AI service
// was not available) the backend's basic rules. See backend/AI.md.
export type AiSource = "llm" | "ai-service-heuristic" | "backend-fallback";
// Why the backend built the suggestions itself (backend-fallback), or llm_fallback when the AI
// service's own rules answered because its model failed. Categories only, never details.
export type AiFallbackReason =
  | "not_configured"
  | "unreachable"
  | "timeout"
  | "unauthorized"
  | "bad_response"
  | "invalid_payload"
  | "llm_fallback";

export type StructureNoteInput = {
  language?: "en" | "fr" | "ar";
  // The person accepted the external-provider notice.
  allowExternal?: boolean;
};

// Suggestions only: nothing is saved until applyStructure.
export type StructurePreview = {
  suggestions: { bullets: string[]; takeaways: string[]; tasks: AiSuggestedTask[] };
  source: AiSource;
  fallbackUsed: boolean;
  fallbackReason?: AiFallbackReason;
  truncated: boolean;
  contentLimit: number;
  noteUpdatedAt: string;
  skippedDuplicateTasks: number;
  linkedTasksByTakeaway: Record<string, number>;
};

export type ApplyStructureInput = {
  mode: StructureMode;
  expectedUpdatedAt: string;
  bullets: string[];
  takeaways: string[];
  tasks: AiSuggestedTask[];
  confirmReplace?: boolean;
};

export type ApplyStructureResult = {
  note: NoteDetail;
  createdTasks: unknown[];
  skippedDuplicateTasks: number;
  unlinkedTasks: number;
};

export type AiStatus = { mode: "local" | "external" };

// "relevance" only applies with a search; without one the list uses "updatedAt".
export type NoteSort = "relevance" | "updatedAt" | "createdAt" | "title";

export type NoteFilters = {
  // The search text as typed (searched once it has NOTE_SEARCH_MIN characters).
  q: string;
  visibility: Visibility | "";
  teamId: number | null;
  noteType: NoteType | "";
  authorId: "me" | number | null;
  archived: "false" | "true" | "all";
  pinned: "" | "true" | "false";
  // Notes with an open task, with tasks all completed, or with none (tasks I can see).
  taskStatus: "" | "open" | "completed" | "none";
  // Days (YYYY-MM-DD), in the user's time zone.
  createdFrom: string;
  createdTo: string;
  tagIds: number[];
  tagMatch: "any" | "all";
  sort: NoteSort;
};

export const DEFAULT_NOTE_FILTERS: NoteFilters = {
  q: "",
  visibility: "",
  teamId: null,
  noteType: "",
  authorId: null,
  archived: "false",
  pinned: "",
  taskStatus: "",
  createdFrom: "",
  createdTo: "",
  tagIds: [],
  tagMatch: "any",
  sort: "relevance",
};

// The search actually sent: spaces collapsed, and nothing below the minimum.
export function searchText(q: string): string {
  const text = q.replace(/\s+/g, " ").trim();
  return Array.from(text).length >= NOTE_SEARCH_MIN ? text : "";
}
