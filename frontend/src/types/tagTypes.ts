// Personal tags (see backend/TAGS.md). Only the logged-in user ever sees their own tags.

// Same values as the backend (TAG_COLORS in backend/src/types/tagTypes.ts).
export const TAG_COLORS = ["neutral", "navy", "teal", "lightBlue", "yellow", "orange"] as const;
export type TagColor = (typeof TAG_COLORS)[number];

// Visible names of the colors: a color is never shown on its own.
export const TAG_COLOR_LABELS: Record<TagColor, string> = {
  neutral: "Neutral",
  navy: "Navy",
  teal: "Teal",
  lightBlue: "Light blue",
  yellow: "Yellow",
  orange: "Orange",
};

export const TAG_NAME_MAX = 30;
export const MAX_TAGS_PER_WORKSPACE = 100;
export const MAX_TAGS_PER_NOTE = 10;

// A tag as it appears on a note (and in TagChip / TagPicker).
export type TagRef = {
  id: number;
  name: string;
  color: TagColor;
};

// One of my tags, from GET /workspaces/:workspaceId/tags. noteCount counts only the notes I can read.
export type Tag = TagRef & {
  noteCount: number;
  createdAt: string;
};

export type TagLimits = { tagsPerWorkspace: number; tagsPerNote: number };

// POST /notes/:noteId/tags
export type AttachTagResult = { tag: TagRef; created: boolean; tags: TagRef[] };

// POST /notes/:noteId/tags/suggest: saves nothing. My existing tags first, then new names.
export type TagSuggestion = { kind: "existing"; tag: TagRef } | { kind: "new"; name: string };
export type TagSuggestions = {
  suggestions: TagSuggestion[];
  source: "llm" | "local";
  fallbackUsed: boolean;
  reason: "too_short" | "full" | "none" | null;
};
