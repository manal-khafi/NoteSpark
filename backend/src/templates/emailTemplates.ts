import type { Language } from "@prisma/client";
import { renderEmail } from "./emailLayout";
import type { EmailBlock, RenderedEmail } from "./emailLayout";

export type { RenderedEmail } from "./emailLayout";

// All email text lives here, in English, French and Arabic. The layout (emailLayout.ts)
// escapes every value, including the user's name.

const NBSP = " "; // French puts a non-breaking space before ! ? : ;

const tagline: Record<Language, string> = {
  en: "NoteSpark · Big thoughts. Clear next steps.",
  fr: "NoteSpark · De grandes idées. Des étapes claires.",
  ar: "NoteSpark · أفكار كبيرة. خطوات تالية واضحة.",
};

const linkFallback: Record<Language, string> = {
  en: "Button not working? Copy and paste this link into your browser:",
  fr: `Le bouton ne fonctionne pas${NBSP}? Copiez ce lien dans votre navigateur${NBSP}:`,
  ar: "إذا لم يعمل الزر، انسخ هذا الرابط والصقه في متصفحك:",
};

const greeting: Record<Language, (name: string) => string> = {
  en: (name) => `Hi ${name},`,
  fr: (name) => `Bonjour ${name},`,
  ar: (name) => `مرحبًا ${name}،`,
};

// ---------------------------------------------------------------------------
// Verification email

const verificationCopy: Record<
  Language,
  {
    subject: string;
    preheader: string;
    heading: string;
    intro: string;
    button: string;
    expiry: string;
    ignore: string;
  }
> = {
  en: {
    subject: "Verify your email for NoteSpark",
    preheader: "One quick click and your NoteSpark account is ready.",
    heading: "Confirm your email address",
    intro: "Thanks for signing up for NoteSpark! Confirm your email address to activate your account.",
    button: "Verify my email",
    expiry: "This link expires in 24 hours and can only be used once.",
    ignore: "If you didn't create this account, you can ignore this email.",
  },
  fr: {
    subject: "Vérifiez votre adresse e-mail pour NoteSpark",
    preheader: "Un simple clic et votre compte NoteSpark est prêt.",
    heading: "Confirmez votre adresse e-mail",
    intro: `Merci pour votre inscription sur NoteSpark${NBSP}! Confirmez votre adresse e-mail pour activer votre compte.`,
    button: "Vérifier mon adresse e-mail",
    expiry: "Ce lien est valable 24 heures et ne peut servir qu’une seule fois.",
    ignore: "Si vous n’avez pas créé ce compte, vous pouvez ignorer cet e-mail.",
  },
  ar: {
    subject: "تأكيد بريدك الإلكتروني على NoteSpark",
    preheader: "نقرة واحدة ويصبح حسابك على NoteSpark جاهزًا.",
    heading: "أكِّد عنوان بريدك الإلكتروني",
    intro: "شكرًا لتسجيلك في NoteSpark! أكِّد عنوان بريدك الإلكتروني لتفعيل حسابك.",
    button: "تأكيد بريدي الإلكتروني",
    expiry: "صلاحية هذا الرابط 24 ساعة، ويمكن استخدامه مرة واحدة فقط.",
    ignore: "إذا لم تُنشئ هذا الحساب، يمكنك تجاهل هذه الرسالة.",
  },
};

export function verificationEmail(
  language: Language,
  firstName: string,
  link: string,
): RenderedEmail {
  const lang = language in verificationCopy ? language : "en";
  const copy = verificationCopy[lang];
  return renderEmail({
    language: lang,
    subject: copy.subject,
    preheader: copy.preheader,
    heading: copy.heading,
    greeting: greeting[lang](firstName),
    blocks: [{ type: "paragraph", text: copy.intro }],
    button: { label: copy.button, url: link },
    linkFallback: linkFallback[lang],
    notes: [copy.expiry],
    footer: [copy.ignore, tagline[lang]],
  });
}

// ---------------------------------------------------------------------------
// Welcome email, sent once the account is verified

const welcomeCopy: Record<
  Language,
  {
    subject: string;
    preheader: string;
    heading: string;
    intro: string;
    steps: { title: string; text: string }[];
    tipTitle: string;
    tip: string;
    button: string;
    reason: string;
  }
