import type { NoteResource, TaskResource } from "./accessTypes";

// Comments on a note or a task. See backend/COMMENTS.md.
export const COMMENT_MAX = 2000;
export const COMMENT_MENTIONS_MAX = 10;
export const COMMENTS_PER_ITEM = 500;
export const COMMENTS_PAGE = 50;

// Exactly one of the two (the database checks it too).
export type CommentTarget = { kind: "note"; id: number } | { kind: "task"; id: number };

// What a comment is on, with what the policies need. Reading it decides everything else.
export type CommentParent = { kind: "note"; note: NoteResource } | { kind: "task"; task: TaskResource };

export type CommentPerson = { id: number; name: string };

export type CommentItem = {
  id: number;
  author: CommentPerson;
  // Plain text; a mention is <@userId>, and its name is in mentions.
  body: string;
  mentions: CommentPerson[];
  createdAt: Date;
  editedAt: Date | null;
  permissions: { edit: boolean; delete: boolean };
};

// Oldest first. earlierCursor: pass it as `before` for the comments just before these.
export type CommentPage = { comments: CommentItem[]; total: number; earlierCursor: number | null };
