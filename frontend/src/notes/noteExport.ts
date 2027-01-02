import type { NoteDetail } from "../types/noteTypes";
import type { NoteTask, TaskColumn, TaskPriority, TaskRepeat } from "../types/taskTypes";

// What an exported note contains, the same for PDF (PrintNote.tsx) and Word (noteWord.ts). The
// note and its tasks come from the API, which applies the access rules: nothing is added here.
// Comments and task descriptions are left out. No React import, so `node --test` can load it.

export type Direction = "ltr" | "rtl";
export type ExportTask = { title: string; direction: Direction; details: string[]; subtasks: (ExportLine & { done: boolean })[] };
export type ExportSection =
  | { kind: "text"; heading: string; lines: ExportLine[] }
  | { kind: "list"; heading: string; lines: ExportLine[] }
  | { kind: "tasks"; heading: string; tasks: ExportTask[]; limit: string };
export type ExportLine = { text: string; direction: Direction };
export type NoteExport = {
  title: ExportLine;
  // The app's language: section headings and details.
  language: string;
  direction: Direction;
  details: string[];
  sections: ExportSection[];
  fileName: string;
};

// The most tasks the API returns for a note (NOTE_TASKS_MAX, backend/src/services/taskService.ts).
export const EXPORT_TASKS_MAX = 200;

// The box before a subtask, ticked or not.
export const subtaskBox = (done: boolean) => (done ? "☑" : "☐");

const RTL_LETTER = /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}]/u;

// The direction of the first letter, like dir="auto"; `otherwise` when there is no letter.
export function directionOf(text: string, otherwise: Direction): Direction {
  const letter = /\p{L}/u.exec(text)?.[0];
  if (!letter) return otherwise;
  return RTL_LETTER.test(letter) ? "rtl" : "ltr";
}

// Word needs to be told which parts of a paragraph run right to left. Digits follow the letters
// before them; spaces and punctuation between two directions follow the paragraph.
export function directionRuns(text: string, paragraph: Direction): ExportLine[] {
  const parts = text.match(/\p{L}[\p{L}\p{M}]*|\p{N}+|[^\p{L}\p{N}]+/gu) ?? [];
  let last = paragraph;
  const directions = parts.map((part): Direction | null => {
    if (/^\p{L}/u.test(part)) return (last = directionOf(part, paragraph));
    return /^\p{N}/u.test(part) ? last : null;
  });
  const runs: ExportLine[] = [];
  parts.forEach((text, i) => {
    const before = directions[i - 1] ?? paragraph;
    const after = directions[i + 1] ?? paragraph;
    const direction = directions[i] ?? (before === after ? before : paragraph);
    const run = runs.at(-1);
    if (run?.direction === direction) run.text += text;
    else runs.push({ text, direction });
  });
  return runs;
}

// Characters a Word file can't hold (the file would not open): control characters, half emojis.
export const printable = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|\p{Cs}/gu, "");

const FILE_NAME_MAX = 100;
const FILE_NAME_BYTES = 200;

// A file name for Windows, macOS, Linux and phones, without its extension. Letters of every
// language stay; what a system refuses, or what could disguise the name, goes.
export function safeFileName(title: string): string {
  const clean = title
    .normalize("NFC")
    .replace(/[\p{Cc}\p{Cs}\u061C\u200B\u200E\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/gu, " ")
    .replace(/[<>:"/\\|?*]/g, " ")
    .replace(/\s+/g, " ");
  const encoder = new TextEncoder();
  let name = "";
  let bytes = 0;
  for (const letter of [...clean.replace(/^[. ]+/, "")].slice(0, FILE_NAME_MAX)) {
    bytes += encoder.encode(letter).length;
    if (bytes > FILE_NAME_BYTES) break;
    name += letter;
  }
  name = name.replace(/[. \u200D]+$/, "");
  // Names Windows keeps for itself, also when something follows a dot ("con.notes").
  if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i.test(name)) name = `_${name}`;
  return name || "NoteSpark";
}

type Words = {
  language: string;
  t: (key: string, values?: Record<string, string | number>) => string;
  date: (value: string) => string;
  noteType: string;
  person: (name: string) => string;
  columns: Record<TaskColumn, string>;
  priorities: Record<TaskPriority, string>;
  repeats: Record<TaskRepeat, string>;
};

export function buildNoteExport(note: NoteDetail, tasks: NoteTask[], words: Words): NoteExport {
  const { t, date, person } = words;
  const direction: Direction = words.language === "ar" ? "rtl" : "ltr";
  const body = printable(note.rawContent);
  // A line without letters ("2026", "---") follows its own text, then the app's language.
  const bodyDirection = directionOf(body, direction);
  const line = (text: string, otherwise = direction): ExportLine => {
    const clean = printable(text);
    return { text: clean, direction: directionOf(clean, otherwise) };
  };
  const sections: ExportSection[] = [];
  if (body.trim()) sections.push({ kind: "text", heading: t("Notes"), lines: body.split("\n").map((text) => line(text, bodyDirection)) });
  if (note.bullets.length) sections.push({ kind: "list", heading: t("Bullet points"), lines: note.bullets.map((b) => line(b.content)) });
  if (note.takeaways.length) sections.push({ kind: "list", heading: t("Key takeaways"), lines: note.takeaways.map((k) => line(k.content)) });
  if (tasks.length)
    sections.push({
      kind: "tasks",
      heading: t("Tasks"),
      tasks: tasks.map((task) => {
        const title = line(task.title);
        return {
          title: title.text,
          direction: title.direction,
          subtasks: task.checklist.map((item) => ({ ...line(item.title), done: item.done })),
          details: [
            t(words.columns[task.column]),
            ...(task.priority ? [t(words.priorities[task.priority])] : []),
            ...(task.dueDate ? [t("Due date: {p0}", { p0: date(task.dueDate) })] : []),
            ...(task.repeat ? [t(words.repeats[task.repeat])] : []),
            task.assignee ? t("Assignee: {p0}", { p0: printable(person(task.assignee.name)) }) : t("Unassigned"),
          ],
        };
      }),
      limit: tasks.length >= EXPORT_TASKS_MAX ? t("This file includes at most {p0} tasks.", { p0: EXPORT_TASKS_MAX }) : "",
    });
  return {
    title: line(note.title),
    language: words.language,
    direction,
    details: [
      t("Type: {p0}", { p0: t(words.noteType) }),
      t("Note date: {p0}", { p0: date(note.noteDate) }),
      t("Author: {p0}", { p0: printable(person(note.author.name)) }),
      ...(note.tags.length ? [t("Tags: {p0}", { p0: note.tags.map((tag) => printable(tag.name)).join(direction === "rtl" ? "، " : ", ") })] : []),
    ],
    sections,
    fileName: safeFileName(note.title),
  };
}
