import { api } from "./api";
import { AI_LEVEL_UNREADABLE, parseAiLevelInfo } from "../aiLevel";
import type { AiLevelInfo } from "../types/aiTypes";
import type { ApiError } from "./api";
import type {
  AiStatus,
  ApplyStructureInput,
  ApplyStructureResult,
  NoteChanges,
  NoteDetail,
  NoteFilters,
  NoteInput,
  NotePage,
  StructureNoteInput,
  StructurePreview,
} from "../types/noteTypes";
import { NOTE_PAGE_SIZE, searchText } from "../types/noteTypes";

// Notes of a workspace. The session cookie identifies the author; the server decides who can
// read, edit or share each note (backend/ACCESS_RULES.md, Notes).
const base = (workspaceId: number) => `/workspaces/${workspaceId}/notes`;

// A day (YYYY-MM-DD) as the first or last moment of that day in the user's time zone.
const dayBound = (day: string, end: boolean) => {
  const [y, m, d] = day.split("-").map(Number);
  return (end ? new Date(y, m - 1, d, 23, 59, 59, 999) : new Date(y, m - 1, d)).toISOString();
};

// Only the filters that are set are sent. Relevance needs a search; without one it is the
// default order (last updated).
export function filterParams(filters: NoteFilters, cursor: string | null = null, limit = NOTE_PAGE_SIZE) {
  const q = searchText(filters.q);
  return {
    limit,
    sort: filters.sort === "relevance" && !q ? "updatedAt" : filters.sort,
    archived: filters.archived,
    ...(q ? { q } : {}),
    ...(filters.pinned ? { pinned: filters.pinned } : {}),
    ...(filters.taskStatus ? { taskStatus: filters.taskStatus } : {}),
    ...(filters.createdFrom ? { createdFrom: dayBound(filters.createdFrom, false) } : {}),
    ...(filters.createdTo ? { createdTo: dayBound(filters.createdTo, true) } : {}),
    ...(filters.visibility ? { visibility: filters.visibility } : {}),
    ...(filters.teamId ? { teamId: filters.teamId } : {}),
    ...(filters.noteType ? { noteType: filters.noteType } : {}),
    ...(filters.authorId ? { authorId: filters.authorId } : {}),
    ...(filters.tagIds.length ? { tagIds: filters.tagIds.join(","), tagMatch: filters.tagMatch } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

// signal: cancels the request when a newer one starts (see isCancelled).
export async function listNotes(
  workspaceId: number,
  filters: NoteFilters,
  cursor: string | null = null,
  signal?: AbortSignal,
): Promise<NotePage> {
  const { data } = await api.get<NotePage>(base(workspaceId), { params: filterParams(filters, cursor), signal });
  return data;
}

export async function getNote(workspaceId: number, noteId: number): Promise<NoteDetail> {
  const { data } = await api.get<{ note: NoteDetail }>(`${base(workspaceId)}/${noteId}`);
  return data.note;
}

export async function createNote(workspaceId: number, input: NoteInput): Promise<NoteDetail> {
  const { data } = await api.post<{ note: NoteDetail }>(base(workspaceId), input);
  return data.note;
}

// Send expectedUpdatedAt: a 409 NOTE_CONFLICT means someone else saved in between.
export async function updateNote(workspaceId: number, noteId: number, changes: NoteChanges): Promise<NoteDetail> {
  const { data } = await api.patch<{ note: NoteDetail }>(`${base(workspaceId)}/${noteId}`, changes);
  return data.note;
}

export async function deleteNote(workspaceId: number, noteId: number): Promise<void> {
  await api.delete(`${base(workspaceId)}/${noteId}`);
}

// A private copy for me (without tags).
export async function duplicateNote(workspaceId: number, noteId: number): Promise<NoteDetail> {
  const { data } = await api.post<{ note: NoteDetail }>(`${base(workspaceId)}/${noteId}/duplicate`, {});
  return data.note;
}

// Structures rawContent into bullets, takeaways, and suggested tasks without overwriting rawContent.
// Suggestions for a note's bullets, takeaways and tasks. Changes nothing (backend/AI.md).
export async function structureNote(workspaceId: number, noteId: number, input: StructureNoteInput = {}): Promise<StructurePreview> {
  const { data } = await api.post<StructurePreview>(`${base(workspaceId)}/${noteId}/structure`, input, { timeout: 20_000 });
  return data;
}

// Writes the suggestions the person kept: everything or nothing.
export async function applyStructure(workspaceId: number, noteId: number, input: ApplyStructureInput): Promise<ApplyStructureResult> {
  const { data } = await api.post<ApplyStructureResult>(`${base(workspaceId)}/${noteId}/structure/apply`, input, { timeout: 20_000 });
  return data;
}

// The AI level in effect (noteId null: a note that isn't saved yet). An answer that can't be
// understood is an error: the caller must not go on as if external AI were allowed.
export async function getAiLevel(workspaceId: number, noteId: number | null): Promise<AiLevelInfo> {
  const path = noteId === null ? `/workspaces/${workspaceId}/ai-level` : `${base(workspaceId)}/${noteId}/ai-level`;
  const info = parseAiLevelInfo((await api.get<unknown>(path)).data);
  if (!info) throw { status: 503, message: AI_LEVEL_UNREADABLE, code: "AI_LEVEL_UNAVAILABLE" } satisfies ApiError;
  return info;
}

// Whether suggestions may come from an external provider (then the notice is shown first).
export async function getAiStatus(): Promise<AiStatus> {
  const { data } = await api.get<AiStatus>("/ai/status");
  return data;
}

export const isConflict = (error: unknown) => (error as Partial<ApiError> | null)?.code === "NOTE_CONFLICT";
// How many comments a team would also read (nothing was saved), or null for any other error.
export const commentsToShare = (error: unknown): number | null => {
  const { code, details } = (error ?? {}) as Partial<ApiError>;
  return code === "COMMENTS_WILL_BE_SHARED" ? Number(details?.comments) : null;
};
export const isNotFound = (error: unknown) => {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  return status === 404 && message === "Note not found.";
};

// Turns an API error into a translation key for the notes screens.
export function noteErrorMessage(error: unknown): string {
  const { status, message, code } = (error ?? {}) as Partial<ApiError>;
  if (code === "AI_LEVEL_UNAVAILABLE") return AI_LEVEL_UNREADABLE;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
