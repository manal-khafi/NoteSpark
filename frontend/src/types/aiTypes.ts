// How much AI may be used on a note, for a user or a workspace (backend/AI.md).
export type AiLevel = "off" | "local" | "external";

// The level in effect for a note and whose setting decided it (null: nothing limits it).
export type AiLevelInfo = { level: AiLevel; limitedBy: "you" | "workspace" | "author" | null };
