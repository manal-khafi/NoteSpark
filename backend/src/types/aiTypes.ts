import type { NoteDetail } from "./noteTypes";
import type { TaskDetail } from "./taskTypes";

export const AI_MAX_TASKS = 20;
export const AI_DEFAULT_TIMEOUT_MS = 8_000;
export const AI_RATE_LIMIT_PER_MIN = 15;
export const AI_APPLY_RATE_LIMIT_PER_MIN = 30;
// At most this many characters of rawContent are sent to the AI service; the rest is cut.
export const AI_CONTENT_LIMIT = 20_000;

export type AiLanguage = "en" | "fr" | "ar";
export type StructureMode = "append" | "replace";
export type AiProvider = "openai_compatible" | "heuristic";
// llm: built by the external model. ai-service-heuristic: the Flask service's own rules (no
// model configured, not allowed, or the model failed). backend-fallback: the AI service was
// unreachable, slow or invalid, and the backend's basic rules built it.
export type AiSource = "llm" | "ai-service-heuristic" | "backend-fallback";
export type FallbackReason = "unavailable" | "timeout" | "invalid_response" | "llm_fallback";
export type AiMode = "local" | "external";

export type AiSuggestedTask = {
  title: string;
  description: string | null;
  dueDate: string | null;
};

export type AiServiceMeta = {
  provider: AiProvider;
  model: string | null;
  fallbackUsed: boolean;
  language?: AiLanguage;
};

export type AiServiceResponse = {
  bullets: string[];
  takeaways: string[];
  tasks: AiSuggestedTask[];
  meta?: AiServiceMeta;
};

// POST .../structure: suggestions only. Nothing is saved.
export type StructurePreview = {
  suggestions: { bullets: string[]; takeaways: string[]; tasks: AiSuggestedTask[] };
  source: AiSource;
  fallbackUsed: boolean;
  fallbackReason?: FallbackReason;
  // The note was longer than AI_CONTENT_LIMIT characters: only the start was sent.
  truncated: boolean;
  contentLimit: number;
  // The note version the preview was built from; apply sends it back as expectedUpdatedAt.
  noteUpdatedAt: string;
  // Suggested tasks left out because the note already has a task with the same title.
  skippedDuplicateTasks: number;
  // Tasks linked to each current takeaway (takeaway id -> count), for the replace warning.
  linkedTasksByTakeaway: Record<string, number>;
};

// POST .../structure/apply: everything written in one transaction.
export type ApplyStructureResult = {
  note: NoteDetail;
  createdTasks: TaskDetail[];
  skippedDuplicateTasks: number;
  // Task links removed because their takeaway was replaced.
  unlinkedTasks: number;
};

export type AiStatus = { mode: AiMode };
