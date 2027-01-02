import type { NoteType } from "../types/noteTypes";

// Built-in templates: headings that become ordinary note text. Each ends with a colon, so "Structure
// with AI" knows it is a heading (backend/src/utils/noteHeadings.ts); at most four words.
export const TEMPLATE_LANGUAGES = ["en", "fr", "ar"] as const;
export type TemplateLanguage = (typeof TEMPLATE_LANGUAGES)[number];
export const TEMPLATE_LANGUAGE_NAMES: Record<TemplateLanguage, string> = { en: "English", fr: "Français", ar: "العربية" };

export const TEMPLATES: Record<TemplateLanguage, Record<NoteType, string[]>> = {
  en: {
    lecture: ["Topic", "Key ideas", "Definitions", "Examples", "Questions", "Summary"],
    team_meeting: ["Attendees", "Agenda", "Discussion", "Decisions", "Action items"],
    study_session: ["Goal", "What I reviewed", "Difficult points", "Questions", "Next steps"],
    general: ["Context", "Notes", "Important points", "Next steps"],
  },
  fr: {
    lecture: ["Sujet", "Idées clés", "Définitions", "Exemples", "Questions", "Résumé"],
    team_meeting: ["Participants", "Ordre du jour", "Discussion", "Décisions", "Actions à faire"],
    study_session: ["Objectif", "Ce que j’ai révisé", "Points difficiles", "Questions", "Prochaines étapes"],
    general: ["Contexte", "Notes", "Points importants", "Prochaines étapes"],
  },
  ar: {
    lecture: ["الموضوع", "الأفكار الرئيسية", "التعريفات", "الأمثلة", "الأسئلة", "الخلاصة"],
    team_meeting: ["الحضور", "جدول الأعمال", "النقاش", "القرارات", "المهام"],
    study_session: ["الهدف", "ما راجعته", "النقاط الصعبة", "الأسئلة", "الخطوات التالية"],
    general: ["السياق", "ملاحظات", "النقاط المهمة", "الخطوات التالية"],
  },
};

const heading = (label: string, language: TemplateLanguage) => `${label}${language === "fr" ? " :" : ":"}`;
export const templateText = (type: NoteType, language: TemplateLanguage) =>
  TEMPLATES[language][type].map((label) => heading(label, language)).join("\n\n");

const same = (text: string) => text.replace(/\s+/g, " ").trim();
const UNTOUCHED = new Set(
  TEMPLATE_LANGUAGES.flatMap((language) => (Object.keys(TEMPLATES[language]) as NoteType[]).map((type) => same(templateText(type, language)))),
);

// What the last template did, for Undo and for choosing another one instead.
export type Applied = { before: { rawContent: string; noteType: NoteType }; after: { rawContent: string; noteType: NoteType } };
export type NoteText = { rawContent: string; noteType: NoteType };

// Nothing changed since the template was added.
export const canUndo = (applied: Applied | null, now: NoteText): applied is Applied =>
  applied !== null && applied.after.rawContent.trim() === now.rawContent.trim() && applied.after.noteType === now.noteType;

// The text a template is added to: what was there before a template nobody has typed in yet.
export function baseOf(applied: Applied | null, now: NoteText): NoteText {
  if (canUndo(applied, now)) return applied.before;
  return UNTOUCHED.has(same(now.rawContent)) ? { ...now, rawContent: "" } : now;
}

// In an empty note the template also sets the type. Otherwise it goes below the text, which stays
// exactly as it is. caret: the empty line under the first heading.
export function applyTemplate(base: NoteText, type: NoteType, language: TemplateLanguage): NoteText & { caret: number } {
  const text = templateText(type, language);
  const empty = !base.rawContent.trim();
  const start = empty ? "" : `${base.rawContent}${/\n\s*\n\s*$/.test(base.rawContent) ? "" : /\n[^\S\n]*$/.test(base.rawContent) ? "\n" : "\n\n"}`;
  return {
    rawContent: start + text,
    noteType: empty ? type : base.noteType,
    caret: start.length + text.indexOf("\n") + 1,
  };
}

// Only headings so far: nothing to structure yet. The server checks again, with the same rule.
export function onlyHeadings(text: string): boolean {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/[\u200E\u200F\u061C]/g, "").replace(/^\s*(?:[-*•–—]+|\d+[.)])?\s*(?:\[[ xX]?\])?\s*/, "").trim())
    .every((line) => !line || (/^[^:：\d/]{1,40}?\s*[:：]$/.test(line) && line.replace(/\s*[:：]$/, "").split(/\s+/).length <= 4));
}
