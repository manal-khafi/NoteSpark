import { AlignmentType, Document, HeadingLevel, LevelFormat, Packer, Paragraph, TextRun } from "docx";
import { directionRuns, subtaskBox } from "./noteExport.ts";
import type { Direction, ExportLine, NoteExport } from "./noteExport.ts";

// The Word version of an exported note, made in the browser. Loaded only when someone chooses
// Word (ExportDialog.tsx), so the docx library is not part of the app's first download.
// Arabic needs both: `bidirectional` (the paragraph starts on the right) and `rightToLeft` on the
// Arabic parts (joined letters, punctuation on the correct side).

export const WORD_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// On Windows, macOS and phones, and it has Latin and Arabic letters.
const FONT = { ascii: "Arial", hAnsi: "Arial", cs: "Arial", eastAsia: "Arial" };
const LANGUAGES: Record<string, string> = { en: "en-US", fr: "fr-FR", ar: "en-US" };
// The boxes of a checklist, in a run of their own: Word looks for a font per run.
const SYMBOLS = "Segoe UI Symbol";
const MUTED = "526B7A";

type Look = { bold?: boolean; color?: string; size?: number };

// A line break inside an item stays one.
const runsOf = (text: string, direction: Direction, look: Look = {}) =>
  text.split("\n").flatMap((part, i) => {
    const runs = directionRuns(part, direction);
    if (i > 0 && !runs.length) runs.push({ text: "", direction });
    return runs.map((run, j) => new TextRun({ ...look, text: run.text, rightToLeft: run.direction === "rtl", ...(i > 0 && j === 0 ? { break: 1 } : {}) }));
  });

const paragraph = (line: ExportLine, options: Record<string, unknown> = {}, look: Look = {}) =>
  new Paragraph({ ...options, bidirectional: line.direction === "rtl", children: runsOf(line.text, line.direction, look) });

export function wordDocument(note: NoteExport): Document {
  const own = (text: string): ExportLine => ({ text, direction: note.direction });
  const muted = { color: MUTED, size: 19 };
  // On the title's side of the page. LEFT and RIGHT are the page's own sides here: the library
  // writes them the other way round for a right-to-left paragraph, as Word expects.
  const besideTitle = (title: Direction, own = note.direction, space = 360) =>
    title === own ? { indent: { start: space } } : { alignment: title === "rtl" ? AlignmentType.RIGHT : AlignmentType.LEFT, indent: { end: space } };
  const children = [
    paragraph(note.title, { heading: HeadingLevel.TITLE }),
    ...note.details.map((text) => paragraph(own(text), { spacing: { after: 20 } }, muted)),
  ];
  for (const section of note.sections) {
    children.push(paragraph(own(section.heading), { heading: HeadingLevel.HEADING_1, keepNext: true }));
    if (section.kind === "text") children.push(...section.lines.map((line) => paragraph(line, { spacing: { after: 60 } })));
    else if (section.kind === "list")
      children.push(...section.lines.map((line) => paragraph(line, { numbering: { reference: "bullets", level: 0 }, spacing: { after: 80 } })));
    else {
      for (const task of section.tasks) {
        children.push(
          paragraph({ text: task.title, direction: task.direction }, { numbering: { reference: "bullets", level: 0 }, keepNext: true, spacing: { after: 20 } }),
          paragraph(own(task.details.join(" · ")), { ...besideTitle(task.direction), spacing: { after: task.subtasks.length ? 40 : 120 } }, muted),
          ...task.subtasks.map(
            (subtask, i) =>
              new Paragraph({
                ...besideTitle(task.direction, subtask.direction, 600),
                spacing: { after: i === task.subtasks.length - 1 ? 120 : 20 },
                bidirectional: subtask.direction === "rtl",
                children: [
                  new TextRun({ text: `${subtaskBox(subtask.done)} `, font: SYMBOLS, size: 20, rightToLeft: subtask.direction === "rtl" }),
                  ...runsOf(subtask.text, subtask.direction, { size: 20 }),
                ],
              }),
          ),
        );
      }
      if (section.limit) children.push(paragraph(own(section.limit), {}, muted));
    }
  }
  return new Document({
    title: note.title.text,
    creator: "NoteSpark",
    lastModifiedBy: "NoteSpark",
    styles: {
      default: {
        document: {
          run: { font: FONT, size: 22, language: { value: LANGUAGES[note.language] ?? "en-US", bidirectional: "ar-SA" } },
          paragraph: { spacing: { line: 300 } },
        },
        title: { run: { font: FONT, size: 40, bold: true, color: "023047" }, paragraph: { spacing: { after: 160 } } },
        heading1: { run: { font: FONT, size: 27, bold: true, color: "023047" }, paragraph: { spacing: { before: 320, after: 120 } } },
      },
    },
    numbering: {
      config: [
        {
          reference: "bullets",
          levels: [{ level: 0, format: LevelFormat.BULLET, text: "•", style: { paragraph: { indent: { start: 360, hanging: 240 } }, run: { font: FONT } } }],
        },
      ],
    },
    sections: [{ children }],
  });
}

export const wordFile = (note: NoteExport): Promise<Blob> => Packer.toBlob(wordDocument(note));
