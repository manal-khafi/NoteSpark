import type { NoteDetail } from "./noteTypes";
import type { TaskDetail } from "./taskTypes";

export const AI_MAX_TASKS = 20;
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
// Why the result did not come from the external model, when it did not (safe to show and log):
// - not_configured: no AI_SERVICE_URL in production;
// - unreachable: no connection (DNS, refused, reset: wrong host, port, BIND or private network);
// - timeout: no answer within AI_SERVICE_TIMEOUT_MS;
// - unauthorized: the AI service answered 401/403 (AI_SERVICE_TOKEN differs or is missing);
// - bad_response: any other non-2xx status;
// - invalid_payload: a 2xx answer that is not valid JSON or not the expected shape;
// - llm_fallback: the AI service answered, but its external model failed (its rules answered).
export const AI_SERVICE_FAILURES = ["not_configured", "unreachable", "timeout", "unauthorized", "bad_response", "invalid_payload"] as const;
export type AiServiceFailure = (typeof AI_SERVICE_FAILURES)[number];
export type FallbackReason = AiServiceFailure | "llm_fallback";
export type AiMode = "local" | "external";

// How much AI may be used, strictest first (the order matters: see aiLevelService). off: none.
// local: NoteSpark's own rules on its servers, never an external provider. external: an external
// provider may be used, after the notice.
export const AI_LEVELS = ["off", "local", "external"] as const;
export type AiLevel = (typeof AI_LEVELS)[number];
export type AiLevelSource = "you" | "workspace" | "author";
// limitedBy: whose setting decided, or null when nothing limits it (external).
export type EffectiveAiLevel = { level: AiLevel; limitedBy: AiLevelSource | null };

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

// GET /api/health/ai: no URL, host, token or model, only yes/no answers.
export type AiServiceDiagnosis = {
  configured: boolean;
  reachable: boolean;
  // null: not checked (unreachable) or the AI service is too old to have /api/v1/auth-check.
  authOk: boolean | null;
  mode: "heuristic" | "llm" | null;
};
