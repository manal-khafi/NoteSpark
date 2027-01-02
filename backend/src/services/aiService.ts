import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import type { WorkspaceAccess } from "../types/accessTypes";
import {
  AI_CONTENT_LIMIT,
  AI_MAX_TASKS,
  type AiLanguage,
  type AiServiceDiagnosis,
  type AiServiceFailure,
  type AiSource,
  type AiStatus,
  type AiSuggestedTask,
  type ApplyStructureResult,
  type FallbackReason,
  type StructurePreview,
} from "../types/aiTypes";
import { MAX_BULLETS, MAX_TAKEAWAYS, NOTE_ITEM_MAX } from "../types/noteTypes";
import { TASK_TITLE_MAX, type TaskDetail } from "../types/taskTypes";
import { HttpError } from "../utils/errorUtils";
import { headingLabel, withoutEmptyHeadings, withoutHeadingSuggestions } from "../utils/noteHeadings";
import {
  aiServiceResponseSchema,
  type ApplyStructureInput,
  type StructureNoteInput,
  type ValidatedAiResponse,
} from "../validators/aiValidator";
import { BULLETS_ERROR, TAKEAWAYS_ERROR, type NoteItemInput } from "../validators/noteValidator";
import { isCalendarDate } from "../validators/taskValidator";
import { assertCanEditNote } from "./accessService";
import { AI_OFF_MESSAGE, effectiveAiLevel } from "./aiLevelService";
import { getNote, lockEditableNote, writeNoteItems } from "./noteService";
import { createTaskIn, finishCreatedTask } from "./taskService";

// AI note structuring (see backend/AI.md). Two steps: structure builds a preview and saves
// nothing; apply writes the suggestions the person kept, all-or-nothing. Never logs note
// content, titles, bullets, takeaways or task text, and never modifies rawContent.

export const NOTE_EMPTY_ERROR = "Add some notes before structuring with AI.";

const normalizeKey = (text: string) => text.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

function dedupeStrings(items: string[], max: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    const key = normalizeKey(cleaned);
    if (!cleaned || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= max) break;
  }
  return out;
}

