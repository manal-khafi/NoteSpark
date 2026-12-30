import type { Lang } from "./seo.ts";

// Text of the public landing pages (app/(site)/[lang]). Kept apart from src/locales, which the
// app loads in the browser. Every language has exactly the same structure (src/site/seo.test.ts).
//
// Honesty rules (checked against the code, keep them when editing):
// - Describe only what NoteSpark does today; "Coming next" items are marked as not available.
// - No testimonials, user numbers, ratings or prices. "Free": the code has no plans, billing or
//   payment step, so say exactly that ("no paid plan today"), never "free forever".
// - AI: the AI service uses its own rules unless an external provider is configured; then the
//   app asks first and sends only the note's title and text (backend/AI.md). Suggestions are a
//   preview; nothing is saved until Apply; the original text is never changed. Never claim that
//   notes "never leave the server".
// - The demo on the page uses prepared examples in the browser: no API or AI call.

export type FeatureIcon = "note" | "spark" | "check" | "calendar" | "tag" | "users" | "globe" | "chart";
export type TaskState = "overdue" | "today" | "later" | "done";

export interface DemoSample {
  id: "lecture" | "meeting" | "study";
  label: string;
  noteTitle: string;
  raw: string;
  bullets: string[];
  takeaways: string[];
  tasks: { title: string; due: string }[];
}

export interface LandingMessages {
  title: string;
  description: string;
  // The link preview image: its tagline and alt text. After a change, run scripts/share-images.mjs.
  share: { tagline: string; alt: string };
  skipToContent: string;
  nav: { label: string; demo: string; features: string; faq: string; login: string; tryFree: string; languages: string };
  hero: {
    eyebrow: string;
    titleLine1: string;
    titleLine2: string;
    lead: string;
    tryFree: string;
    login: string;
    reassurance: string;
    preview: {
      label: string;
      example: string;
      noteTitle: string;
      noteMeta: string;
      messy: string[];
      structuring: string;
      bulletsLabel: string;
      bullets: string[];
      takeawaysLabel: string;
      takeaways: string[];
      tasksLabel: string;
      tasks: string[];
      replay: string;
    };
  };
  demo: {
    eyebrow: string;
    title: string;
    intro: string;
    badge: string;
    pickLabel: string;
    rawLabel: string;
    structure: string;
    structuring: string;
    reset: string;
    bulletsLabel: string;
    takeawaysLabel: string;
    tasksLabel: string;
    progress: string;
    allDone: string;
    announce: string;
    inApp: string;
    samples: DemoSample[];
  };
  beforeAfter: {
    title: string;
    intro: string;
    beforeLabel: string;
    beforeStickies: string[];
    beforeTabs: string[];
    beforeCaption: string;
    afterLabel: string;
    afterNote: string;
    afterTakeaway: string;
    afterTasks: string[];
    afterCalendar: string;
    afterCaption: string;
  };
  features: {
    eyebrow: string;
    title: string;
    intro: string;
    tabsLabel: string;
    exampleData: string;
    tabs: { id: "notes" | "tasks" | "calendar" | "dashboard" | "team"; icon: FeatureIcon; label: string; title: string; points: string[] }[];
    notes: { type: string; visibility: string; title: string; date: string; bulletsLabel: string; bullets: string[]; takeawaysLabel: string; takeaways: string[]; tags: string[] };
    tasks: { heading: string; items: { title: string; due: string; state: TaskState }[]; states: Record<TaskState, string>; fromTakeaway: string };
    calendar: { month: string; views: string[]; weekdays: string[]; events: { day: number; label: string; kind: "note" | "task" }[] };
    dashboard: { stats: { label: string; value: string }[]; chartLabel: string; recentLabel: string; recent: string[] };
    team: {
      workspace: string;
      membersLabel: string;
      members: { name: string; role: string }[];
      teamsLabel: string;
      teams: { name: string; detail: string }[];
      invitationLabel: string;
      invitation: string;
      activityLabel: string;
      activity: string[];
    };
  };
  audience: {
    title: string;
    intro: string;
    tabsLabel: string;
    items: { id: "students" | "groups" | "teams"; label: string; scenarioTitle: string; scenario: string; points: string[] }[];
  };
  steps: { title: string; items: { title: string; text: string }[] };
  next: { title: string; intro: string; badge: string; items: { title: string; text: string }[] };
  faq: { title: string; items: { q: string; a: string }[] };
  cta: { title: string; text: string; tryFree: string; login: string; reassurance: string };
  footer: { tagline: string; bootcamp: string };
}

