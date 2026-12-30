import type { CommentPerson } from "../commentText";
import { api, type ApiError } from "./api";

// Comments on a note or a task (backend/COMMENTS.md).
export const COMMENT_MAX = 2000;

export type CommentTarget = { kind: "note" | "task"; id: number };
export type CommentItem = {
  id: number;
  author: CommentPerson;
  body: string;
  mentions: CommentPerson[];
  createdAt: string;
  editedAt: string | null;
  permissions: { edit: boolean; delete: boolean };
};
export type CommentPage = { comments: CommentItem[]; total: number; earlierCursor: number | null };

const base = (workspaceId: number, target: CommentTarget) => `/workspaces/${workspaceId}/${target.kind}s/${target.id}`;

export async function listComments(workspaceId: number, target: CommentTarget, before?: number): Promise<CommentPage> {
  const { data } = await api.get<CommentPage>(`${base(workspaceId, target)}/comments`, { params: before ? { before } : {} });
  return data;
}

export async function listMentionable(workspaceId: number, target: CommentTarget): Promise<CommentPerson[]> {
  const { data } = await api.get<{ people: CommentPerson[] }>(`${base(workspaceId, target)}/mentionable`);
  return data.people;
}

// Creates a comment, or changes one when its id is given.
export async function saveComment(workspaceId: number, target: CommentTarget, body: string, id?: number): Promise<CommentItem> {
  const path = `${base(workspaceId, target)}/comments`;
  const { data } = id
    ? await api.patch<{ comment: CommentItem }>(`${path}/${id}`, { body })
    : await api.post<{ comment: CommentItem }>(path, { body });
  return data.comment;
}

export async function deleteComment(workspaceId: number, target: CommentTarget, id: number): Promise<void> {
  await api.delete(`${base(workspaceId, target)}/comments/${id}`);
}

const CODE_MESSAGES: Record<string, string> = {
  MENTION_NOT_ALLOWED: "You can only mention people who can see this.",
  COMMENT_LIMIT_REACHED: "There can be up to 500 comments here. Delete some first.",
  COMMENT_EDIT_FORBIDDEN: "Only the comment’s author can edit it.",
  COMMENT_DELETE_FORBIDDEN: "You can’t delete this comment.",
};
const MENTIONS_LIMIT = "You can mention up to 10 people in a comment.";

// Turns an API error into a translation key.
export function commentErrorMessage(error: unknown): string {
  const { status, message, code } = (error ?? {}) as Partial<ApiError>;
  if (!status) return "We couldn’t reach the server. Check your connection and try again.";
  if (status === 429) return "Too many requests. Please wait a moment and try again.";
  if (code && CODE_MESSAGES[code]) return CODE_MESSAGES[code];
  if (status === 404) return "This was deleted, or you can’t see it anymore.";
  return message === MENTIONS_LIMIT ? MENTIONS_LIMIT : "Something went wrong. Please try again.";
}
