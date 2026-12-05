import { envConfig } from "../config/envConfig";
import { prisma } from "../lib/prismaClient";
import type { WorkspaceAccess } from "../types/accessTypes";
import {
  AI_MAX_TASKS,
  type AiLanguage,
  type AiProvider,
  type AiSource,
  type AiSuggestedTask,
  type FallbackReason,
  type StructureNoteResult,
} from "../types/aiTypes";
import { MAX_BULLETS, MAX_TAKEAWAYS, NOTE_ITEM_MAX } from "../types/noteTypes";
import { TASK_TITLE_MAX, type TaskDetail } from "../types/taskTypes";
import { HttpError } from "../utils/errorUtils";
import { aiServiceResponseSchema, type StructureNoteInput, type ValidatedAiResponse } from "../validators/aiValidator";
import { isCalendarDate } from "../validators/taskValidator";
import { assertCanEditNote } from "./accessService";
import { getNote, NOTE_CONFLICT, updateNote } from "./noteService";
import { createTask } from "./taskService";
import type { NoteItemInput } from "../validators/noteValidator";

// AI note structuring orchestration. Never logs note content, titles, bullets, takeaways,
// or task text, and never modifies rawContent (see backend/NOTES.md).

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
  const chunks = rawContent.split(/(?:\r?\n)+|(?<=[.!?؟؛])\s+/);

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

type AiFetchResult = {
  payload: ValidatedAiResponse;
  source: AiSource;
  provider: AiProvider;
  fallbackReason?: FallbackReason;
};

async function fetchStructuredFromFlask(
  rawContent: string,
  title: string,
  noteType: string,
  language?: AiLanguage,
): Promise<AiFetchResult> {
  const { url, timeoutMs, token } = envConfig.aiService;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    const response = await fetch(`${url}/api/v1/notes/structure`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        rawContent,
        title,
        noteType,
        ...(language ? { language } : {}),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!response.ok) {
      const reason: FallbackReason = response.status >= 400 && response.status < 500 ? "invalid_response" : "unavailable";
      console.warn(`AI service fallback (${reason}): HTTP ${response.status}`);
      return {
        payload: buildFallbackStructure(rawContent, language),
        source: "fallback",
        provider: "heuristic",
        fallbackReason: reason,
      };
    }

    const json: unknown = await response.json();
    const parsed = aiServiceResponseSchema.safeParse(json);
    if (!parsed.success) {
      console.warn("AI service fallback (invalid_response): schema validation failed");
      return {
        payload: buildFallbackStructure(rawContent, language),
        source: "fallback",
        provider: "heuristic",
        fallbackReason: "invalid_response",
      };
    }

    const provider: AiProvider = parsed.data.meta?.provider ?? "heuristic";
    const llmFallback = Boolean(parsed.data.meta?.fallbackUsed);
    return {
      payload: parsed.data,
      source: llmFallback ? "fallback" : "ai",
      provider,
      ...(llmFallback ? { fallbackReason: "llm_fallback" as const } : {}),
    };
  } catch (error) {
    const isTimeout = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
    const reason: FallbackReason = isTimeout ? "timeout" : "unavailable";
    console.warn(`AI service fallback (${reason}): ${error instanceof Error ? error.name : typeof error}`);
    return {
      payload: buildFallbackStructure(rawContent, language),
      source: "fallback",
      provider: "heuristic",
      fallbackReason: reason,
    };
  }
}

// ---------------------------------------------------------------------------
// Public service entry point

function mergeItems(
  existing: { id: number; content: string }[],
  generated: string[],
  mode: "append" | "replace",
  max: number,
): NoteItemInput[] {
  const dedupedNew = dedupeStrings(generated, max);
  if (mode === "replace") return dedupedNew.map((content) => ({ content }));

  // Append mode preserves existing items' ids (so Takeaway.id task links stay intact) and manual edits.
  const kept: NoteItemInput[] = existing.map((item) => ({ id: item.id, content: item.content }));
  const seen = new Set(existing.map((item) => normalizeKey(item.content)));
  const out: NoteItemInput[] = [...kept];
  for (const item of dedupedNew) {
    if (out.length >= max) break;
    const key = normalizeKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ content: item });
  }
  return out;
}

export async function structureNote(
  access: WorkspaceAccess,
  noteId: number,
  input: StructureNoteInput,
): Promise<StructureNoteResult> {
  await assertCanEditNote(access, noteId);
  const note = await getNote(access, noteId);

  if (input.expectedUpdatedAt && new Date(input.expectedUpdatedAt).getTime() !== note.updatedAt.getTime()) {
    throw new HttpError(409, NOTE_CONFLICT, "NOTE_CONFLICT", { updatedAt: note.updatedAt.toISOString() });
  }
  if (!note.rawContent.trim()) {
    throw new HttpError(400, NOTE_EMPTY_ERROR, "NOTE_EMPTY");
  }

  const aiResult = await fetchStructuredFromFlask(note.rawContent, note.title, note.noteType, input.language);

  const nextBullets = mergeItems(note.bullets, aiResult.payload.bullets, input.mode, MAX_BULLETS);
  const nextTakeaways = mergeItems(note.takeaways, aiResult.payload.takeaways, input.mode, MAX_TAKEAWAYS);

  // Never pass rawContent to updateNote so original notes are strictly preserved.
  const updatedNote = await updateNote(access, noteId, {
    bullets: nextBullets,
    takeaways: nextTakeaways,
    expectedUpdatedAt: input.expectedUpdatedAt ?? note.updatedAt.toISOString(),
  });

  // Deduplicate extracted tasks against existing tasks linked to this note.
  const dedupedTasks = dedupeTasks(aiResult.payload.tasks, note.rawContent);
  const existingTasks = await prisma.task.findMany({
    where: { workspaceId: access.workspaceId, noteId },
    select: { title: true },
  });
  const existingTaskKeys = new Set(existingTasks.map((t) => normalizeKey(t.title)));

  const nonDuplicateTasks: AiSuggestedTask[] = [];
  let skippedDuplicateTasks = 0;
  for (const task of dedupedTasks) {
    if (existingTaskKeys.has(normalizeKey(task.title))) {
      skippedDuplicateTasks += 1;
      continue;
    }
    nonDuplicateTasks.push(task);
  }

  const createdTasks: TaskDetail[] = [];
  let suggestedTasks: AiSuggestedTask[] = nonDuplicateTasks;
  if (input.saveTasks && nonDuplicateTasks.length > 0) {
    for (const task of nonDuplicateTasks) {
      const created = await createTask(access, {
        title: task.title,
        description: task.description,
        dueDate: task.dueDate,
        noteId,
      });
      createdTasks.push(created);
    }
    suggestedTasks = [];
  }

  return {
    note: updatedNote,
    suggestedTasks,
    createdTasks,
    skippedDuplicateTasks,
    source: aiResult.source,
    provider: aiResult.provider,
    ...(aiResult.fallbackReason ? { fallbackReason: aiResult.fallbackReason } : {}),
  };
}
