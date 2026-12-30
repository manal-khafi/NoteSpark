import type { AiLevel, AiLevelInfo } from "./types/aiTypes";

// AI privacy controls (backend/AI.md): reading a level safely and the text shown for it. "local"
// is shown as "NoteSpark only": the note is processed on NoteSpark's servers, not on the device.

export const AI_LEVELS: readonly AiLevel[] = ["external", "local", "off"];

// Anything missing or unknown is null ("couldn't be read"), never a level.
export function parseAiLevel(value: unknown): AiLevel | null {
  return AI_LEVELS.find((level) => level === value) ?? null;
}

const SOURCES = ["you", "workspace", "author"] as const;

export function parseAiLevelInfo(value: unknown): AiLevelInfo | null {
  const { level: rawLevel, limitedBy: rawSource } = (value ?? {}) as { level?: unknown; limitedBy?: unknown };
  const level = parseAiLevel(rawLevel);
  if (!level) return null;
  return { level, limitedBy: SOURCES.find((source) => source === rawSource) ?? null };
}

export const AI_LEVEL_LABELS: Record<AiLevel, string> = {
  external: "External AI allowed",
  local: "NoteSpark only",
  off: "AI off",
};

export const AI_LEVEL_DESCRIPTIONS: Record<AiLevel, string> = {
  external: "An external AI provider may be used for suggestions. You’re always asked before a note is sent.",
  local: "Suggestions come from NoteSpark’s own servers, where the note is processed. It is not sent to an external AI provider.",
  off: "No AI suggestions. Notes are not processed by AI at all.",
};

export const AI_LEVEL_UNREADABLE = "We couldn’t check your AI settings, so nothing was sent. Please try again.";

// Why this level applies to the note on screen. The author is only ever called "the note’s author".
const REASONS = {
  you: "Because of your own setting.",
  workspace: "Because of this workspace’s setting.",
  author: "Because of the setting of the note’s author.",
};

export function aiLevelReason({ level, limitedBy }: AiLevelInfo): string {
  if (level === "external") return "No setting limits AI on this note.";
  return limitedBy ? REASONS[limitedBy] : "Because of an AI privacy setting.";
}
