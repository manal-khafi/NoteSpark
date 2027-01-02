// Tags are personal: each one belongs to one user in one workspace, and nobody else ever sees
// it (not even workspace admins, and not on a shared team note). See backend/TAGS.md.

// The project palette, plus a neutral grey. Stored as text in Tag.color (VARCHAR(16)); Zod
// accepts only these values.
export const TAG_COLORS = ["neutral", "navy", "teal", "lightBlue", "yellow", "orange"] as const;
export type TagColor = (typeof TAG_COLORS)[number];
export const DEFAULT_TAG_COLOR: TagColor = "neutral";

export const TAG_NAME_MAX = 30;
// Per user, per workspace.
export const MAX_TAGS_PER_WORKSPACE = 100;
// Per user, per note: only the caller's own tags count, so every member has their own 10.
export const MAX_TAGS_PER_NOTE = 10;

// ANY: notes with at least one of the tags. ALL: notes with every one of them.
export type TagMatchMode = "any" | "all";

// A tag as it appears on a note.
export type NoteTagSummary = {
  id: number;
  name: string;
  color: TagColor;
};

// One of the caller's tags, from GET /tags. noteCount counts only the notes the caller can
// read right now (see readableNotesWhere in accessService).
export type TagSummary = NoteTagSummary & {
  noteCount: number;
  createdAt: Date;
};

export type TagLimits = {
  tagsPerWorkspace: number;
  tagsPerNote: number;
};

// Tag suggestions for a note: at most this many, and at most this many that aren't tags yet.
export const MAX_SUGGESTED_TAGS = 5;
export const MAX_NEW_SUGGESTED_TAGS = 2;
export type TagSuggestion = { kind: "existing"; tag: NoteTagSummary } | { kind: "new"; name: string };
// reason: why there are none. source: llm when the external model proposed the new names.
export type TagSuggestions = {
  suggestions: TagSuggestion[];
  source: "llm" | "local";
  fallbackUsed: boolean;
  reason: "too_short" | "full" | "none" | null;
};
