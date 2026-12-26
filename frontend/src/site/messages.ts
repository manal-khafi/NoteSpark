import type { Lang } from "./seo.ts";

// Text of the public landing pages (app/(site)/[lang]). Kept apart from src/locales, which the
// app loads in the browser. Describe only what NoteSpark does today: no testimonials, user
// numbers or prices. The hero repeats the login screen's tagline (same translations).

export type FeatureIcon = "note" | "spark" | "check" | "calendar" | "tag" | "users" | "globe";

export interface LandingMessages {
  title: string;
  description: string;
  skipToContent: string;
  nav: { label: string; login: string; signup: string; languages: string };
  hero: { eyebrow: string; titleLine1: string; titleLine2: string; lead: string; signup: string; login: string; flowLabel: string };
  features: { title: string; intro: string; items: { icon: FeatureIcon; title: string; text: string }[] };
  audience: { title: string; items: { title: string; text: string }[] };
  steps: { title: string; items: { title: string; text: string }[] };
  cta: { title: string; text: string; signup: string; login: string };
  footer: { tagline: string; bootcamp: string };
}

const en: LandingMessages = {
  title: "NoteSpark: notes that turn into next steps",
  description:
    "Capture lecture, study and meeting notes, structure them into bullets and key takeaways, and turn them into tasks with due dates. In English, French and Arabic.",
  skipToContent: "Skip to content",
  nav: { label: "Main", login: "Log in", signup: "Sign up", languages: "Language" },
  hero: {
    eyebrow: "Notes, takeaways and tasks in one place",
    titleLine1: "Big thoughts.",
    titleLine2: "Clear next steps.",
    lead: "NoteSpark keeps your lectures, study sessions and team meeting notes organized, pulls out the key takeaways and turns them into tasks you can actually finish.",
    signup: "Sign up",
    login: "Log in",
    flowLabel: "From a note, to structured ideas, to done",
  },
  features: {
    title: "What you can do with NoteSpark",
    intro: "Everything below is in the app today.",
    items: [
      {
        icon: "note",
        title: "Notes for every situation",
        text: "Write lecture, team meeting, study session or general notes. Keep the raw text, then add bullets and key takeaways. Keep a note private or share it with your team.",
      },
      {
        icon: "spark",
        title: "Structure with AI, on your terms",
        text: "Get suggested bullets, takeaways and tasks from your rough text. You see a preview, keep only what you want, and nothing is saved until you apply it.",
      },
      {
        icon: "check",
        title: "Tasks that come from your notes",
        text: "Create tasks from a note or a takeaway, with an assignee and a due date. Get notified when a task is assigned to you or due soon.",
      },
      {
        icon: "calendar",
        title: "Calendar and dashboard",
        text: "See note dates and task due dates on a calendar, and open a dashboard with your tasks, recent notes and charts for each workspace.",
      },
      {
        icon: "tag",
        title: "Tags and search",
        text: "Color-code notes with your own tags. Search titles, text, bullets, takeaways and tags, with or without accents, in Latin or Arabic script.",
      },
      {
        icon: "users",
        title: "Personal and team workspaces",
        text: "Start in your personal workspace, then create team workspaces, invite people by email, organize them into teams and follow changes in the activity log.",
      },
      {
        icon: "globe",
        title: "English, French and Arabic",
        text: "Use the whole app in English, French or Arabic, with a right-to-left layout and an on-screen Arabic keyboard.",
      },
    ],
  },
  audience: {
    title: "Who it's for",
    items: [
      { title: "Students", text: "Turn lectures and study sessions into clear takeaways and a list of what to review next." },
      { title: "Study groups and teams", text: "Share notes in a team workspace, assign the follow-up tasks and see what's due." },
      { title: "Anyone with a lot on their mind", text: "Get ideas out of your head and into notes, tags and tasks you can find again." },
    ],
  },
  steps: {
    title: "How it works",
    items: [
      { title: "Capture", text: "Write your notes as they come, during or after the lecture, session or meeting." },
      { title: "Structure", text: "Organize them into bullets and key takeaways yourself, or start from AI suggestions." },
      { title: "Act", text: "Turn takeaways into tasks with due dates and follow them on the calendar." },
    ],
  },
  cta: {
    title: "More clarity. Less mental clutter.",
    text: "Create your account and start with your personal workspace.",
    signup: "Sign up",
    login: "I already have an account",
  },
  footer: { tagline: "Your lectures, meetings, and lightbulb moments. All connected.", bootcamp: "A bootcamp project." },
};