const en: LandingMessages = {
  title: "NoteSpark: notes that turn into next steps",
  description:
    "Capture lecture, study and meeting notes, structure them into bullets and key takeaways, and turn them into tasks with due dates. In English, French and Arabic.",
  share: { tagline: "Notes that turn into next steps", alt: "NoteSpark: notes that turn into next steps" },
  skipToContent: "Skip to content",
  nav: { label: "Main", demo: "Demo", features: "Features", faq: "FAQ", login: "Log in", tryFree: "Try it free", languages: "Language" },
  hero: {
    eyebrow: "Notes, takeaways and tasks in one place",
    titleLine1: "Big thoughts.",
    titleLine2: "Clear next steps.",
    lead: "Paste a messy lecture, study or meeting note. NoteSpark helps you turn it into clear bullets, key takeaways and tasks with due dates, so nothing you wrote down gets lost.",
    tryFree: "Try it free",
    login: "Log in",
    reassurance: "No paid plan today. Sign-up asks for no payment details.",
    preview: {
      label: "Animated example: a messy meeting note becomes bullets, a takeaway and two tasks",
      example: "Example",
      noteTitle: "Weekly sync",
      noteMeta: "Team meeting",
      messy: ["launch moved to 14th?? confirm w/ Sam", "mobile signup form broken, Lina on it", "screenshots for the announcement!!"],
      structuring: "Structuring…",
      bulletsLabel: "Bullets",
      bullets: ["The launch may move to the 14th.", "The mobile sign-up form has a bug."],
      takeawaysLabel: "Key takeaway",
      takeaways: ["Confirm the date before announcing it."],
      tasksLabel: "Tasks",
      tasks: ["Confirm the launch date with Sam", "Prepare the screenshots"],
      replay: "Replay animation",
    },
  },
  demo: {
    eyebrow: "Try it here",
    title: "See a messy note get organized",
    intro: "Pick a sample, structure it, then check off the tasks. No account needed.",
    badge: "Example: prepared text, no AI involved",
    pickLabel: "Choose a sample note",
    rawLabel: "Raw note",
    structure: "Structure it",
    structuring: "Structuring…",
    reset: "Start over",
    bulletsLabel: "Bullets",
    takeawaysLabel: "Key takeaways",
    tasksLabel: "Tasks",
    progress: "{done} of {total} tasks done",
    allDone: "All done. That's the idea.",
    announce: "Structured: {bullets} bullets, {takeaways} takeaways and {tasks} tasks.",
    inApp: "In the app, “Structure with AI” shows a preview like this: you keep only what you want, and nothing is saved until you apply it.",
    samples: [
      {
        id: "lecture",
        label: "Lecture",
        noteTitle: "Biology 101: cell membranes",
        raw: "cell membrane = phospholipid bilayer!!\nheads hydrophilic, tails hydrophobic\nproteins: channels + carriers (ask prof??)\nselective permeability, exam Q likely\nosmosis vs diffusion, review ch. 4\nlab report due thu",
        bullets: [
          "The cell membrane is a phospholipid bilayer.",
          "Hydrophilic heads face outward; hydrophobic tails face inward.",
          "Channel and carrier proteins move substances across it.",
        ],
        takeaways: ["Selective permeability will probably be on the exam.", "Know the difference between osmosis and diffusion."],
        tasks: [
          { title: "Review chapter 4: osmosis and diffusion", due: "Wed" },
          { title: "Ask the professor about carrier proteins", due: "Next class" },
          { title: "Submit the lab report", due: "Thu" },
        ],
      },
      {
        id: "meeting",
        label: "Team meeting",
        noteTitle: "Weekly sync: website launch",
        raw: "launch moved to the 14th?? (confirm w/ Sam)\nhomepage copy still not final\nbug: signup form on mobile, Lina looking\nneed screenshots for the announcement\nnext sync tue",
        bullets: ["The launch may move to the 14th.", "The homepage copy isn't final yet.", "The sign-up form has a bug on mobile."],
        takeaways: ["Confirm the launch date before announcing it.", "The mobile bug blocks the launch."],
        tasks: [
          { title: "Confirm the launch date with Sam", due: "Today" },
          { title: "Fix the sign-up form on mobile", due: "Fri" },
          { title: "Prepare screenshots for the announcement", due: "Mon" },
        ],
      },
      {
        id: "study",
        label: "Study session",
        noteTitle: "Study group: statistics exam",
        raw: "p-value = prob of result IF H0 true (NOT prob H0 is true!!)\nstill confused: type I vs type II\nKarim explained conf. intervals, finally get it\npractice exam 2, do q 5-9\nmeet again sat",
        bullets: [
          "A p-value is the probability of the result if H0 is true.",
          "It is not the probability that H0 is true.",
          "A confidence interval gives a range of plausible values.",
        ],
        takeaways: ["Type I and type II errors still need work.", "Practice exam 2, questions 5 to 9, is the best next step."],
        tasks: [
          { title: "Summarize type I and type II errors", due: "Fri" },
          { title: "Do practice exam 2, questions 5–9", due: "Sat" },
        ],
      },
    ],
  },
  beforeAfter: {
    title: "From scattered to sorted",
    intro: "Notes in one app, to-dos in another, deadlines in your head. NoteSpark keeps them together.",
    beforeLabel: "Before",
    beforeStickies: ["exam thu??", "ask Sam re: launch", "ch. 4!!!", "lab report"],
    beforeTabs: ["notes-final-v3", "to-do list", "group chat", "calendar", "lecture slides", "untitled"],
    beforeCaption: "Ideas on sticky notes, tasks in a chat, dates nowhere.",
    afterLabel: "After",
    afterNote: "Biology 101: cell membranes",
    afterTakeaway: "Selective permeability will probably be on the exam.",
    afterTasks: ["Review chapter 4", "Submit the lab report"],
    afterCalendar: "Thu · Lab report due",
    afterCaption: "One note, its takeaways, its tasks and their dates.",
  },
  features: {
    eyebrow: "Inside the app",
    title: "Everything a note needs to become done",
    intro: "Every tab shows something you can do in NoteSpark today.",
    tabsLabel: "Features",
    exampleData: "Example data",
    tabs: [
      {
        id: "notes",
        icon: "note",
        label: "Notes",
        title: "Notes that stay clear",
        points: [
          "Four note types: lecture, team meeting, study session and general.",
          "Raw text, bullets and key takeaways together in one note.",
          "Private by default; share a note with one of your teams when you want.",
          "Color tags, search that ignores accents, and a warning if someone else changed the note while you were editing.",
        ],
      },
      {
        id: "tasks",
        icon: "check",
        label: "Tasks",
        title: "Tasks that come from your notes",
        points: [
          "Create a task from a note or straight from a takeaway.",
          "Give it an assignee and a due date; see what's overdue or due today.",
          "Get notified when a task is assigned to you and when it's due today or tomorrow.",
        ],
      },
      {
        id: "calendar",
        icon: "calendar",
        label: "Calendar",
        title: "See your week at a glance",
        points: [
          "Note dates and task due dates together, by month, week or day.",
          "Drag a task to another day to move its due date.",
          "Click a day to create a note or a task on it.",
        ],
      },
      {
        id: "dashboard",
        icon: "chart",
        label: "Dashboard",
        title: "Know what's next",
        points: [
          "Your open, overdue and due-today tasks, and what's coming this week.",
          "Recent and pinned notes, your most used tags, and charts of your progress.",
          "Workspace admins also see members, pending invitations and recent activity.",
        ],
      },
      {
        id: "team",
        icon: "users",
        label: "Team workspaces",
        title: "Work together, keep control",
        points: [
          "A personal workspace for you, and team workspaces for your groups.",
          "Admins and members, plus teams with their own leads.",
          "Invitations by email, and an activity log of changes to shared notes and tasks.",
        ],
      },
    ],
    notes: {
      type: "Lecture",
      visibility: "Shared with: Biology group",
      title: "Cell membranes",
      date: "Mar 12",
      bulletsLabel: "Bullets",
      bullets: ["The membrane is a phospholipid bilayer.", "Proteins move substances across it."],
      takeawaysLabel: "Key takeaways",
      takeaways: ["Selective permeability is likely on the exam."],
      tags: ["biology", "exam"],
    },
    tasks: {
      heading: "My tasks",
      items: [
        { title: "Submit the lab report", due: "Yesterday", state: "overdue" },
        { title: "Confirm the launch date", due: "Today", state: "today" },
        { title: "Review chapter 4", due: "Thu", state: "later" },
        { title: "Share the meeting notes", due: "Mon", state: "done" },
      ],
      states: { overdue: "Overdue", today: "Due today", later: "Open", done: "Done" },
      fromTakeaway: "From a takeaway in “Cell membranes”",
    },
    calendar: {
      month: "March",
      views: ["Month", "Week", "Day"],
      weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
      events: [
        { day: 10, label: "Cell membranes", kind: "note" },
        { day: 12, label: "Lab report", kind: "task" },
        { day: 14, label: "Launch", kind: "task" },
        { day: 18, label: "Weekly sync", kind: "note" },
        { day: 22, label: "Practice exam", kind: "task" },
      ],
    },
    dashboard: {
      stats: [
        { label: "Open tasks", value: "7" },
        { label: "Due today", value: "2" },
        { label: "Done this week", value: "5" },
      ],
      chartLabel: "Tasks completed, last 14 days",
      recentLabel: "Recent notes",
      recent: ["Cell membranes", "Weekly sync", "Statistics exam"],
    },
    team: {
      workspace: "Product team",
      membersLabel: "Members",
      members: [
        { name: "Lina", role: "Admin" },
        { name: "Sam", role: "Member" },
        { name: "Karim", role: "Member" },
      ],
      teamsLabel: "Teams",
      teams: [
        { name: "Design", detail: "3 members · lead: Lina" },
        { name: "Web", detail: "4 members · lead: Sam" },
      ],
      invitationLabel: "Pending invitation",
      invitation: "new.member@example.com · Member",
      activityLabel: "Activity",
      activity: ["Lina shared “Weekly sync” with Web", "Sam completed “Fix the sign-up form”"],
    },
  },
  audience: {
    title: "Who is it for?",
    intro: "Pick the one that sounds like you.",
    tabsLabel: "Who is it for",
    items: [
      {
        id: "students",
        label: "Students",
        scenarioTitle: "After Monday's lecture",
        scenario:
          "Sara pastes her rough lecture notes, keeps three key takeaways and turns two of them into review tasks due Thursday. On Wednesday, the calendar and a reminder show her exactly what to revise.",
        points: ["Lecture and study session notes", "Takeaways you can revise from", "Reminders before the deadline"],
      },
      {
        id: "groups",
        label: "Study groups",
        scenarioTitle: "Before the statistics exam",
        scenario:
          "Karim creates a team workspace and invites his study group by email. Each session gets one shared note, and each person is assigned the practice questions they promised to do.",
        points: ["One shared workspace for the group", "Tasks assigned to each person", "Everyone sees what's due"],
      },
      {
        id: "teams",
        label: "Teams",
        scenarioTitle: "After the weekly sync",
        scenario:
          "Lina writes the meeting notes, shares them with the Web team and turns the decisions into tasks with owners and due dates. The dashboard shows what's overdue before the next sync.",
        points: ["Meeting notes shared with the right team", "Follow-ups with owners and dates", "An activity log of changes"],
      },
    ],
  },
  steps: {
    title: "How it works",
    items: [
      { title: "Capture", text: "Write or paste your notes as they come, during or after the lecture, session or meeting." },
      { title: "Structure", text: "Sort them into bullets and key takeaways yourself, or start from AI suggestions and keep what you like." },
      { title: "Act", text: "Turn takeaways into tasks with due dates, follow them on the calendar and check them off." },
    ],
  },
  next: {
    title: "Coming next",
    intro: "Ideas we want to build. They are not in NoteSpark today, and we can't promise dates.",
    badge: "Not available yet",
    items: [
      { title: "Meetings", text: "Plan a meeting and keep its agenda, notes and follow-ups in one place." },
      { title: "AI note-taker", text: "Help capture notes for you during a lecture or a meeting." },
      { title: "Chat", text: "Talk with your team right next to the notes and tasks you're discussing." },
    ],
  },
  faq: {
    title: "Questions",
    items: [
      { q: "Is NoteSpark free?", a: "There's no paid plan today, and signing up asks for no payment details." },
      {
        q: "Do I have to use AI?",
        a: "No. You can write bullets, takeaways and tasks yourself. “Structure with AI” is optional, and it only shows suggestions: nothing is saved until you choose what to keep and apply it. Your original text is never changed.",
      },
      {
        q: "What happens to my note when I use AI?",
        a: "By default, suggestions come from built-in rules on NoteSpark's server. If an external AI provider is turned on, the app tells you first and only sends the note's title and text after you continue. In Settings you can keep your notes on NoteSpark's own servers or turn AI off, and team admins can do the same for a workspace.",
      },
      {
        q: "Who can see my notes?",
        a: "New notes are private: only you can read them. If you share a note with a team, its members and the workspace admins can read it too. You can make it private again.",
      },
      { q: "Can I use it on my own?", a: "Yes. Every account starts with a personal workspace. Team workspaces are there when you want to work with others." },
      { q: "Which languages does it support?", a: "English, French and Arabic, with a right-to-left layout and an on-screen Arabic keyboard." },
      { q: "Is the demo on this page real AI?", a: "No. It uses prepared examples that run in your browser and sends nothing anywhere." },
      { q: "Who makes NoteSpark?", a: "NoteSpark is a bootcamp project. Everything on this page is in the app today, except the “Coming next” section." },
    ],
  },
  cta: {
    title: "More clarity. Less mental clutter.",
    text: "Create your account and turn your next note into clear next steps.",
    tryFree: "Try it free",
    login: "I already have an account",
    reassurance: "No paid plan today. No payment details.",
  },
  footer: { tagline: "Your lectures, meetings, and lightbulb moments. All connected.", bootcamp: "A bootcamp project." },
};

