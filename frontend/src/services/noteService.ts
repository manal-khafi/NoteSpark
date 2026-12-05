import { api } from "./api";
import type { ApiError } from "./api";
import type { NoteChanges, NoteDetail, NoteFilters, NoteInput, NotePage } from "../types/noteTypes";
import { NOTE_PAGE_SIZE } from "../types/noteTypes";

// Notes of a workspace. The session cookie identifies the author; the server decides who can
// read, edit or share each note (backend/ACCESS_RULES.md, Notes).
const base = (workspaceId: number) => `/workspaces/${workspaceId}/notes`;

// Only the filters that are set are sent.
export function filterParams(filters: NoteFilters, cursor: string | null = null, limit = NOTE_PAGE_SIZE) {
  return {
    limit,
    sort: filters.sort,
    archived: filters.archived,
    ...(filters.visibility ? { visibility: filters.visibility } : {}),
    ...(filters.teamId ? { teamId: filters.teamId } : {}),
    ...(filters.noteType ? { noteType: filters.noteType } : {}),
    ...(filters.authorId ? { authorId: filters.authorId } : {}),
    ...(filters.tagIds.length ? { tagIds: filters.tagIds.join(","), tagMatch: filters.tagMatch } : {}),
    ...(cursor ? { cursor } : {}),
  };
}

export async function listNotes(workspaceId: number, filters: NoteFilters, cursor: string | null = null): Promise<NotePage> {
  const { data } = await api.get<NotePage>(base(workspaceId), { params: filterParams(filters, cursor) });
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

export const isConflict = (error: unknown) => (error as Partial<ApiError> | null)?.code === "NOTE_CONFLICT";
export const isNotFound = (error: unknown) => {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  return status === 404 && message === "Note not found.";
};

// Turns an API error into a translation key for the notes screens.
export function noteErrorMessage(error: unknown): string {
  const { status, message } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