const fr: LandingMessages = {
  title: "NoteSpark : des notes qui deviennent des actions",
  description:
    "Prenez vos notes de cours, de révision et de réunion, structurez-les en points clés et transformez-les en tâches avec échéance. En français, anglais et arabe.",
  skipToContent: "Aller au contenu",
  nav: { label: "Principale", login: "Se connecter", signup: "S’inscrire", languages: "Langue" },
  hero: {
    eyebrow: "Notes, points clés et tâches au même endroit",
    titleLine1: "De grandes idées.",
    titleLine2: "Des étapes claires.",
    lead: "NoteSpark organise vos notes de cours, de révision et de réunion d’équipe, en fait ressortir les points clés et les transforme en tâches que vous menez vraiment à bien.",
    signup: "S’inscrire",
    login: "Se connecter",
    flowLabel: "D’une note à des idées structurées, puis à une tâche terminée",
  },
  features: {
    title: "Ce que vous pouvez faire avec NoteSpark",
    intro: "Tout ce qui suit est déjà disponible dans l’application.",
    items: [
      {
        icon: "note",
        title: "Des notes pour chaque situation",
        text: "Rédigez des notes de cours, de réunion d’équipe, de révision ou générales. Gardez le texte brut, puis ajoutez des puces et des points clés. Gardez une note privée ou partagez-la avec votre équipe.",
      },
      {
        icon: "spark",
        title: "Structurer avec l’IA, à votre façon",
        text: "Obtenez des suggestions de puces, de points clés et de tâches à partir de votre texte brut. Vous voyez un aperçu, gardez ce que vous voulez, et rien n’est enregistré avant que vous ne l’appliquiez.",
      },
      {
        icon: "check",
        title: "Des tâches issues de vos notes",
        text: "Créez des tâches à partir d’une note ou d’un point clé, avec une personne assignée et une échéance. Soyez averti quand une tâche vous est assignée ou arrive à échéance.",
      },
      {
        icon: "calendar",
        title: "Calendrier et tableau de bord",
        text: "Retrouvez les dates des notes et les échéances des tâches dans un calendrier, et un tableau de bord avec vos tâches, vos notes récentes et des graphiques pour chaque espace.",
      },
      {
        icon: "tag",
        title: "Étiquettes et recherche",
        text: "Classez vos notes avec vos propres étiquettes de couleur. Recherchez dans les titres, le texte, les puces, les points clés et les étiquettes, avec ou sans accents, en alphabet latin ou arabe.",
      },
      {
        icon: "users",
        title: "Espaces personnels et d’équipe",
        text: "Commencez dans votre espace personnel, puis créez des espaces d’équipe, invitez des personnes par e-mail, organisez-les en équipes et suivez les changements dans le journal d’activité.",
      },
      {
        icon: "globe",
        title: "Français, anglais et arabe",
        text: "Utilisez toute l’application en français, en anglais ou en arabe, avec une mise en page de droite à gauche et un clavier arabe à l’écran.",
      },
    ],
  },
  audience: {
    title: "Pour qui ?",
    items: [
      { title: "Les étudiants", text: "Transformez vos cours et vos révisions en points clés clairs et en liste de choses à revoir." },
      { title: "Les groupes de travail et les équipes", text: "Partagez vos notes dans un espace d’équipe, assignez les tâches de suivi et voyez ce qui arrive à échéance." },
      { title: "Tous ceux qui ont beaucoup en tête", text: "Sortez vos idées de votre tête pour en faire des notes, des étiquettes et des tâches faciles à retrouver." },
    ],
  },
  steps: {
    title: "Comment ça marche",
    items: [
      { title: "Noter", text: "Écrivez vos notes au fil de l’eau, pendant ou après le cours, la révision ou la réunion." },
      { title: "Structurer", text: "Organisez-les vous-même en puces et en points clés, ou partez des suggestions de l’IA." },
      { title: "Agir", text: "Transformez les points clés en tâches avec échéance et suivez-les dans le calendrier." },
    ],
  },
  cta: {
    title: "Plus de clarté. Moins d’encombrement mental.",
    text: "Créez votre compte et commencez avec votre espace personnel.",
    signup: "S’inscrire",
    login: "J’ai déjà un compte",
  },
  footer: { tagline: "Vos cours, réunions et éclairs de génie. Tout est relié.", bootcamp: "Un projet de bootcamp." },
};

