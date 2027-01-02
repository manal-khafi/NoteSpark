import { api } from "./api";
import { AI_LEVEL_UNREADABLE } from "../aiLevel";
import type { ApiError } from "./api";
import type { AttachTagResult, Tag, TagColor, TagLimits, TagRef, TagSuggestions } from "../types/tagTypes";
import { MAX_TAGS_PER_NOTE, MAX_TAGS_PER_WORKSPACE, TAG_NAME_MAX } from "../types/tagTypes";

// My personal tags in a workspace. The session cookie identifies me; only my own tags exist here.
const base = (workspaceId: number) => `/workspaces/${workspaceId}`;

export async function listTags(workspaceId: number): Promise<{ tags: Tag[]; limits: TagLimits }> {
  const { data } = await api.get<{ tags: Tag[]; limits: TagLimits }>(`${base(workspaceId)}/tags`);
  return data;
}

export async function createTag(workspaceId: number, name: string, color?: TagColor): Promise<Tag> {
  const { data } = await api.post<{ tag: Tag }>(`${base(workspaceId)}/tags`, color ? { name, color } : { name });
  return data.tag;
}

export async function updateTag(
  workspaceId: number,
  tagId: number,
  changes: { name?: string; color?: TagColor },
): Promise<Tag> {
  const { data } = await api.patch<{ tag: Tag }>(`${base(workspaceId)}/tags/${tagId}`, changes);
  return data.tag;
}

// Removes the tag from my notes; the notes are kept.
export async function deleteTag(workspaceId: number, tagId: number): Promise<void> {
  await api.delete(`${base(workspaceId)}/tags/${tagId}`);
}

// Replaces my tags on a note (at most 10). Other people's tags on it are not touched.
export async function setNoteTags(workspaceId: number, noteId: number, tagIds: number[]): Promise<TagRef[]> {
  const { data } = await api.put<{ tags: TagRef[] }>(`${base(workspaceId)}/notes/${noteId}/tags`, { tagIds });
  return data.tags;
}

// Attaches my tag with this name (any case) to a note, creating it if I have none.
export async function attachTagByName(
  workspaceId: number,
  noteId: number,
  name: string,
  color?: TagColor,
): Promise<AttachTagResult> {
  const { data } = await api.post<AttachTagResult>(
    `${base(workspaceId)}/notes/${noteId}/tags`,
    color ? { name, color } : { name },
  );
  return data;
}

// Ideas for my tags on a note. allowExternal: I accepted the external-provider notice.
export async function suggestTags(workspaceId: number, noteId: number, allowExternal: boolean): Promise<TagSuggestions> {
  const { data } = await api.post<TagSuggestions>(`${base(workspaceId)}/notes/${noteId}/tags/suggest`, { allowExternal }, { timeout: 20_000 });
  return data;
}

// The same clean-up as the server: spaces collapsed, trimmed, leading # dropped (people often
// type it out of habit; the server refuses it).
export function normalizeTagName(value: string): string {
  return value.replace(/\s+/g, " ").trim().replace(/^#+\s*/, "");
}

// A name the server would refuse, as a translation key, or "" when it is fine.
export function tagNameError(name: string): string {
  if (!name || Array.from(name).length > TAG_NAME_MAX) return `Use a tag name between 1 and ${TAG_NAME_MAX} characters.`;
  if (name.startsWith("#")) return "Start the tag name without #.";
  return "";
}

// Turns an API error into a translation key for the tag screens.
export function tagErrorMessage(error: unknown): string {
  const { status, message, code } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (code === "AI_LEVEL_UNAVAILABLE") return AI_LEVEL_UNREADABLE;
  if (code === "TAG_EXISTS") return "You already have a tag with this name.";
  if (code === "TAG_LIMIT_REACHED")
    return `You can have up to ${MAX_TAGS_PER_WORKSPACE} tags in a workspace. Delete one to add another.`;
  if (code === "NOTE_TAG_LIMIT_REACHED") return `A note can have up to ${MAX_TAGS_PER_NOTE} of your tags.`;
  if (status >= 500 || !message) return "Something went wrong. Please try again.";
  return message;
}
