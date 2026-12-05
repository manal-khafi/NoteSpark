import type { NoteDetail } from "./noteTypes";
import type { TaskDetail } from "./taskTypes";

export const AI_MAX_TASKS = 20;
export const AI_DEFAULT_TIMEOUT_MS = 8_000;
export const AI_RATE_LIMIT_PER_MIN = 15;

export type AiLanguage = "en" | "fr" | "ar";
export type StructureMode = "append" | "replace";
export type AiProvider = "openai_compatible" | "heuristic";
export type AiSource = "ai" | "fallback";
export type FallbackReason = "unavailable" | "timeout" | "invalid_response" | "llm_fallback";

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

export type StructureNoteResult = {
  note: NoteDetail;
  suggestedTasks: AiSuggestedTask[];
  createdTasks: TaskDetail[];
  skippedDuplicateTasks: number;
  source: AiSource;
  provider: AiProvider;
  fallbackReason?: FallbackReason;
};
