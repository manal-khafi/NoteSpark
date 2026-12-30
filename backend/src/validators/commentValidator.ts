import { z } from "zod";
import { COMMENT_MAX, COMMENT_MENTIONS_MAX } from "../types/commentTypes";

// Plain text, stored as text and shown as text. A mention is written <@userId>.
export const COMMENT_ERROR = `Write a comment between 1 and ${COMMENT_MAX.toLocaleString("en-US")} characters.`;
export const MENTIONS_ERROR = `You can mention up to ${COMMENT_MENTIONS_MAX} people in a comment.`;

const MENTION = /<@([1-9]\d{0,9})>/g;

// The people mentioned in a comment, each once.
export const mentionedIds = (body: string): number[] => [...new Set([...body.matchAll(MENTION)].map((m) => Number(m[1])))];

// The same text without anyone's id, for the data export.
export const withoutMentionIds = (body: string): string => body.replace(MENTION, "@member");

// Invisible control characters go (line breaks and tabs stay), and so do the two characters that
// force the direction of the text after them, which can make a text read as something else.
const clean = (value: string) =>
  value
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202d\u202e]/g, "")
    .trim();

export const commentSchema = z.strictObject(
  {
    body: z
      .string({ error: COMMENT_ERROR })
      .transform(clean)
      .refine((value) => value.length > 0 && Array.from(value).length <= COMMENT_MAX, COMMENT_ERROR)
      .refine((value) => mentionedIds(value).length <= COMMENT_MENTIONS_MAX, MENTIONS_ERROR),
  },
  { error: "Invalid request." },
);
