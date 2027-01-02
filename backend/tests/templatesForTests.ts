// The app's built-in templates (frontend/src/notes/noteTemplates.ts). The frontend's
// noteTemplates.test.ts fails when the two differ.
type Language = "en" | "fr" | "ar";
type Type = "lecture" | "team_meeting" | "study_session" | "general";
export const TEMPLATES = {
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

const heading = (label: string, language: Language) => `${label}${language === "fr" ? " :" : ":"}`;
export const templateText = (type: Type, language: Language) =>
  TEMPLATES[language][type].map((label) => heading(label, language)).join("\n\n");