const ar: LandingMessages = {
  title: "NoteSpark: ملاحظات تتحوّل إلى خطوات عملية",
  description:
    "دوّن ملاحظات المحاضرات والمذاكرة والاجتماعات، ونظّمها في نقاط وأفكار رئيسية، وحوّلها إلى مهام بمواعيد استحقاق. بالعربية والفرنسية والإنجليزية.",
  skipToContent: "انتقل إلى المحتوى",
  nav: { label: "الرئيسية", login: "تسجيل الدخول", signup: "إنشاء حساب", languages: "اللغة" },
  hero: {
    eyebrow: "الملاحظات والأفكار الرئيسية والمهام في مكان واحد",
    titleLine1: "أفكار كبيرة.",
    titleLine2: "خطوات تالية واضحة.",
    lead: "يساعدك NoteSpark على تنظيم ملاحظات محاضراتك وجلسات مذاكرتك واجتماعات فريقك، واستخلاص الأفكار الرئيسية منها، وتحويلها إلى مهام تُنجزها فعلًا.",
    signup: "إنشاء حساب",
    login: "تسجيل الدخول",
    flowLabel: "من ملاحظة، إلى أفكار منظّمة، إلى مهمة منجزة",
  },
  features: {
    title: "ماذا يمكنك أن تفعل مع NoteSpark",
    intro: "كل ما يلي متوفر في التطبيق اليوم.",
    items: [
      {
        icon: "note",
        title: "ملاحظات لكل موقف",
        text: "اكتب ملاحظات المحاضرات أو اجتماعات الفريق أو جلسات المذاكرة أو ملاحظات عامة. احتفظ بالنص الأصلي، ثم أضف نقاطًا وأفكارًا رئيسية. اجعل الملاحظة خاصة أو شاركها مع فريقك.",
      },
      {
        icon: "spark",
        title: "التنظيم بالذكاء الاصطناعي، بشروطك",
        text: "احصل على اقتراحات لنقاط وأفكار رئيسية ومهام من نصك الأولي. ترى معاينة، وتحتفظ بما تريد فقط، ولا يُحفظ شيء حتى تطبّقه.",
      },
      {
        icon: "check",
        title: "مهام نابعة من ملاحظاتك",
        text: "أنشئ مهام من ملاحظة أو من فكرة رئيسية، مع شخص مسؤول وموعد استحقاق. وتلقَّ إشعارًا عندما تُسنَد إليك مهمة أو يقترب موعدها.",
      },
      {
        icon: "calendar",
        title: "التقويم ولوحة المعلومات",
        text: "اعرض تواريخ الملاحظات ومواعيد استحقاق المهام في تقويم، وافتح لوحة معلومات تعرض مهامك وأحدث ملاحظاتك ورسومًا بيانية لكل مساحة عمل.",
      },
      {
        icon: "tag",
        title: "الوسوم والبحث",
        text: "صنّف ملاحظاتك بوسوم ملوّنة خاصة بك. وابحث في العناوين والنص والنقاط والأفكار الرئيسية والوسوم، بالحروف العربية أو اللاتينية، مع التشكيل أو بدونه.",
      },
      {
        icon: "users",
        title: "مساحات عمل شخصية ومساحات للفرق",
        text: "ابدأ في مساحتك الشخصية، ثم أنشئ مساحات عمل للفرق، وادعُ الأشخاص عبر البريد الإلكتروني، ونظّمهم في فرق، وتابع التغييرات في سجل النشاط.",
      },
      {
        icon: "globe",
        title: "العربية والفرنسية والإنجليزية",
        text: "استخدم التطبيق كاملًا بالعربية أو الفرنسية أو الإنجليزية، مع واجهة من اليمين إلى اليسار ولوحة مفاتيح عربية على الشاشة.",
      },
    ],
  },
  audience: {
    title: "لمن هذا التطبيق؟",
    items: [
      { title: "الطلاب", text: "حوّل المحاضرات وجلسات المذاكرة إلى أفكار رئيسية واضحة وقائمة بما يجب مراجعته." },
      { title: "مجموعات المذاكرة والفرق", text: "شارك الملاحظات في مساحة عمل للفريق، وأسند مهام المتابعة، واعرف ما يقترب موعده." },
      { title: "كل من لديه الكثير في ذهنه", text: "أخرج أفكارك من رأسك إلى ملاحظات ووسوم ومهام يسهل العثور عليها لاحقًا." },
    ],
  },
  steps: {
    title: "كيف يعمل",
    items: [
      { title: "دوّن", text: "اكتب ملاحظاتك كما تأتيك، أثناء المحاضرة أو الجلسة أو الاجتماع أو بعدها." },
      { title: "نظّم", text: "رتّبها بنفسك في نقاط وأفكار رئيسية، أو ابدأ من اقتراحات الذكاء الاصطناعي." },
      { title: "أنجز", text: "حوّل الأفكار الرئيسية إلى مهام بمواعيد استحقاق وتابعها في التقويم." },
    ],
  },
  cta: {
    title: "وضوح أكثر. تشتّت أقل.",
    text: "أنشئ حسابك وابدأ بمساحتك الشخصية.",
    signup: "إنشاء حساب",
    login: "لديّ حساب بالفعل",
  },
  footer: { tagline: "محاضراتك واجتماعاتك ولحظات إلهامك. كل شيء مترابط.", bootcamp: "مشروع ضمن معسكر تدريبي (Bootcamp)." },
};

export const LANDING_MESSAGES: Record<Lang, LandingMessages> = { en, fr, ar };

// Names shown in the language switcher, each in its own language.
export const LANGUAGE_NAMES: Record<Lang, string> = { en: "English", fr: "Français", ar: "العربية" };