const fr: LandingMessages = {
  title: "NoteSpark : des notes qui deviennent des actions",
  description:
    "Prenez vos notes de cours, de révision et de réunion, structurez-les en points clés et transformez-les en tâches avec échéance. En français, anglais et arabe.",
  share: { tagline: "Des notes qui deviennent des actions", alt: "NoteSpark : des notes qui deviennent des actions" },
  skipToContent: "Aller au contenu",
  nav: { label: "Principale", demo: "Démo", features: "Fonctionnalités", faq: "FAQ", login: "Se connecter", tryFree: "Essayer gratuitement", languages: "Langue" },
  hero: {
    eyebrow: "Notes, points clés et tâches au même endroit",
    titleLine1: "De grandes idées.",
    titleLine2: "Des étapes claires.",
    lead: "Collez une note de cours, de révision ou de réunion en vrac. NoteSpark vous aide à en faire des puces claires, des points clés et des tâches avec échéance, pour que rien de ce que vous avez noté ne se perde.",
    tryFree: "Essayer gratuitement",
    login: "Se connecter",
    reassurance: "Aucune offre payante aujourd’hui. L’inscription ne demande aucun moyen de paiement.",
    preview: {
      label: "Exemple animé : une note de réunion en vrac devient des puces, un point clé et deux tâches",
      example: "Exemple",
      noteTitle: "Point hebdo",
      noteMeta: "Réunion d’équipe",
      messy: ["lancement décalé au 14 ?? confirmer avec Sam", "formulaire d’inscription mobile cassé, Lina regarde", "captures d’écran pour l’annonce !!"],
      structuring: "Structuration…",
      bulletsLabel: "Puces",
      bullets: ["Le lancement pourrait passer au 14.", "Le formulaire d’inscription a un bug sur mobile."],
      takeawaysLabel: "Point clé",
      takeaways: ["Confirmer la date avant de l’annoncer."],
      tasksLabel: "Tâches",
      tasks: ["Confirmer la date de lancement avec Sam", "Préparer les captures d’écran"],
      replay: "Rejouer l’animation",
    },
  },
  demo: {
    eyebrow: "Essayez ici",
    title: "Voyez une note en vrac s’organiser",
    intro: "Choisissez un exemple, structurez-le, puis cochez les tâches. Aucun compte nécessaire.",
    badge: "Exemple : texte préparé, sans IA",
    pickLabel: "Choisissez un exemple de note",
    rawLabel: "Note brute",
    structure: "Structurer",
    structuring: "Structuration…",
    reset: "Recommencer",
    bulletsLabel: "Puces",
    takeawaysLabel: "Points clés",
    tasksLabel: "Tâches",
    progress: "Tâches terminées : {done} sur {total}",
    allDone: "Tout est fait. C’est l’idée.",
    announce: "Structuré : {bullets} puces, {takeaways} points clés et {tasks} tâches.",
    inApp: "Dans l’application, « Structurer avec l’IA » affiche un aperçu comme celui-ci : vous gardez ce que vous voulez, et rien n’est enregistré avant que vous ne l’appliquiez.",
    samples: [
      {
        id: "lecture",
        label: "Cours",
        noteTitle: "Biologie 101 : la membrane cellulaire",
        raw: "membrane = bicouche de phospholipides !!\ntêtes hydrophiles, queues hydrophobes\nprotéines : canaux + transporteurs (demander au prof ??)\nperméabilité sélective, sûrement à l’examen\nosmose vs diffusion, revoir chap. 4\nrapport de TP pour jeudi",
        bullets: [
          "La membrane cellulaire est une bicouche de phospholipides.",
          "Les têtes hydrophiles sont à l’extérieur, les queues hydrophobes à l’intérieur.",
          "Les protéines canaux et transporteurs font passer les substances.",
        ],
        takeaways: ["La perméabilité sélective tombera probablement à l’examen.", "Bien distinguer l’osmose de la diffusion."],
        tasks: [
          { title: "Revoir le chapitre 4 : osmose et diffusion", due: "Mer." },
          { title: "Poser la question des transporteurs au prof", due: "Prochain cours" },
          { title: "Rendre le rapport de TP", due: "Jeu." },
        ],
      },
      {
        id: "meeting",
        label: "Réunion d’équipe",
        noteTitle: "Point hebdo : lancement du site",
        raw: "lancement décalé au 14 ?? (confirmer avec Sam)\ntextes de la page d’accueil pas finis\nbug : formulaire d’inscription sur mobile, Lina regarde\nil faut des captures pour l’annonce\nprochain point mardi",
        bullets: [
          "Le lancement pourrait passer au 14.",
          "Les textes de la page d’accueil ne sont pas finis.",
          "Le formulaire d’inscription a un bug sur mobile.",
        ],
        takeaways: ["Confirmer la date de lancement avant de l’annoncer.", "Le bug mobile bloque le lancement."],
        tasks: [
          { title: "Confirmer la date de lancement avec Sam", due: "Aujourd’hui" },
          { title: "Corriger le formulaire d’inscription sur mobile", due: "Ven." },
          { title: "Préparer les captures pour l’annonce", due: "Lun." },
        ],
      },
      {
        id: "study",
        label: "Révision",
        noteTitle: "Groupe de révision : examen de statistiques",
        raw: "p-valeur = proba du résultat SI H0 vraie (PAS proba que H0 soit vraie !!)\ntoujours flou : erreur de type I vs type II\nKarim a expliqué les intervalles de confiance, enfin compris\nexamen blanc 2, faire q. 5 à 9\non se revoit samedi",
        bullets: [
          "Une p-valeur est la probabilité du résultat si H0 est vraie.",
          "Ce n’est pas la probabilité que H0 soit vraie.",
          "Un intervalle de confiance donne une plage de valeurs plausibles.",
        ],
        takeaways: ["Les erreurs de type I et II demandent encore du travail.", "L’examen blanc 2, questions 5 à 9, est la priorité."],
        tasks: [
          { title: "Résumer les erreurs de type I et de type II", due: "Ven." },
          { title: "Faire l’examen blanc 2, questions 5 à 9", due: "Sam." },
        ],
      },
    ],
  },
  beforeAfter: {
    title: "Du désordre à l’essentiel",
    intro: "Des notes dans une appli, des tâches dans une autre, les échéances dans la tête. NoteSpark réunit tout.",
    beforeLabel: "Avant",
    beforeStickies: ["exam jeudi ??", "demander à Sam (lancement)", "chap. 4 !!!", "rapport de TP"],
    beforeTabs: ["notes-finales-v3", "liste de tâches", "discussion de groupe", "agenda", "diapos du cours", "sans titre"],
    beforeCaption: "Des idées sur des post-it, des tâches dans une discussion, des dates nulle part.",
    afterLabel: "Après",
    afterNote: "Biologie 101 : la membrane cellulaire",
    afterTakeaway: "La perméabilité sélective tombera probablement à l’examen.",
    afterTasks: ["Revoir le chapitre 4", "Rendre le rapport de TP"],
    afterCalendar: "Jeu. · Rapport de TP à rendre",
    afterCaption: "Une note, ses points clés, ses tâches et leurs dates.",
  },
  features: {
    eyebrow: "Dans l’application",
    title: "Tout ce qu’il faut pour qu’une note devienne une action",
    intro: "Chaque onglet montre ce que vous pouvez déjà faire dans NoteSpark.",
    tabsLabel: "Fonctionnalités",
    exampleData: "Données d’exemple",
    tabs: [
      {
        id: "notes",
        icon: "note",
        label: "Notes",
        title: "Des notes qui restent claires",
        points: [
          "Quatre types de notes : cours, réunion d’équipe, révision et générale.",
          "Le texte brut, les puces et les points clés réunis dans une seule note.",
          "Privées par défaut ; partagez une note avec l’une de vos équipes quand vous le souhaitez.",
          "Étiquettes de couleur, recherche insensible aux accents, et un avertissement si quelqu’un a modifié la note pendant que vous l’éditiez.",
        ],
      },
      {
        id: "tasks",
        icon: "check",
        label: "Tâches",
        title: "Des tâches issues de vos notes",
        points: [
          "Créez une tâche depuis une note ou directement depuis un point clé.",
          "Attribuez-la à quelqu’un avec une échéance ; voyez ce qui est en retard ou pour aujourd’hui.",
          "Soyez averti quand une tâche vous est attribuée et quand elle arrive à échéance aujourd’hui ou demain.",
        ],
      },
      {
        id: "calendar",
        icon: "calendar",
        label: "Calendrier",
        title: "Votre semaine d’un coup d’œil",
        points: [
          "Les dates des notes et les échéances des tâches ensemble, par mois, semaine ou jour.",
          "Faites glisser une tâche vers un autre jour pour changer son échéance.",
          "Cliquez sur un jour pour y créer une note ou une tâche.",
        ],
      },
      {
        id: "dashboard",
        icon: "chart",
        label: "Tableau de bord",
        title: "Savoir quoi faire ensuite",
        points: [
          "Vos tâches ouvertes, en retard et du jour, et ce qui arrive cette semaine.",
          "Vos notes récentes et épinglées, vos étiquettes favorites et des graphiques de progression.",
          "Les administrateurs voient aussi les membres, les invitations en attente et l’activité récente.",
        ],
      },
      {
        id: "team",
        icon: "users",
        label: "Espaces d’équipe",
        title: "Travailler ensemble, garder le contrôle",
        points: [
          "Un espace personnel pour vous, et des espaces d’équipe pour vos groupes.",
          "Des administrateurs et des membres, et des équipes avec leurs responsables.",
          "Des invitations par e-mail et un journal d’activité des modifications des notes et tâches partagées.",
        ],
      },
    ],
    notes: {
      type: "Cours",
      visibility: "Partagée avec : groupe de biologie",
      title: "La membrane cellulaire",
      date: "12 mars",
      bulletsLabel: "Puces",
      bullets: ["La membrane est une bicouche de phospholipides.", "Des protéines font passer les substances."],
      takeawaysLabel: "Points clés",
      takeaways: ["La perméabilité sélective tombera sûrement à l’examen."],
      tags: ["biologie", "examen"],
    },
    tasks: {
      heading: "Mes tâches",
      items: [
        { title: "Rendre le rapport de TP", due: "Hier", state: "overdue" },
        { title: "Confirmer la date de lancement", due: "Aujourd’hui", state: "today" },
        { title: "Revoir le chapitre 4", due: "Jeu.", state: "later" },
        { title: "Partager le compte rendu", due: "Lun.", state: "done" },
      ],
      states: { overdue: "En retard", today: "Pour aujourd’hui", later: "Ouverte", done: "Terminée" },
      fromTakeaway: "Depuis un point clé de « La membrane cellulaire »",
    },
    calendar: {
      month: "Mars",
      views: ["Mois", "Semaine", "Jour"],
      weekdays: ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"],
      events: [
        { day: 10, label: "Membrane cellulaire", kind: "note" },
        { day: 12, label: "Rapport de TP", kind: "task" },
        { day: 14, label: "Lancement", kind: "task" },
        { day: 18, label: "Point hebdo", kind: "note" },
        { day: 22, label: "Examen blanc", kind: "task" },
      ],
    },
    dashboard: {
      stats: [
        { label: "Tâches ouvertes", value: "7" },
        { label: "Pour aujourd’hui", value: "2" },
        { label: "Faites cette semaine", value: "5" },
      ],
      chartLabel: "Tâches terminées, 14 derniers jours",
      recentLabel: "Notes récentes",
      recent: ["La membrane cellulaire", "Point hebdo", "Examen de statistiques"],
    },
    team: {
      workspace: "Équipe produit",
      membersLabel: "Membres",
      members: [
        { name: "Lina", role: "Admin" },
        { name: "Sam", role: "Membre" },
        { name: "Karim", role: "Membre" },
      ],
      teamsLabel: "Équipes",
      teams: [
        { name: "Design", detail: "3 membres · responsable : Lina" },
        { name: "Web", detail: "4 membres · responsable : Sam" },
      ],
      invitationLabel: "Invitation en attente",
      invitation: "new.member@example.com · Membre",
      activityLabel: "Activité",
      activity: ["Lina a partagé « Point hebdo » avec Web", "Sam a terminé « Corriger le formulaire »"],
    },
  },
  audience: {
    title: "Pour qui ?",
    intro: "Choisissez le profil qui vous ressemble.",
    tabsLabel: "Pour qui",
    items: [
      {
        id: "students",
        label: "Étudiants",
        scenarioTitle: "Après le cours du lundi",
        scenario:
          "Sara colle ses notes de cours en vrac, garde trois points clés et en transforme deux en tâches de révision pour jeudi. Mercredi, le calendrier et un rappel lui montrent exactement quoi revoir.",
        points: ["Notes de cours et de révision", "Des points clés pour réviser", "Des rappels avant l’échéance"],
      },
      {
        id: "groups",
        label: "Groupes de révision",
        scenarioTitle: "Avant l’examen de statistiques",
        scenario:
          "Karim crée un espace d’équipe et invite son groupe par e-mail. Chaque séance a sa note partagée, et chacun se voit attribuer les exercices qu’il a promis de faire.",
        points: ["Un espace partagé pour le groupe", "Des tâches attribuées à chacun", "Tout le monde voit les échéances"],
      },
      {
        id: "teams",
        label: "Équipes",
        scenarioTitle: "Après le point hebdo",
        scenario:
          "Lina rédige le compte rendu, le partage avec l’équipe Web et transforme les décisions en tâches avec responsables et échéances. Le tableau de bord montre ce qui est en retard avant le prochain point.",
        points: ["Comptes rendus partagés avec la bonne équipe", "Des suivis avec responsables et dates", "Un journal d’activité des modifications"],
      },
    ],
  },
  steps: {
    title: "Comment ça marche",
    items: [
      { title: "Noter", text: "Écrivez ou collez vos notes au fil de l’eau, pendant ou après le cours, la révision ou la réunion." },
      { title: "Structurer", text: "Organisez-les vous-même en puces et en points clés, ou partez des suggestions de l’IA et gardez ce qui vous plaît." },
      { title: "Agir", text: "Transformez les points clés en tâches avec échéance, suivez-les dans le calendrier et cochez-les." },
    ],
  },
  next: {
    title: "Bientôt",
    intro: "Des idées que nous voulons construire. Elles ne sont pas dans NoteSpark aujourd’hui, et nous ne pouvons pas promettre de date.",
    badge: "Pas encore disponible",
    items: [
      { title: "Réunions", text: "Planifier une réunion et garder son ordre du jour, ses notes et ses suivis au même endroit." },
      { title: "Prise de notes par IA", text: "Vous aider à prendre des notes pendant un cours ou une réunion." },
      { title: "Discussion", text: "Échanger avec votre équipe juste à côté des notes et des tâches dont vous parlez." },
    ],
  },
  faq: {
    title: "Questions",
    items: [
      { q: "NoteSpark est-il gratuit ?", a: "Il n’y a aucune offre payante aujourd’hui, et l’inscription ne demande aucun moyen de paiement." },
      {
        q: "Dois-je utiliser l’IA ?",
        a: "Non. Vous pouvez écrire vous-même vos puces, points clés et tâches. « Structurer avec l’IA » est facultatif et ne fait que proposer : rien n’est enregistré avant que vous choisissiez quoi garder et l’appliquiez. Votre texte d’origine n’est jamais modifié.",
      },
      {
        q: "Que devient ma note quand j’utilise l’IA ?",
        a: "Par défaut, les suggestions viennent de règles intégrées sur le serveur de NoteSpark. Si un fournisseur d’IA externe est activé, l’application vous prévient d’abord et n’envoie le titre et le texte de la note qu’une fois que vous continuez. Dans les paramètres, vous pouvez limiter le traitement aux serveurs de NoteSpark ou désactiver l’IA, et les administrateurs peuvent faire de même pour un espace d’équipe.",
      },
      {
        q: "Qui peut voir mes notes ?",
        a: "Les nouvelles notes sont privées : vous seul pouvez les lire. Si vous partagez une note avec une équipe, ses membres et les administrateurs de l’espace peuvent aussi la lire. Vous pouvez la rendre privée à nouveau.",
      },
      { q: "Puis-je l’utiliser seul ?", a: "Oui. Chaque compte commence avec un espace personnel. Les espaces d’équipe sont là quand vous voulez travailler avec d’autres." },
      { q: "Quelles langues sont disponibles ?", a: "Le français, l’anglais et l’arabe, avec une mise en page de droite à gauche et un clavier arabe à l’écran." },
      { q: "La démo de cette page utilise-t-elle une vraie IA ?", a: "Non. Elle utilise des exemples préparés qui s’exécutent dans votre navigateur et n’envoie rien nulle part." },
      { q: "Qui fait NoteSpark ?", a: "NoteSpark est un projet de bootcamp. Tout ce qui figure sur cette page existe déjà dans l’application, sauf la section « Bientôt »." },
    ],
  },
  cta: {
    title: "Plus de clarté. Moins d’encombrement mental.",
    text: "Créez votre compte et faites de votre prochaine note des étapes claires.",
    tryFree: "Essayer gratuitement",
    login: "J’ai déjà un compte",
    reassurance: "Aucune offre payante aujourd’hui. Aucun moyen de paiement.",
  },
  footer: { tagline: "Vos cours, réunions et éclairs de génie. Tout est relié.", bootcamp: "Un projet de bootcamp." },
};

