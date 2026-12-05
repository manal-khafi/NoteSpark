// Text folding for note search, the same in SQL and in JavaScript.
//
// Search compares lowercase, "folded" text: Latin accents are removed (é, è, ê → e; ç → c), and
// for Arabic the short vowels and other marks (tashkeel), the tatweel and the dagger alef are
// removed, the alef forms (أ إ آ ٱ) become ا, ى becomes ي and ة becomes ه. Combining accents
// (text typed as "e" + U+0301) are removed too. So "ecole" finds "École", and "احمد" finds
// "أَحْمَد". Ligatures that are two letters (œ, æ, ß) are kept as they are.
//
// In SQL this is translate(lower(text), FOLD_FROM, FOLD_TO): built into Postgres, no extension.
// translate() maps each character of FOLD_FROM to the character at the same place in FOLD_TO,
// and deletes the characters of FOLD_FROM that have no partner (the marks at the end).
// The JavaScript version keeps, for every folded character, its place in the original text, so
// a match in the folded text can be highlighted in the original one.

const PAIRS: [string, string][] = [
  ["àáâãäåāăą", "a"],
  ["çćĉċč", "c"],
  ["ďđ", "d"],
  ["èéêëēĕėęě", "e"],
  ["ĝğġģ", "g"],
  ["ĥħ", "h"],
  ["ìíîïĩīĭįı", "i"],
  ["ĵ", "j"],
  ["ķ", "k"],
  ["ĺļľŀł", "l"],
  ["ñńņňŉ", "n"],
  ["òóôõöøōŏő", "o"],
  ["ŕŗř", "r"],
  ["śŝşšș", "s"],
  ["ţťŧț", "t"],
  ["ùúûüũūŭůűų", "u"],
  ["ŵ", "w"],
  ["ýÿŷ", "y"],
  ["źżž", "z"],
  // Arabic letters with a usual spelling variant.
  ["أإآٱ", "ا"],
  ["ى", "ي"],
  ["ة", "ه"],
];

const codeRange = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i)).join("");

// Removed: Latin combining accents, Arabic tashkeel (U+064B–U+065F), the dagger alef (U+0670),
// the Quranic marks (U+06D6–U+06ED) and the tatweel (U+0640).
const REMOVED = codeRange(0x0300, 0x036f) + codeRange(0x064b, 0x065f) + "ٰ" + codeRange(0x06d6, 0x06ed) + "ـ";

export const FOLD_FROM = PAIRS.map(([from]) => from).join("") + REMOVED;
export const FOLD_TO = PAIRS.map(([from, to]) => to.repeat([...from].length)).join("");

const MAP = new Map<string, string>();
for (const [from, to] of PAIRS) for (const char of from) MAP.set(char, to);
for (const char of REMOVED) MAP.set(char, "");

// Folds one character (after lowercasing it, as SQL lower() does).
function foldChar(char: string): string {
  let out = "";
  for (const lower of char.toLowerCase()) out += MAP.get(lower) ?? lower;
  return out;
}

export function foldText(text: string): string {
  let out = "";
  for (const char of text) out += foldChar(char);
  return out;
}

export type TextRange = { start: number; length: number };

// The folded text, and for each of its UTF-16 units the range it comes from in the original.
function foldWithMap(text: string) {
  let folded = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const char of text) {
    const out = foldChar(char);
    for (let i = 0; i < out.length; i += 1) {
      starts.push(index);
      ends.push(index + char.length);
    }
    folded += out;
    index += char.length;
  }
  return { folded, starts, ends };
}

// Every place where one of the (already folded) words appears in the text, in the original
// text's positions, sorted and merged where they overlap.
export function findRanges(text: string, words: string[]): TextRange[] {
  if (!text || !words.length) return [];
  const { folded, starts, ends } = foldWithMap(text);
  const found: [number, number][] = [];
  for (const word of words) {
    if (!word) continue;
    let at = folded.indexOf(word);
    while (at !== -1) {
      found.push([starts[at], ends[at + word.length - 1]]);
      at = folded.indexOf(word, at + word.length);
    }
  }
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const merged: [number, number][] = [];
  for (const [start, end] of found) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged.map(([start, end]) => ({ start, length: end - start }));
}

// A LIKE pattern that matches the word anywhere: %, _ and \ in the word are plain text.
export function containsPattern(foldedWord: string): string {
  return `%${foldedWord.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

// About `length` characters of plain text around the first range, on word boundaries where
// possible, with "…" where it was cut. Line breaks become spaces (one for one, so positions
// stay right). The ranges are moved to the snippet's own positions.
export function makeSnippet(text: string, ranges: TextRange[], length: number) {
  const first = ranges[0];
  let start = Math.max(0, first.start - Math.floor((length - first.length) / 3));
  let end = Math.min(text.length, start + length);
  start = Math.max(0, Math.min(start, end - length));
  // Move to the nearest space so words aren't cut, without losing the match.
  if (start > 0) {
    const space = text.indexOf(" ", start);
    if (space !== -1 && space < first.start && space - start < 30) start = space + 1;
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end);
    if (space >= first.start + first.length && end - space < 30) end = space;
  }
  // Don't split a surrogate pair at either end.
  if (start > 0 && /[\uDC00-\uDFFF]/.test(text[start])) start -= 1;
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end += 1;
  const before = start > 0 ? "…" : "";
  const after = end < text.length ? "…" : "";
  const body = text.slice(start, end).replace(/[\r\n\t\f\v]/g, " ");
  const shift = before.length - start;
  const inside = ranges
    .filter((r) => r.start >= start && r.start + r.length <= end)
    .map((r) => ({ start: r.start + shift, length: r.length }));
  return { text: before + body + after, ranges: inside };
}
