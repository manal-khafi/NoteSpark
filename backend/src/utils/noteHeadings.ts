// Headings in a note's text, such as "Decisions:", "Décisions :" or "القرارات:" (from a template or
// typed). Used before "Structure with AI": an empty heading must not become a bullet, a takeaway or a
// task. Only the copy that is analysed changes, never the note. See backend/AI.md (Headings).

// A list marker or an empty checkbox at the start of a line.
const MARKER = /^\s*(?:[-*•–—]+|\d+[.)])?\s*(?:\[[ xX]?\])?\s*/;
// Invisible direction marks, which keyboards and copied Arabic text can add.
const DIRECTION_MARKS = /[\u200E\u200F\u061C\u202A-\u202E\u2066-\u2069]/g;
// Up to four words, then a colon and NOTHING else: "Decisions: we launch Monday" is content. The same
// shape as in the AI service (heuristic_provider.py): no digit or "/", so "At 10:" is content too.
const HEADING = /^([^:：\d/]{1,40}?)\s*[:：]$/;

// The headings of the app's templates (frontend/src/notes/noteTemplates.ts). A line that starts with
// one ("Agenda: the launch") begins a new section, so the heading above it is empty. Any other label
// ("Sara: write the README") is content of the heading above.
export const TEMPLATE_HEADINGS = [
  "Topic", "Key ideas", "Definitions", "Examples", "Questions", "Summary", "Attendees", "Agenda", "Discussion", "Decisions",
  "Action items", "Goal", "What I reviewed", "Difficult points", "Next steps", "Context", "Notes", "Important points",
  "Sujet", "Idées clés", "Définitions", "Exemples", "Résumé", "Participants", "Ordre du jour", "Décisions", "Actions à faire",
  "Objectif", "Ce que j’ai révisé", "Points difficiles", "Prochaines étapes", "Contexte", "Points importants",
  "الموضوع", "الأفكار الرئيسية", "التعريفات", "الأمثلة", "الأسئلة", "الخلاصة", "الحضور", "جدول الأعمال", "النقاش", "القرارات",
  "المهام", "الهدف", "ما راجعته", "النقاط الصعبة", "الخطوات التالية", "السياق", "ملاحظات", "النقاط المهمة",
];

const QUESTION_LABELS = new Set(["questions", "question", "الأسئلة", "أسئلة", "سؤال"]);

const clean = (line: string) => line.replace(DIRECTION_MARKS, "").replace(MARKER, "").replace(/\s+/g, " ").trim();
const keyOf = (text: string) => clean(text).normalize("NFC").toLowerCase().replace(/[\s.;؛:：?؟!]+$/, "");

// The heading's label, or null when the line is anything else.
export function headingLabel(line: string): string | null {
  const label = HEADING.exec(clean(line))?.[1];
  return label && label.split(" ").length <= 4 ? label : null;
}

const KNOWN = new Set(TEMPLATE_HEADINGS.map(keyOf));
const startsSection = (line: string) =>
  headingLabel(line) !== null || KNOWN.has(keyOf(/^([^:：]{1,40}?)\s*[:：]/.exec(clean(line))?.[1] ?? ""));

// The text without the headings that have nothing under them (and without empty list markers).
// Every line with content is kept exactly as it is.
export function withoutEmptyHeadings(text: string): string {
  const lines = text.split(/\r?\n/).filter((line) => !line.trim() || clean(line));
  return lines
    .filter((line, i) => {
      if (headingLabel(line) === null) return true;
      const next = lines.slice(i + 1).find((l) => l.trim());
      return next !== undefined && !startsSection(next);
    })
    .join("\n");
}

// The text without the headings of the app's templates, also in "Decisions: we launch Monday". For tag
// suggestions: a heading the app wrote is not what the note is about.
export function withoutTemplateHeadings(text: string): string {
  return withoutEmptyHeadings(text)
    .split("\n")
    .map((line) => {
      const label = /^([^:：]{1,40}?)\s*[:：]/.exec(clean(line));
      return label && KNOWN.has(keyOf(label[1])) ? clean(line).slice(label[0].length) : line;
    })
    .join("\n");
}

type Suggestions<T> = { bullets: string[]; takeaways: string[]; tasks: T[] };

// Whatever answered (the external model, the AI service or the backend's own rules): drops
// suggestions that are only a heading of the note, and tasks made from a line under Questions. A
// heading's words that are also a line of content stay.
export function withoutHeadingSuggestions<T extends { title: string }>(text: string, found: Suggestions<T>): Suggestions<T> {
  const headings = new Set<string>();
  const content = new Set<string>();
  const questions = new Set<string>();
  let inQuestions = false;
  for (const line of text.split(/\r?\n/)) {
    if (!clean(line)) continue;
    const label = headingLabel(line);
    if (label !== null) {
      headings.add(keyOf(label));
      inQuestions = QUESTION_LABELS.has(keyOf(label));
      continue;
    }
    content.add(keyOf(line));
    const inline = /^([^:：]{1,40}?)\s*[:：]\s*(.+)$/.exec(clean(line));
    const asked = inline && QUESTION_LABELS.has(keyOf(inline[1])) ? inline[2] : inQuestions ? clean(line) : null;
    if (asked === null) continue;
    for (const part of [clean(line), asked, ...asked.split(/(?<=[.!?؟])\s+/)]) questions.add(keyOf(part));
  }
  const isHeading = (item: string) => headings.has(keyOf(item)) && !content.has(keyOf(item));
  return {
    bullets: found.bullets.filter((item) => !isHeading(item)),
    takeaways: found.takeaways.filter((item) => !isHeading(item)),
    tasks: found.tasks.filter((task) => !isHeading(task.title) && !questions.has(keyOf(task.title))),
  };
}
