import { TEMPLATES } from "./noteTemplates.ts";

// The same rule as the server (backend/src/utils/tagSuggestions.ts), so a short note gets its answer
// at once, before any notice about an external provider. Template headings don't count.
export const MIN_WORDS_FOR_TAGS = 5;

const keyOf = (text: string) => text.normalize("NFC").toLowerCase().trim();
const HEADINGS = new Set(Object.values(TEMPLATES).flatMap((byType) => Object.values(byType).flat().map(keyOf)));

export function tooShortForTags(rawContent: string): boolean {
  const words = rawContent
    .replace(/[\u200E\u200F\u061C]/g, "")
    .split(/\r?\n/)
    .map((line) => {
      const text = line.replace(/^\s*(?:[-*•–—]+|\d+[.)])?\s*(?:\[[ xX]?\])?\s*/, "");
      const label = /^([^:：]{1,40}?)\s*[:：]/.exec(text);
      return label && HEADINGS.has(keyOf(label[1])) ? text.slice(label[0].length) : text;
    })
    .join("\n")
    .replace(/\b(?:https?:\/\/|www\.)\S+|\S+@\S+/giu, " ")
    .match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu);
  return (words ?? []).filter((word) => /\p{L}/u.test(word)).length < MIN_WORDS_FOR_TAGS;
}
