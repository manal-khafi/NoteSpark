// The text of a comment. It is stored with <@userId> for a mention; the person writing sees and
// edits "@Their Name". Pure functions, used by Comments.tsx and always shown as plain text.
export type CommentPerson = { id: number; name: string };
export type CommentPart = { text: string } | { mention: CommentPerson };

const MENTION = /<@([1-9]\d{0,9})>/g;
const WORD = /[\p{L}\p{N}_]/u;

// The parts to show, in order. An id without a name (never expected) is left as typed.
export function commentParts(body: string, people: CommentPerson[]): CommentPart[] {
  const parts: CommentPart[] = [];
  let from = 0;
  for (const match of body.matchAll(MENTION)) {
    const person = people.find((p) => p.id === Number(match[1]));
    if (!person) continue;
    if (match.index > from) parts.push({ text: body.slice(from, match.index) });
    parts.push({ mention: person });
    from = match.index + match[0].length;
  }
  if (from < body.length) parts.push({ text: body.slice(from) });
  return parts;
}

// What the person edits.
export const editableText = (body: string, people: CommentPerson[]): string =>
  commentParts(body, people)
    .map((part) => ("text" in part ? part.text : `@${part.mention.name}`))
    .join("");

// What is sent: each "@Name" of someone who was picked becomes their id. Longer names first, so
// "@Ana Maria" is never read as "@Ana"; two people with one name are taken in the order picked.
export function commentBody(text: string, picked: CommentPerson[]): string {
  const names = [...new Set(picked.map((p) => p.name))].filter(Boolean).sort((a, b) => b.length - a.length);
  const queues = new Map(names.map((name) => [name, [...new Set(picked.filter((p) => p.name === name).map((p) => p.id))]]));
  let body = "";
  for (let i = 0; i < text.length; ) {
    const name =
      text[i] === "@" && !(i > 0 && WORD.test(text[i - 1]))
        ? names.find((n) => text.startsWith(n, i + 1) && !WORD.test(text.charAt(i + 1 + n.length)))
        : undefined;
    if (name === undefined) {
      body += text[i];
      i += 1;
      continue;
    }
    const queue = queues.get(name)!;
    body += `<@${queue.length > 1 ? queue.shift() : queue[0]}>`;
    i += name.length + 1;
  }
  return body;
}

const fold = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// The "@…" being typed just before the caret, and who it can be; null when there is none.
export function mentionAt(text: string, caret: number, people: CommentPerson[]): { start: number; matches: CommentPerson[] } | null {
  const before = text.slice(0, caret);
  const start = before.lastIndexOf("@");
  if (start === -1 || (start > 0 && WORD.test(before[start - 1]))) return null;
  const typed = before.slice(start + 1);
  if (typed.length > 60 || /\n|^\s/.test(typed)) return null;
  const query = fold(typed);
  const matches = people.filter((p) => {
    const name = fold(p.name);
    return name.startsWith(query) || name.split(/\s+/).some((word) => word.startsWith(query));
  });
  return matches.length ? { start, matches } : null;
}