const ar: LandingMessages = {
  title: "NoteSpark: ملاحظات تتحوّل إلى خطوات عملية",
  description:
    "دوّن ملاحظات المحاضرات والمذاكرة والاجتماعات، ونظّمها في نقاط وأفكار رئيسية، وحوّلها إلى مهام بمواعيد استحقاق. بالعربية والفرنسية والإنجليزية.",
  share: { tagline: "ملاحظات تتحوّل إلى خطوات عملية", alt: "NoteSpark: ملاحظات تتحوّل إلى خطوات عملية" },
  skipToContent: "انتقل إلى المحتوى",
  nav: { label: "الرئيسية", demo: "تجربة", features: "المزايا", faq: "الأسئلة", login: "تسجيل الدخول", tryFree: "جرّبه مجانًا", languages: "اللغة" },
  hero: {
    eyebrow: "الملاحظات والأفكار الرئيسية والمهام في مكان واحد",
    titleLine1: "أفكار كبيرة.",
    titleLine2: "خطوات تالية واضحة.",
    lead: "الصق ملاحظة غير مرتّبة من محاضرة أو جلسة مذاكرة أو اجتماع. يساعدك NoteSpark على تحويلها إلى نقاط واضحة وأفكار رئيسية ومهام بمواعيد استحقاق، حتى لا يضيع شيء مما كتبته.",
    tryFree: "جرّبه مجانًا",
    login: "تسجيل الدخول",
    reassurance: "لا توجد خطة مدفوعة حاليًا، ولا يطلب التسجيل أي بيانات دفع.",
    preview: {
      label: "مثال متحرك: ملاحظة اجتماع غير مرتّبة تتحوّل إلى نقاط وفكرة رئيسية ومهمتين",
      example: "مثال",
      noteTitle: "الاجتماع الأسبوعي",
      noteMeta: "اجتماع فريق",
      messy: ["الإطلاق تأجّل إلى ١٤؟؟ التأكد مع سام", "نموذج التسجيل على الجوال معطّل، لينا تتابع", "لقطات شاشة للإعلان!!"],
      structuring: "جارٍ التنظيم…",
      bulletsLabel: "النقاط",
      bullets: ["قد يتأجّل الإطلاق إلى يوم ١٤.", "نموذج التسجيل فيه خلل على الجوال."],
      takeawaysLabel: "فكرة رئيسية",
      takeaways: ["التأكد من الموعد قبل الإعلان عنه."],
      tasksLabel: "المهام",
      tasks: ["التأكد من موعد الإطلاق مع سام", "تجهيز لقطات الشاشة"],
      replay: "إعادة تشغيل الحركة",
    },
  },
  demo: {
    eyebrow: "جرّبه هنا",
    title: "شاهد ملاحظة غير مرتّبة وهي تنتظم",
    intro: "اختر مثالًا، ونظّمه، ثم أنجز المهام. لا حاجة إلى حساب.",
    badge: "مثال: نص مُعدّ مسبقًا، دون ذكاء اصطناعي",
    pickLabel: "اختر ملاحظة كمثال",
    rawLabel: "الملاحظة الأصلية",
    structure: "نظّمها",
    structuring: "جارٍ التنظيم…",
    reset: "ابدأ من جديد",
    bulletsLabel: "النقاط",
    takeawaysLabel: "الأفكار الرئيسية",
    tasksLabel: "المهام",
    progress: "المهام المنجزة: {done} من {total}",
    allDone: "أُنجز كل شيء. هذه هي الفكرة.",
    announce: "تم التنظيم: النقاط {bullets}، الأفكار الرئيسية {takeaways}، المهام {tasks}.",
    inApp: "في التطبيق، تعرض ميزة «التنظيم بالذكاء الاصطناعي» معاينة كهذه: تحتفظ بما تريد فقط، ولا يُحفظ شيء حتى تطبّقه.",
    samples: [
      {
        id: "lecture",
        label: "محاضرة",
        noteTitle: "أحياء ١٠١: غشاء الخلية",
        raw: "غشاء الخلية = طبقة مزدوجة من الدهون الفوسفاتية!!\nالرؤوس محبة للماء، الذيول كارهة للماء\nبروتينات: قنوات + نواقل (أسأل الأستاذ؟؟)\nالنفاذية الانتقائية، غالبًا سؤال امتحان\nالتناضح مقابل الانتشار، مراجعة الفصل ٤\nتقرير المختبر يوم الخميس",
        bullets: [
          "غشاء الخلية طبقة مزدوجة من الدهون الفوسفاتية.",
          "الرؤوس المحبة للماء إلى الخارج، والذيول الكارهة للماء إلى الداخل.",
          "بروتينات القنوات والنواقل تنقل المواد عبره.",
        ],
        takeaways: ["النفاذية الانتقائية ستأتي غالبًا في الامتحان.", "يجب التمييز بين التناضح والانتشار."],
        tasks: [
          { title: "مراجعة الفصل ٤: التناضح والانتشار", due: "الأربعاء" },
          { title: "سؤال الأستاذ عن البروتينات الناقلة", due: "المحاضرة القادمة" },
          { title: "تسليم تقرير المختبر", due: "الخميس" },
        ],
      },
      {
        id: "meeting",
        label: "اجتماع فريق",
        noteTitle: "الاجتماع الأسبوعي: إطلاق الموقع",
        raw: "الإطلاق تأجّل إلى ١٤؟؟ (التأكد مع سام)\nنصوص الصفحة الرئيسية غير نهائية\nخلل: نموذج التسجيل على الجوال، لينا تتابع\nنحتاج لقطات شاشة للإعلان\nالاجتماع القادم الثلاثاء",
        bullets: ["قد يتأجّل الإطلاق إلى يوم ١٤.", "نصوص الصفحة الرئيسية ليست نهائية بعد.", "نموذج التسجيل فيه خلل على الجوال."],
        takeaways: ["التأكد من موعد الإطلاق قبل الإعلان عنه.", "خلل الجوال يعطّل الإطلاق."],
        tasks: [
          { title: "التأكد من موعد الإطلاق مع سام", due: "اليوم" },
          { title: "إصلاح نموذج التسجيل على الجوال", due: "الجمعة" },
          { title: "تجهيز لقطات الشاشة للإعلان", due: "الاثنين" },
        ],
      },
      {
        id: "study",
        label: "جلسة مذاكرة",
        noteTitle: "مجموعة المذاكرة: امتحان الإحصاء",
        raw: "القيمة الاحتمالية = احتمال النتيجة إذا كانت H0 صحيحة (وليست احتمال صحة H0!!)\nما زلت مرتبكًا: خطأ النوع الأول مقابل الثاني\nكريم شرح فترات الثقة، أخيرًا فهمتها\nالامتحان التجريبي ٢، حل الأسئلة ٥-٩\nنلتقي مجددًا السبت",
        bullets: [
          "القيمة الاحتمالية هي احتمال النتيجة إذا كانت H0 صحيحة.",
          "وهي ليست احتمال أن تكون H0 صحيحة.",
          "فترة الثقة تعطي مدى من القيم المعقولة.",
        ],
        takeaways: ["خطأ النوع الأول والثاني يحتاجان إلى مزيد من التمرين.", "الامتحان التجريبي ٢، الأسئلة من ٥ إلى ٩، هو الخطوة التالية."],
        tasks: [
          { title: "تلخيص خطأ النوع الأول والثاني", due: "الجمعة" },
          { title: "حل الامتحان التجريبي ٢، الأسئلة ٥–٩", due: "السبت" },
        ],
      },
    ],
  },
  beforeAfter: {
    title: "من الفوضى إلى الترتيب",
    intro: "ملاحظات في تطبيق، ومهام في تطبيق آخر، ومواعيد في ذهنك. يجمعها NoteSpark في مكان واحد.",
    beforeLabel: "قبل",
    beforeStickies: ["امتحان الخميس؟؟", "أسأل سام عن الإطلاق", "الفصل ٤!!!", "تقرير المختبر"],
    beforeTabs: ["ملاحظات-نهائية-٣", "قائمة مهام", "محادثة المجموعة", "التقويم", "شرائح المحاضرة", "بلا عنوان"],
    beforeCaption: "أفكار على أوراق لاصقة، ومهام في محادثة، ومواعيد في لا مكان.",
    afterLabel: "بعد",
    afterNote: "أحياء ١٠١: غشاء الخلية",
    afterTakeaway: "النفاذية الانتقائية ستأتي غالبًا في الامتحان.",
    afterTasks: ["مراجعة الفصل ٤", "تسليم تقرير المختبر"],
    afterCalendar: "الخميس · موعد تسليم تقرير المختبر",
    afterCaption: "ملاحظة واحدة، وأفكارها الرئيسية، ومهامها ومواعيدها.",
  },
  features: {
    eyebrow: "داخل التطبيق",
    title: "كل ما تحتاجه الملاحظة لتصبح إنجازًا",
    intro: "كل تبويب يعرض شيئًا يمكنك فعله في NoteSpark اليوم.",
    tabsLabel: "المزايا",
    exampleData: "بيانات توضيحية",
    tabs: [
      {
        id: "notes",
        icon: "note",
        label: "الملاحظات",
        title: "ملاحظات تبقى واضحة",
        points: [
          "أربعة أنواع من الملاحظات: محاضرة، واجتماع فريق، وجلسة مذاكرة، وعامة.",
          "النص الأصلي والنقاط والأفكار الرئيسية معًا في ملاحظة واحدة.",
          "خاصة افتراضيًا؛ شارك الملاحظة مع أحد فرقك متى أردت.",
          "وسوم ملوّنة، وبحث لا يتأثر بالتشكيل، وتنبيه إذا عدّل شخص آخر الملاحظة أثناء تحريرك لها.",
        ],
      },
      {
        id: "tasks",
        icon: "check",
        label: "المهام",
        title: "مهام نابعة من ملاحظاتك",
        points: [
          "أنشئ مهمة من ملاحظة أو مباشرة من فكرة رئيسية.",
          "حدّد لها مسؤولًا وموعد استحقاق؛ واعرف ما تأخّر وما يستحق اليوم.",
          "تلقَّ إشعارًا عندما تُسنَد إليك مهمة وعندما يحين موعدها اليوم أو غدًا.",
        ],
      },
      {
        id: "calendar",
        icon: "calendar",
        label: "التقويم",
        title: "أسبوعك في لمحة",
        points: [
          "تواريخ الملاحظات ومواعيد استحقاق المهام معًا، حسب الشهر أو الأسبوع أو اليوم.",
          "اسحب مهمة إلى يوم آخر لتغيير موعد استحقاقها.",
          "انقر على يوم لإنشاء ملاحظة أو مهمة فيه.",
        ],
      },
      {
        id: "dashboard",
        icon: "chart",
        label: "لوحة المعلومات",
        title: "اعرف ما التالي",
        points: [
          "مهامك المفتوحة والمتأخرة والمستحقة اليوم، وما ينتظرك هذا الأسبوع.",
          "أحدث ملاحظاتك والمثبّتة منها، ووسومك الأكثر استخدامًا، ورسوم بيانية لتقدّمك.",
          "يرى مسؤولو مساحة العمل أيضًا الأعضاء والدعوات المعلّقة وآخر النشاطات.",
        ],
      },
      {
        id: "team",
        icon: "users",
        label: "مساحات الفرق",
        title: "اعملوا معًا، وتحكّموا في كل شيء",
        points: [
          "مساحة شخصية لك، ومساحات عمل لمجموعاتك.",
          "مسؤولون وأعضاء، وفرق لكل منها قائد.",
          "دعوات عبر البريد الإلكتروني، وسجل نشاط لتغييرات الملاحظات والمهام المشتركة.",
        ],
      },
    ],
    notes: {
      type: "محاضرة",
      visibility: "مشتركة مع: مجموعة الأحياء",
      title: "غشاء الخلية",
      date: "١٢ مارس",
      bulletsLabel: "النقاط",
      bullets: ["الغشاء طبقة مزدوجة من الدهون الفوسفاتية.", "البروتينات تنقل المواد عبره."],
      takeawaysLabel: "الأفكار الرئيسية",
      takeaways: ["النفاذية الانتقائية ستأتي غالبًا في الامتحان."],
      tags: ["أحياء", "امتحان"],
    },
    tasks: {
      heading: "مهامي",
      items: [
        { title: "تسليم تقرير المختبر", due: "أمس", state: "overdue" },
        { title: "التأكد من موعد الإطلاق", due: "اليوم", state: "today" },
        { title: "مراجعة الفصل ٤", due: "الخميس", state: "later" },
        { title: "مشاركة محضر الاجتماع", due: "الاثنين", state: "done" },
      ],
      states: { overdue: "متأخرة", today: "مستحقة اليوم", later: "مفتوحة", done: "منجزة" },
      fromTakeaway: "من فكرة رئيسية في «غشاء الخلية»",
    },
    calendar: {
      month: "مارس",
      views: ["شهر", "أسبوع", "يوم"],
      weekdays: ["اثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة", "سبت", "أحد"],
      events: [
        { day: 10, label: "غشاء الخلية", kind: "note" },
        { day: 12, label: "تقرير المختبر", kind: "task" },
        { day: 14, label: "الإطلاق", kind: "task" },
        { day: 18, label: "الاجتماع الأسبوعي", kind: "note" },
        { day: 22, label: "امتحان تجريبي", kind: "task" },
      ],
    },
    dashboard: {
      stats: [
        { label: "مهام مفتوحة", value: "7" },
        { label: "مستحقة اليوم", value: "2" },
        { label: "أُنجزت هذا الأسبوع", value: "5" },
      ],
      chartLabel: "المهام المنجزة، آخر ١٤ يومًا",
      recentLabel: "أحدث الملاحظات",
      recent: ["غشاء الخلية", "الاجتماع الأسبوعي", "امتحان الإحصاء"],
    },
    team: {
      workspace: "فريق المنتج",
      membersLabel: "الأعضاء",
      members: [
        { name: "لينا", role: "مسؤولة" },
        { name: "سام", role: "عضو" },
        { name: "كريم", role: "عضو" },
      ],
      teamsLabel: "الفرق",
      teams: [
        { name: "التصميم", detail: "٣ أعضاء · القائدة: لينا" },
        { name: "الويب", detail: "٤ أعضاء · القائد: سام" },
      ],
      invitationLabel: "دعوة معلّقة",
      invitation: "new.member@example.com · عضو",
      activityLabel: "النشاط",
      activity: ["شاركت لينا «الاجتماع الأسبوعي» مع فريق الويب", "أنجز سام «إصلاح نموذج التسجيل»"],
    },
  },
  audience: {
    title: "لمن هذا التطبيق؟",
    intro: "اختر ما يشبهك.",
    tabsLabel: "لمن هذا التطبيق",
    items: [
      {
        id: "students",
        label: "الطلاب",
        scenarioTitle: "بعد محاضرة يوم الاثنين",
        scenario:
          "تلصق سارة ملاحظات محاضرتها غير المرتّبة، وتحتفظ بثلاث أفكار رئيسية، وتحوّل اثنتين منها إلى مهام مراجعة مستحقة يوم الخميس. يوم الأربعاء، يُظهر لها التقويم وتذكير ما يجب مراجعته بالضبط.",
        points: ["ملاحظات المحاضرات والمذاكرة", "أفكار رئيسية تراجع منها", "تذكيرات قبل الموعد"],
      },
      {
        id: "groups",
        label: "مجموعات المذاكرة",
        scenarioTitle: "قبل امتحان الإحصاء",
        scenario:
          "ينشئ كريم مساحة عمل لفريق ويدعو مجموعة المذاكرة عبر البريد الإلكتروني. لكل جلسة ملاحظة مشتركة، ويُسنَد إلى كل شخص التمارين التي وعد بحلّها.",
        points: ["مساحة مشتركة للمجموعة", "مهام مُسندة لكل شخص", "الجميع يرى ما يستحق"],
      },
      {
        id: "teams",
        label: "الفرق",
        scenarioTitle: "بعد الاجتماع الأسبوعي",
        scenario:
          "تكتب لينا محضر الاجتماع، وتشاركه مع فريق الويب، وتحوّل القرارات إلى مهام لها مسؤولون ومواعيد. وتُظهر لوحة المعلومات ما تأخّر قبل الاجتماع التالي.",
        points: ["محاضر مشتركة مع الفريق المناسب", "متابعات لها مسؤولون ومواعيد", "سجل نشاط للتغييرات"],
      },
    ],
  },
  steps: {
    title: "كيف يعمل",
    items: [
      { title: "دوّن", text: "اكتب ملاحظاتك أو الصقها كما تأتيك، أثناء المحاضرة أو الجلسة أو الاجتماع أو بعدها." },
      { title: "نظّم", text: "رتّبها بنفسك في نقاط وأفكار رئيسية، أو ابدأ من اقتراحات الذكاء الاصطناعي واحتفظ بما يعجبك." },
      { title: "أنجز", text: "حوّل الأفكار الرئيسية إلى مهام بمواعيد استحقاق، وتابعها في التقويم، وأنجزها." },
    ],
  },
  next: {
    title: "قريبًا",
    intro: "أفكار نريد بناءها. هي غير موجودة في NoteSpark اليوم، ولا يمكننا الالتزام بمواعيد.",
    badge: "غير متاح بعد",
    items: [
      { title: "الاجتماعات", text: "خطّط لاجتماع واحتفظ بجدول أعماله وملاحظاته ومتابعاته في مكان واحد." },
      { title: "مدوّن ملاحظات بالذكاء الاصطناعي", text: "يساعدك على تدوين الملاحظات أثناء محاضرة أو اجتماع." },
      { title: "المحادثة", text: "تحدّث مع فريقك بجانب الملاحظات والمهام التي تناقشونها." },
    ],
  },
  faq: {
    title: "أسئلة شائعة",
    items: [
      { q: "هل NoteSpark مجاني؟", a: "لا توجد خطة مدفوعة حاليًا، ولا يطلب التسجيل أي بيانات دفع." },
      {
        q: "هل يجب أن أستخدم الذكاء الاصطناعي؟",
        a: "لا. يمكنك كتابة النقاط والأفكار الرئيسية والمهام بنفسك. ميزة «التنظيم بالذكاء الاصطناعي» اختيارية، وهي تقترح فقط: لا يُحفظ شيء حتى تختار ما تحتفظ به وتطبّقه. ولا يتغيّر نصك الأصلي أبدًا.",
      },
      {
        q: "ماذا يحدث لملاحظتي عند استخدام الذكاء الاصطناعي؟",
        a: "افتراضيًا، تأتي الاقتراحات من قواعد مدمجة على خادم NoteSpark. وإذا فُعّل مزوّد ذكاء اصطناعي خارجي، يُعلمك التطبيق أولًا ولا يرسل عنوان الملاحظة ونصها إلا بعد أن تتابع. ومن الإعدادات يمكنك قصر المعالجة على خوادم NoteSpark أو إيقاف الذكاء الاصطناعي، ويمكن للمشرفين فعل ذلك لمساحة عمل الفريق.",
      },
      {
        q: "من يمكنه رؤية ملاحظاتي؟",
        a: "الملاحظات الجديدة خاصة: أنت وحدك من يقرؤها. إذا شاركت ملاحظة مع فريق، يمكن لأعضائه ولمسؤولي مساحة العمل قراءتها أيضًا. ويمكنك إعادتها خاصة.",
      },
      { q: "هل يمكنني استخدامه وحدي؟", a: "نعم. يبدأ كل حساب بمساحة عمل شخصية، ومساحات الفرق متاحة عندما تريد العمل مع آخرين." },
      { q: "ما اللغات المتاحة؟", a: "العربية والفرنسية والإنجليزية، مع واجهة من اليمين إلى اليسار ولوحة مفاتيح عربية على الشاشة." },
      { q: "هل التجربة في هذه الصفحة ذكاء اصطناعي حقيقي؟", a: "لا. تستخدم أمثلة مُعدّة مسبقًا تعمل في متصفحك ولا ترسل شيئًا إلى أي مكان." },
      { q: "من يطوّر NoteSpark؟", a: "NoteSpark مشروع ضمن معسكر تدريبي (Bootcamp). كل ما في هذه الصفحة موجود في التطبيق اليوم، باستثناء قسم «قريبًا»." },
    ],
  },
  cta: {
    title: "وضوح أكثر. تشتّت أقل.",
    text: "أنشئ حسابك وحوّل ملاحظتك القادمة إلى خطوات واضحة.",
    tryFree: "جرّبه مجانًا",
    login: "لديّ حساب بالفعل",
    reassurance: "لا توجد خطة مدفوعة حاليًا، ولا بيانات دفع.",
  },
  footer: { tagline: "محاضراتك واجتماعاتك ولحظات إلهامك. كل شيء مترابط.", bootcamp: "مشروع ضمن معسكر تدريبي (Bootcamp)." },
};

export const LANDING_MESSAGES: Record<Lang, LandingMessages> = { en, fr, ar };

// Names shown in the language switcher, each in its own language.
export const LANGUAGE_NAMES: Record<Lang, string> = { en: "English", fr: "Français", ar: "العربية" };

// "{done} of {total}" -> "2 of 3".
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? `{${name}}`));
}