> = {
  en: {
    subject: "Welcome to NoteSpark",
    preheader: "Your notes, turned into clear next steps. Here's how to start.",
    heading: "Welcome aboard!",
    intro:
      "NoteSpark turns your rough notes into clear bullets, key takeaways and follow-up tasks, so nothing important slips through.",
    steps: [
      {
        title: "Write and tag your notes",
        text: "Capture lectures, meetings and ideas, and tag them so they're easy to find later.",
      },
      {
        title: "Let AI structure them",
        text: "NoteSpark sorts each note into bullets, key takeaways and tasks.",
      },
      {
        title: "Track tasks in the calendar",
        text: "See what's due and what's next at a glance.",
      },
    ],
    tipTitle: "Tip",
    tip: "Your Personal space is already set up. When you're ready, create a workspace and invite your team.",
    button: "Open NoteSpark",
    reason: "You're receiving this email because you just created a NoteSpark account.",
  },
  fr: {
    subject: "Bienvenue sur NoteSpark",
    preheader: "Vos notes deviennent des prochaines étapes claires. Voici comment démarrer.",
    heading: `Bienvenue à bord${NBSP}!`,
    intro:
      "NoteSpark transforme vos notes brutes en points clairs, en idées clés et en tâches de suivi, pour que rien d’important ne vous échappe.",
    steps: [
      {
        title: "Écrivez et étiquetez vos notes",
        text: "Notez vos cours, réunions et idées, puis ajoutez des étiquettes pour les retrouver facilement.",
      },
      {
        title: "Laissez l’IA les organiser",
        text: "NoteSpark structure chaque note en points, idées clés et tâches.",
      },
      {
        title: "Suivez vos tâches dans le calendrier",
        text: "Voyez d’un coup d’œil ce qui arrive à échéance et ce qui vient ensuite.",
      },
    ],
    tipTitle: "Astuce",
    tip: "Votre espace Personnel est déjà prêt. Quand vous le souhaitez, créez un espace de travail et invitez votre équipe.",
    button: "Ouvrir NoteSpark",
    reason: "Vous recevez cet e-mail parce que vous venez de créer un compte NoteSpark.",
  },
  ar: {
    subject: "أهلًا بك في NoteSpark",
    preheader: "ملاحظاتك تتحوّل إلى خطوات واضحة. إليك كيف تبدأ.",
    heading: "أهلًا وسهلًا!",
    intro:
      "يحوِّل NoteSpark ملاحظاتك السريعة إلى نقاط واضحة وأفكار رئيسية ومهام للمتابعة، حتى لا يفوتك شيء مهم.",
    steps: [
      {
        title: "اكتب ملاحظاتك وصنِّفها",
        text: "دوِّن محاضراتك واجتماعاتك وأفكارك، وأضف إليها وسومًا ليسهل العثور عليها لاحقًا.",
      },
      {
        title: "دع الذكاء الاصطناعي ينظّمها",
        text: "يرتّب NoteSpark كل ملاحظة في نقاط وأفكار رئيسية ومهام.",
      },
      {
        title: "تابع مهامك في التقويم",
        text: "اعرف ما هو مستحق وما هو قادم بنظرة واحدة.",
      },
    ],
    tipTitle: "نصيحة",
    tip: "مساحتك الشخصية جاهزة بالفعل. وعندما تكون مستعدًا، أنشئ مساحة عمل وادعُ فريقك.",
    button: "افتح NoteSpark",
    reason: "تصلك هذه الرسالة لأنك أنشأت حسابًا على NoteSpark للتو.",
  },
};

export function welcomeEmail(language: Language, firstName: string, appUrl: string): RenderedEmail {
  const lang = language in welcomeCopy ? language : "en";
  const copy = welcomeCopy[lang];
  const steps: EmailBlock = {
    type: "steps",
    items: copy.steps.map((step, i) => ({ marker: String(i + 1), ...step })),
  };
  return renderEmail({
    language: lang,
    subject: copy.subject,
    preheader: copy.preheader,
    heading: copy.heading,
    greeting: greeting[lang](firstName),
    blocks: [{ type: "paragraph", text: copy.intro }, steps, { type: "tip", title: copy.tipTitle, text: copy.tip }],
    button: { label: copy.button, url: appUrl },
    linkFallback: linkFallback[lang],
    footer: [copy.reason, tagline[lang]],
  });
}

// Every template, for the preview script and tests.
export const emailTemplates = {
  verification: verificationEmail,
  welcome: welcomeEmail,
} as const;