function dedupeTasks(tasks: AiSuggestedTask[], rawContent: string): AiSuggestedTask[] {
  const seen = new Set<string>();
  const out: AiSuggestedTask[] = [];
  for (const task of tasks) {
    const title = task.title.replace(/\s+/g, " ").trim();
    const key = normalizeKey(title);
    if (!title || seen.has(key)) continue;
    seen.add(key);
    // Never fabricate a due date: keep only explicit calendar dates present in rawContent.
    const dueDate = task.dueDate && rawContent.includes(task.dueDate) && isCalendarDate(task.dueDate) ? task.dueDate : null;
    out.push({ title, description: task.description ?? null, dueDate });
    if (out.length >= AI_MAX_TASKS) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Express deterministic fallback (used when Flask is unreachable, slow, or invalid)

const PREFIX_RE = /^\s*(?:[-*•–—]+|\d+[.)]|\[[ xX]?\])\s*/;
const TASK_PREFIX_RE =
  /^\s*(?:\[\s*\]\s*|(?:todo|action(?:\s+item)?|task|next\s+step|à\s+faire|tâche|مهمة|المطلوب)\s*[:\-–]\s*)/i;
const EN_TASK_RE =
  /\b(todo|action item|next step|must|need to|needs to|have to|should|will|prepare|review|send|update|create|fix|schedule|share|follow up|submit|complete|check|write|finalize|deploy|test)\b/i;
const FR_TASK_RE =
  /(?:^|\s)(à faire|il faut|je dois|tu dois|nous devons|vous devez|doit|devons|préparer|envoyer|réviser|vérifier|mettre à jour|créer|corriger|planifier|partager|finaliser|compléter|rédiger|tester)\b/i;
const AR_TASK_RE =
  /(يجب|ينبغي|علينا|سأقوم|سنقوم|يرجى|المطلوب|مهمة|مراجعة|إرسال|تحديث|إعداد|إنشاء|إصلاح|جدولة|مشاركة|متابعة|إكمال|كتابة)/;
const TAKEAWAY_CUE_RE =
  /(key takeaway|takeaway|important|conclusion|summary|in summary|therefore|decided|agreed|main point|overall|en résumé|résumé|à retenir|conclusion|décidé|décision|donc|l'essentiel|الخلاصة|الأهم|النتيجة|مهم|تم الاتفاق|الاستنتاج)/i;
const EXPLICIT_DATE_RE = /\b(\d{4}-\d{2}-\d{2})\b/g;

function extractExplicitDate(clause: string): string | null {
  for (const match of clause.matchAll(EXPLICIT_DATE_RE)) {
    if (isCalendarDate(match[1])) return match[1];
  }
  return null;
}

function detectLanguage(text: string, hint?: AiLanguage): AiLanguage {
  if (hint) return hint;
  if ((text.match(/[\u0600-\u06FF]/g) ?? []).length >= 2) return "ar";
  const frenchSignals =
    (text.match(/[éèêëàâùûôîïçœÉÈÊËÀÂÙÛÔÎÏÇŒ]/g) ?? []).length +
    (text.match(/\b(le|la|les|des|une|pour|avec|dans|est|sont|nous|vous|donc|faire|tâche|réunion|résumé)\b/gi) ?? []).length;
  return frenchSignals >= 2 ? "fr" : "en";
}

export function buildFallbackStructure(rawContent: string, languageHint?: AiLanguage): ValidatedAiResponse {
  const language = detectLanguage(rawContent, languageHint);
  // A heading line is never an item, also when there is text under it.
  const chunks = rawContent
    .split(/\r?\n/)
    .filter((line) => headingLabel(line) === null)
    .flatMap((line) => line.split(/(?<=[.!?؟؛])\s+/));

  const clauses: { text: string; explicitTask: boolean }[] = [];
  for (const chunk of chunks) {
    const trimmed = chunk.trim();
    if (!trimmed) continue;
    const hasCheckbox = /^\s*(?:[-*•]\s*)?\[\s*\]\s+/.test(trimmed);
    const noPrefix = trimmed.replace(PREFIX_RE, "").trim();
    const cleaned = noPrefix.replace(/\s+/g, " ").trim().replace(/[.;؛]+$/, "");
    if (!cleaned) continue;
    clauses.push({ text: cleaned, explicitTask: hasCheckbox || TASK_PREFIX_RE.test(noPrefix) });
  }

  const bullets = dedupeStrings(
    clauses.map((c) => c.text.slice(0, NOTE_ITEM_MAX)),
    MAX_BULLETS,
  );

  const scored = clauses.map((c, index) => {
    let score = 0;
    if (TAKEAWAY_CUE_RE.test(c.text)) score += 4;
    if (index === clauses.length - 1 && clauses.length > 1) score += 2;
    if (index === 0 && clauses.length > 2) score += 1;
    if (c.text.length >= 20 && c.text.length <= 220) score += 1;
    return { index, text: c.text.slice(0, NOTE_ITEM_MAX), score };
  });

  const maxTakeaways = clauses.length <= 2 ? Math.min(2, clauses.length) : Math.min(5, Math.max(1, Math.ceil(clauses.length / 2)));
  const chosen = [...scored]
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, maxTakeaways)
    .sort((a, b) => a.index - b.index)
    .map((entry) => entry.text);
  const takeaways = dedupeStrings(chosen, MAX_TAKEAWAYS);

  const rawTasks: AiSuggestedTask[] = [];
  for (const c of clauses) {
    const matchesAction =
      c.explicitTask ||
      TASK_PREFIX_RE.test(c.text) ||
      (language === "ar" ? AR_TASK_RE.test(c.text) : language === "fr" ? FR_TASK_RE.test(c.text) || EN_TASK_RE.test(c.text) : EN_TASK_RE.test(c.text));
    if (!matchesAction) continue;
    const title = c.text.replace(TASK_PREFIX_RE, "").replace(/\s+/g, " ").replace(/^[\s\-–—:.;؛]+|[\s\-–—:.;؛]+$/g, "").slice(0, TASK_TITLE_MAX);
    if (!title) continue;
    rawTasks.push({ title, description: null, dueDate: extractExplicitDate(c.text) });
  }
  const tasks = dedupeTasks(rawTasks, rawContent);

  return aiServiceResponseSchema.parse({
    bullets,
    takeaways,
    tasks,
    meta: { provider: "heuristic", model: null, fallbackUsed: true, language },
  });
}

// ---------------------------------------------------------------------------
// Flask HTTP client

export const NOTE_EMPTY_ERROR_CODE = "NOTE_EMPTY";
export const AI_REPLACE_CONFIRM =
  "Replacing these takeaways removes their links to tasks. Confirm to continue.";

type AiFetchResult = {
  payload: ValidatedAiResponse;
  source: AiSource;
  fallbackUsed: boolean;
  fallbackReason?: FallbackReason;
};

export function aiHeaders(): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  const { token } = envConfig.aiService;
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

// "host:port" of the AI service, for logs: never the path, the token or anything else.
export function aiServiceTarget(url = envConfig.aiService.url): string {
  try {
    const parsed = new URL(url);
    return `${parsed.hostname}:${parsed.port || (parsed.protocol === "https:" ? "443" : "80")}`;
  } catch {
    return "invalid-url";
  }
}

export type AiCallFailure = { reason: AiServiceFailure; status?: number; code?: string };

// A thrown fetch error as a category. Node's fetch wraps network errors as "fetch failed" with
// the system code in `cause` (or in `cause.errors` when several addresses were tried).
export function classifyFetchError(error: unknown): AiCallFailure {
  const err = error as { name?: string; code?: string; cause?: { code?: string; name?: string; errors?: { code?: string }[] } };
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return { reason: "timeout" };
  const code = err?.cause?.code ?? err?.cause?.errors?.find((e) => e?.code)?.code ?? err?.code;
  const safeCode = typeof code === "string" && /^[A-Z0-9_]{2,40}$/.test(code) ? code : undefined;
  return { reason: "unreachable", ...(safeCode ? { code: safeCode } : {}) };
}

// One structured line per failure: the category, the status or system code, and host:port.
// Never the token, the note, its title or anything about the user.
export function logAiServiceFailure(failure: AiCallFailure): void {
  console.warn(
    JSON.stringify({
      level: "warn",
      event: "ai_service_call_failed",
      reason: failure.reason,
      ...(failure.status ? { status: failure.status } : {}),
      ...(failure.code ? { code: failure.code } : {}),
      target: aiServiceTarget(),
    }),
  );
}

function backendFallback(rawContent: string, failure: AiCallFailure, language?: AiLanguage): AiFetchResult {
  logAiServiceFailure(failure);
  return { payload: buildFallbackStructure(rawContent, language), source: "backend-fallback", fallbackUsed: true, fallbackReason: failure.reason };
}

async function fetchStructuredFromFlask(
  rawContent: string,
  title: string,
  noteType: string,
  language: AiLanguage | undefined,
  allowExternal: boolean,
): Promise<AiFetchResult> {
  const { configured, url, timeoutMs } = envConfig.aiService;
  if (!configured) return backendFallback(rawContent, { reason: "not_configured" }, language);
  let response: Response;
  try {
    response = await fetch(`${url}/api/v1/notes/structure`, {
      method: "POST",
      headers: aiHeaders(),
      body: JSON.stringify({ rawContent, title, noteType, allowExternal, ...(language ? { language } : {}) }),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    return backendFallback(rawContent, classifyFetchError(error), language);
  }
  if (!response.ok) {
    const reason = response.status === 401 || response.status === 403 ? "unauthorized" : "bad_response";
    return backendFallback(rawContent, { reason, status: response.status }, language);
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // A body cut off by the timeout is a timeout, not an invalid answer.
    const failure = classifyFetchError(error);
    return backendFallback(rawContent, failure.reason === "timeout" ? failure : { reason: "invalid_payload" }, language);
  }
  const parsed = aiServiceResponseSchema.safeParse(body);
  if (!parsed.success) return backendFallback(rawContent, { reason: "invalid_payload" }, language);

  if (parsed.data.meta?.provider === "openai_compatible") return { payload: parsed.data, source: "llm", fallbackUsed: false };
  const llmFailed = Boolean(parsed.data.meta?.fallbackUsed);
  return {
    payload: parsed.data,
    source: "ai-service-heuristic",
    fallbackUsed: llmFailed,
    ...(llmFailed ? { fallbackReason: "llm_fallback" as const } : {}),
  };
}

// At most AI_CONTENT_LIMIT characters (code points, so no character is split) leave the backend.
export function capContent(rawContent: string): { text: string; truncated: boolean } {
  const chars = Array.from(rawContent);
  if (chars.length <= AI_CONTENT_LIMIT) return { text: rawContent, truncated: false };
  return { text: chars.slice(0, AI_CONTENT_LIMIT).join(""), truncated: true };
}

// ---------------------------------------------------------------------------
// Status: is an external model configured on the AI service? (cached briefly)

const STATUS_TTL_MS = 30_000;
let statusCache: { status: AiStatus; at: number } | null = null;

export function resetAiStatusCache() {
  statusCache = null;
}

// Only { mode } ever reaches the client: never the provider, model, URL or key. If the AI
// service can't be reached the mode is local (the backend's own rules run, nothing is sent).
export async function getAiStatus(): Promise<AiStatus> {
  if (statusCache && Date.now() - statusCache.at < STATUS_TTL_MS) return statusCache.status;
  let external = false;
  try {
    const response = await fetch(`${envConfig.aiService.url}/health`, { headers: aiHeaders(), signal: AbortSignal.timeout(2_000) });
    if (response.ok) {
      const body = (await response.json()) as { external?: unknown };
      external = body?.external === true;
    }
  } catch {
    external = false;
  }
  const status: AiStatus = { mode: external ? "external" : "local" };
  statusCache = { status, at: Date.now() };
  return status;
}

// ---------------------------------------------------------------------------
// Diagnosis (GET /api/health/ai and the startup line): configured? reachable? token accepted?
// which mode? Two cheap GETs with a short timeout, cached briefly so the route stays cheap.

const DIAGNOSIS_TIMEOUT_MS = 2_000;
const DIAGNOSIS_TTL_MS = 10_000;
let diagnosisCache: { result: AiServiceDiagnosis; at: number } | null = null;

export function resetAiDiagnosisCache() {
  diagnosisCache = null;
}

export async function diagnoseAiService(): Promise<AiServiceDiagnosis> {
  if (diagnosisCache && Date.now() - diagnosisCache.at < DIAGNOSIS_TTL_MS) return diagnosisCache.result;
  const { configured, url } = envConfig.aiService;
  let result: AiServiceDiagnosis = { configured, reachable: false, authOk: null, mode: null };
  if (configured) {
    const get = (path: string) => fetch(`${url}${path}`, { headers: aiHeaders(), signal: AbortSignal.timeout(DIAGNOSIS_TIMEOUT_MS) });
    const [health, auth] = await Promise.allSettled([get("/health"), get("/api/v1/auth-check")]);
    if (health.status === "fulfilled" && health.value.ok) {
      const body = (await health.value.json().catch(() => null)) as { provider?: unknown } | null;
      result = { ...result, reachable: true, mode: body?.provider === "openai_compatible" ? "llm" : "heuristic" };
    }
    if (auth.status === "fulfilled") {
      const status = auth.value.status;
      // 404: an AI service from before /api/v1/auth-check existed; the token cannot be checked.
      result = { ...result, reachable: true, authOk: status === 401 || status === 403 ? false : status === 404 ? null : auth.value.ok };
    }
  }
  diagnosisCache = { result, at: Date.now() };
  return result;
}

// ---------------------------------------------------------------------------
// Preview

async function existingTaskKeys(db: Pick<typeof prisma, "task">, workspaceId: number, noteId: number) {
  const tasks = await db.task.findMany({ where: { workspaceId, noteId }, select: { title: true } });
  return new Set(tasks.map((t) => normalizeKey(t.title)));
}

// Not readable: 404. Not editable: 403. Empty note: 400 NOTE_EMPTY. AI off: 403 AI_OFF. A level that
// can't be read: 503, nothing is sent. Saves nothing.
export async function previewStructure(access: WorkspaceAccess, noteId: number, input: StructureNoteInput): Promise<StructurePreview> {
  await assertCanEditNote(access, noteId);
  const note = await getNote(access, noteId);
  // Empty headings (a template not filled in yet) are left out of the copy that is analysed. With
  // nothing else in the note, nothing is sent.
  const written = withoutEmptyHeadings(note.rawContent);
  if (!written.trim()) throw new HttpError(400, NOTE_EMPTY_ERROR, NOTE_EMPTY_ERROR_CODE);

  const { text, truncated } = capContent(written);
  // Read right before sending, and enforced here whatever the browser asked for.
  const { level, limitedBy } = await effectiveAiLevel(access, noteId);
  if (level === "off") throw new HttpError(403, AI_OFF_MESSAGE, "AI_OFF", { limitedBy });
  const allowExternal = level === "external" && input.allowExternal === true;
  const ai = await fetchStructuredFromFlask(text, note.title, note.noteType, input.language, allowExternal);

  const keys = await existingTaskKeys(prisma, access.workspaceId, noteId);
  const found = withoutHeadingSuggestions(note.rawContent, ai.payload);
  const candidates = dedupeTasks(found.tasks, note.rawContent);
  const tasks = candidates.filter((task) => !keys.has(normalizeKey(task.title)));

  const takeawayIds = note.takeaways.map((t) => t.id);
  const linked = takeawayIds.length
    ? await prisma.task.groupBy({ by: ["takeawayId"], where: { takeawayId: { in: takeawayIds } }, _count: { _all: true } })
    : [];
  const linkedTasksByTakeaway: Record<string, number> = {};
  for (const row of linked) if (row.takeawayId) linkedTasksByTakeaway[String(row.takeawayId)] = row._count._all;

  return {
    suggestions: {
      bullets: dedupeStrings(found.bullets, MAX_BULLETS),
      takeaways: dedupeStrings(found.takeaways, MAX_TAKEAWAYS),
      tasks,
    },
    source: ai.source,
    fallbackUsed: ai.fallbackUsed,
    ...(ai.fallbackReason ? { fallbackReason: ai.fallbackReason } : {}),
    truncated,
    contentLimit: AI_CONTENT_LIMIT,
    noteUpdatedAt: note.updatedAt.toISOString(),
    skippedDuplicateTasks: candidates.length - tasks.length,
    linkedTasksByTakeaway,
  };
}

// ---------------------------------------------------------------------------
// Apply

// append: the current items stay (with their ids, so task links hold) and new ones that aren't
// already there are added. replace: the list becomes the new items; a new item with the same
// text as a current one keeps that one's id (and its task links). Over the limit: 400.
export function mergeItems(
  existing: { id: number; content: string }[],
  generated: string[],
  mode: "append" | "replace",
  max: number,
  tooMany: string,
): NoteItemInput[] {
  const fresh = dedupeStrings(generated, Number.MAX_SAFE_INTEGER);
  let out: NoteItemInput[];
  if (mode === "replace") {
    const byKey = new Map<string, number>();
    for (const item of existing) if (!byKey.has(normalizeKey(item.content))) byKey.set(normalizeKey(item.content), item.id);
    out = fresh.map((content) => {
      const id = byKey.get(normalizeKey(content));
      if (id === undefined) return { content };
      byKey.delete(normalizeKey(content));
      return { id, content };
    });
  } else {
    const seen = new Set(existing.map((item) => normalizeKey(item.content)));
    out = existing.map((item) => ({ id: item.id, content: item.content }));
    for (const content of fresh) {
      if (seen.has(normalizeKey(content))) continue;
      seen.add(normalizeKey(content));
      out.push({ content });
    }
  }
  if (out.length > max) throw new HttpError(400, tooMany, "AI_TOO_MANY_ITEMS");
  return out;
}

// One transaction: the note's bullets and takeaways and every accepted task, or nothing.
// Same access as editing the note (404 / 403 / 409 NOTE_CONFLICT). Tasks go through the task
// service's own rules (note access, assignee, open-task limit, audit); the first that fails
// stops everything, with failedTaskIndex (its position in the request) in the error.
export async function applyStructure(access: WorkspaceAccess, noteId: number, input: ApplyStructureInput): Promise<ApplyStructureResult> {
  const result = await prisma.$transaction(
    async (tx) => {
      const { fresh, note } = await lockEditableNote(tx, access, noteId, input.expectedUpdatedAt);
      const bullets = mergeItems(note.bullets, input.bullets, input.mode, MAX_BULLETS, BULLETS_ERROR);
      const takeaways = mergeItems(note.takeaways, input.takeaways, input.mode, MAX_TAKEAWAYS, TAKEAWAYS_ERROR);

      const kept = new Set(takeaways.flatMap((t) => (t.id ? [t.id] : [])));
      const removed = note.takeaways.filter((t) => !kept.has(t.id)).map((t) => t.id);
      const unlinkedTasks = removed.length ? await tx.task.count({ where: { takeawayId: { in: removed } } }) : 0;
      if (unlinkedTasks > 0 && !input.confirmReplace) {
        throw new HttpError(409, AI_REPLACE_CONFIRM, "AI_REPLACE_CONFIRMATION_REQUIRED", { linkedTasks: unlinkedTasks });
      }

      const updated = await writeNoteItems(tx, fresh, note.id, bullets, takeaways);

      const keys = await existingTaskKeys(tx, fresh.workspaceId, note.id);
      const created: Awaited<ReturnType<typeof createTaskIn>>[] = [];
      let skippedDuplicateTasks = 0;
      for (const [index, task] of input.tasks.entries()) {
        const key = normalizeKey(task.title);
        if (keys.has(key)) {
          skippedDuplicateTasks += 1;
          continue;
        }
        keys.add(key);
        try {
          created.push(await createTaskIn(tx, fresh, { ...task, noteId: note.id }));
        } catch (error) {
          if (error instanceof HttpError) {
            throw new HttpError(error.status, error.message, error.code, { ...error.details, failedTaskIndex: index });
          }
          throw error;
        }
      }
      return { note: updated, created, skippedDuplicateTasks, unlinkedTasks };
    },
    { timeout: 20_000 },
  );

  const createdTasks = [];
  for (const { fresh, row } of result.created) createdTasks.push(await finishCreatedTask(fresh, row));
  return { note: result.note, createdTasks, skippedDuplicateTasks: result.skippedDuplicateTasks, unlinkedTasks: result.unlinkedTasks };
}
