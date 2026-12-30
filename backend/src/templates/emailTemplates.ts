import type { Language } from "@prisma/client";
import { renderEmail } from "./emailLayout";
import type { EmailBlock, RenderedEmail } from "./emailLayout";

export type { RenderedEmail } from "./emailLayout";

// All email text lives here, in English, French and Arabic. The layout (emailLayout.ts)
// escapes every value, including the user's name.

const NBSP = " "; // French puts a non-breaking space before ! ? : ;

export const tagline: Record<Language, string> = {
  en: "NoteSpark · Big thoughts. Clear next steps.",
  fr: "NoteSpark · De grandes idées. Des étapes claires.",
  ar: "NoteSpark · أفكار كبيرة. خطوات تالية واضحة.",
};

export const linkFallback: Record<Language, string> = {
  en: "Button not working? Copy and paste this link into your browser:",
  fr: `Le bouton ne fonctionne pas${NBSP}? Copiez ce lien dans votre navigateur${NBSP}:`,
  ar: "إذا لم يعمل الزر، انسخ هذا الرابط والصقه في متصفحك:",
};

export const greeting: Record<Language, (name: string) => string> = {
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

// ---------------------------------------------------------------------------
// Password reset email

const passwordResetCopy: Record<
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
    subject: "Reset your NoteSpark password",
    preheader: "Use this link to choose a new password. It expires in 1 hour.",
    heading: "Reset your password",
    intro: "We received a request to reset the password for your NoteSpark account. Choose a new one with the button below.",
    button: "Reset my password",
    expiry: "This link expires in 1 hour and can only be used once.",
    ignore: "If you didn't request this, you can ignore this email. Your password will not change.",
  },
  fr: {
    subject: "Réinitialisez votre mot de passe NoteSpark",
    preheader: "Utilisez ce lien pour choisir un nouveau mot de passe. Il expire dans 1 heure.",
    heading: "Réinitialisez votre mot de passe",
    intro:
      "Nous avons reçu une demande de réinitialisation du mot de passe de votre compte NoteSpark. Choisissez-en un nouveau avec le bouton ci-dessous.",
    button: "Réinitialiser mon mot de passe",
    expiry: "Ce lien est valable 1 heure et ne peut servir qu’une seule fois.",
    ignore:
      "Si vous n’êtes pas à l’origine de cette demande, vous pouvez ignorer cet e-mail. Votre mot de passe ne changera pas.",
  },
  ar: {
    subject: "إعادة تعيين كلمة مرورك على NoteSpark",
    preheader: "استخدم هذا الرابط لاختيار كلمة مرور جديدة. تنتهي صلاحيته خلال ساعة واحدة.",
    heading: "أعِد تعيين كلمة مرورك",
    intro: "تلقّينا طلبًا لإعادة تعيين كلمة المرور لحسابك على NoteSpark. اختر كلمة مرور جديدة عبر الزر أدناه.",
    button: "إعادة تعيين كلمة المرور",
    expiry: "صلاحية هذا الرابط ساعة واحدة، ويمكن استخدامه مرة واحدة فقط.",
    ignore: "إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة. لن تتغيّر كلمة مرورك.",
  },
};

export function passwordResetEmail(language: Language, firstName: string, link: string): RenderedEmail {
  const lang = language in passwordResetCopy ? language : "en";
  const copy = passwordResetCopy[lang];
  return renderEmail({
    language: lang,
    subject: copy.subject,
    preheader: copy.preheader,
    heading: copy.heading,
    greeting: greeting[lang](firstName),
    blocks: [{ type: "paragraph", text: copy.intro }],
    button: { label: copy.button, url: link },
    linkFallback: linkFallback[lang],
    notes: [copy.expiry, copy.ignore],
    footer: [tagline[lang]],
  });
}

// ---------------------------------------------------------------------------
// Password changed confirmation, sent after a successful reset

const passwordChangedCopy: Record<
  Language,
  {
    subject: string;
    preheader: string;
    heading: string;
    intro: string;
    warningTitle: string;
    warning: string;
    button: string;
    reason: string;
  }
> = {
  en: {
    subject: "Your NoteSpark password was changed",
    preheader: "Your password was just changed. If this wasn't you, act now.",
    heading: "Your password was changed",
    intro:
      "The password for your NoteSpark account was just changed. You have been logged out everywhere, so log in again with your new password.",
    warningTitle: "Wasn't you?",
    warning: "If this wasn't you, reset your password again.",
    button: "Log in to NoteSpark",
    reason: "You're receiving this email because the password for your NoteSpark account was changed.",
  },
  fr: {
    subject: "Votre mot de passe NoteSpark a été modifié",
    preheader: "Votre mot de passe vient d’être modifié. Si ce n’était pas vous, agissez maintenant.",
    heading: "Votre mot de passe a été modifié",
    intro: `Le mot de passe de votre compte NoteSpark vient d’être modifié. Vous avez été déconnecté partout${NBSP}: connectez-vous de nouveau avec votre nouveau mot de passe.`,
    warningTitle: `Ce n’était pas vous${NBSP}?`,
    warning: "Si ce n’était pas vous, réinitialisez de nouveau votre mot de passe.",
    button: "Se connecter à NoteSpark",
    reason: "Vous recevez cet e-mail parce que le mot de passe de votre compte NoteSpark a été modifié.",
  },
  ar: {
    subject: "تم تغيير كلمة مرورك على NoteSpark",
    preheader: "تم تغيير كلمة مرورك للتو. إذا لم تكن أنت، فتصرّف الآن.",
    heading: "تم تغيير كلمة مرورك",
    intro:
      "تم تغيير كلمة المرور لحسابك على NoteSpark للتو. تم تسجيل خروجك من جميع الأجهزة، لذا سجّل الدخول مجددًا بكلمة مرورك الجديدة.",
    warningTitle: "لم تكن أنت؟",
    warning: "إذا لم تكن أنت، فأعِد تعيين كلمة مرورك مرة أخرى.",
    button: "تسجيل الدخول إلى NoteSpark",
    reason: "تصلك هذه الرسالة لأن كلمة المرور لحسابك على NoteSpark قد تغيّرت.",
  },
};

export function passwordChangedEmail(language: Language, firstName: string, appUrl: string): RenderedEmail {
  const lang = language in passwordChangedCopy ? language : "en";
  const copy = passwordChangedCopy[lang];
  return renderEmail({
    language: lang,
    subject: copy.subject,
    preheader: copy.preheader,
    heading: copy.heading,
    greeting: greeting[lang](firstName),
    blocks: [
      { type: "paragraph", text: copy.intro },
      { type: "tip", title: copy.warningTitle, text: copy.warning },
    ],
    button: { label: copy.button, url: appUrl },
    linkFallback: linkFallback[lang],
    footer: [copy.reason, tagline[lang]],
  });
}

// ---------------------------------------------------------------------------
// Password changed from Settings (the user stays logged in on the device they used)

const passwordUpdatedCopy: Record<
  Language,
  {
    subject: string;
    preheader: string;
    heading: string;
    intro: string;
    sessions: string;
    warningTitle: string;
    warning: string;
    button: string;
    reason: string;
  }
> = {
  en: {
    subject: "Your NoteSpark password was changed",
    preheader: "Your password was just changed in Settings. If this wasn't you, reset it now.",
    heading: "Your password was changed",
    intro: "The password for your NoteSpark account was just changed from your account settings.",
    sessions:
      "You're still logged in on the device where you changed it. Every other device has been logged out.",
    warningTitle: "Wasn't you?",
    warning: "If this wasn't you, reset your password now.",
    button: "Reset my password",
    reason: "You're receiving this email because the password for your NoteSpark account was changed.",
  },
  fr: {
    subject: "Votre mot de passe NoteSpark a été modifié",
    preheader: "Votre mot de passe vient d’être modifié dans les paramètres. Si ce n’était pas vous, réinitialisez-le maintenant.",
    heading: "Votre mot de passe a été modifié",
    intro: "Le mot de passe de votre compte NoteSpark vient d’être modifié depuis les paramètres de votre compte.",
    sessions:
      "Vous restez connecté sur l’appareil utilisé pour ce changement. Tous les autres appareils ont été déconnectés.",
    warningTitle: `Ce n’était pas vous${NBSP}?`,
    warning: "Si ce n’était pas vous, réinitialisez votre mot de passe maintenant.",
    button: "Réinitialiser mon mot de passe",
    reason: "Vous recevez cet e-mail parce que le mot de passe de votre compte NoteSpark a été modifié.",
  },
  ar: {
    subject: "تم تغيير كلمة مرورك على NoteSpark",
    preheader: "تم تغيير كلمة مرورك للتو من الإعدادات. إذا لم تكن أنت، فأعِد تعيينها الآن.",
    heading: "تم تغيير كلمة مرورك",
    intro: "تم تغيير كلمة المرور لحسابك على NoteSpark للتو من إعدادات حسابك.",
    sessions: "ما زلت مسجّل الدخول على الجهاز الذي استخدمته لتغييرها. تم تسجيل الخروج من جميع الأجهزة الأخرى.",
    warningTitle: "لم تكن أنت؟",
    warning: "إذا لم تكن أنت، فأعِد تعيين كلمة مرورك الآن.",
    button: "إعادة تعيين كلمة المرور",
    reason: "تصلك هذه الرسالة لأن كلمة المرور لحسابك على NoteSpark قد تغيّرت.",
  },
};

// The button goes to the forgot-password page (no token in it).
export function passwordUpdatedEmail(language: Language, firstName: string, forgotPasswordUrl: string): RenderedEmail {
  const lang = language in passwordUpdatedCopy ? language : "en";
  const copy = passwordUpdatedCopy[lang];
  return renderEmail({
    language: lang,
    subject: copy.subject,
    preheader: copy.preheader,
    heading: copy.heading,
    greeting: greeting[lang](firstName),
    blocks: [
      { type: "paragraph", text: copy.intro },
      { type: "paragraph", text: copy.sessions },
      { type: "tip", title: copy.warningTitle, text: copy.warning },
    ],
    button: { label: copy.button, url: forgotPasswordUrl },
    linkFallback: linkFallback[lang],
    footer: [copy.reason, tagline[lang]],
  });
}

// ---------------------------------------------------------------------------
// Account deleted

const accountDeletedCopy: Record<
  Language,
  Record<"subject" | "preheader" | "heading" | "intro" | "kept" | "warningTitle" | "warning" | "button" | "reason", string>
> = {
  en: {
    subject: "Your NoteSpark account was deleted",
    preheader: "Your account and private notes are gone. This can't be undone.",
    heading: "Your account was deleted",
    intro: "Your NoteSpark account, your Personal space and your private notes were permanently deleted. This can't be undone.",
    kept: "Notes you shared with a team stay with that team, without your name. You can sign up again any time, as a new account.",
    warningTitle: "Wasn't you?",
    warning: "Someone who could log in to your account did this. Change the password of your email account to protect it.",
    button: "Go to NoteSpark",
    reason: "You're receiving this email because the NoteSpark account with this address was deleted. It's the last one about it.",
  },
  fr: {
    subject: "Votre compte NoteSpark a été supprimé",
    preheader: "Votre compte et vos notes privées sont supprimés. Cette action est irréversible.",
    heading: "Votre compte a été supprimé",
    intro: "Votre compte NoteSpark, votre espace personnel et vos notes privées ont été supprimés définitivement. Cette action est irréversible.",
    kept: "Les notes partagées avec une équipe restent dans cette équipe, sans votre nom. Vous pouvez vous réinscrire à tout moment, avec un nouveau compte.",
    warningTitle: `Ce n’était pas vous${NBSP}?`,
    warning: "Une personne qui pouvait se connecter à votre compte l’a fait. Changez le mot de passe de votre messagerie pour la protéger.",
    button: "Aller sur NoteSpark",
    reason: "Vous recevez cet e-mail parce que le compte NoteSpark lié à cette adresse a été supprimé. C’est le dernier à ce sujet.",
  },
  ar: {
    subject: "تم حذف حسابك على NoteSpark",
    preheader: "حُذف حسابك وملاحظاتك الخاصة. لا يمكن التراجع عن ذلك.",
    heading: "تم حذف حسابك",
    intro: "حُذف حسابك على NoteSpark ومساحتك الشخصية وملاحظاتك الخاصة نهائيًا. لا يمكن التراجع عن ذلك.",
    kept: "تبقى الملاحظات التي شاركتها مع فريق لدى ذلك الفريق دون اسمك. يمكنك التسجيل مجددًا في أي وقت بحساب جديد.",
    warningTitle: "لم تكن أنت؟",
    warning: "فعل ذلك شخص يمكنه الدخول إلى حسابك. غيّر كلمة مرور بريدك الإلكتروني لحمايته.",
    button: "الذهاب إلى NoteSpark",
    reason: "تصلك هذه الرسالة لأن حساب NoteSpark المرتبط بهذا العنوان قد حُذف. وهي آخر رسالة بشأنه.",
  },
};

export function accountDeletedEmail(language: Language, firstName: string, homeUrl: string): RenderedEmail {
  const lang = language in accountDeletedCopy ? language : "en";
  const copy = accountDeletedCopy[lang];
  return renderEmail({
    language: lang,
    subject: copy.subject,
    preheader: copy.preheader,
    heading: copy.heading,
    greeting: greeting[lang](firstName),
    blocks: [
      { type: "paragraph", text: copy.intro },
      { type: "paragraph", text: copy.kept },
      { type: "tip", title: copy.warningTitle, text: copy.warning },
    ],
    button: { label: copy.button, url: homeUrl },
    linkFallback: linkFallback[lang],
    footer: [copy.reason, tagline[lang]],
  });
}

// ---------------------------------------------------------------------------
// Invitation to a workspace

export type InvitationEmailDetails = {
  inviterName: string;
  workspaceName: string;
  workspaceRole: "admin" | "member";
  team: { name: string; role: "lead" | "member" } | null;
};

const invitationCopy: Record<
  Language,
  {
    subject: (workspace: string) => string;
    preheader: (inviter: string, workspace: string) => string;
    heading: (workspace: string) => string;
    greeting: string;
    intro: (inviter: string, workspace: string) => string;
    labels: { workspace: string; invitedBy: string; role: string; team: string };
    roles: { admin: string; member: string };
    teamRoles: { lead: string; member: string };
    button: string;
    expiry: string;
    ignore: string;
  }
> = {
  en: {
    subject: (w) => `You're invited to join ${w} on NoteSpark`,
    preheader: (i, w) => `${i} invited you to think together in ${w}.`,
    heading: (w) => `Join ${w} on NoteSpark`,
    greeting: "Hi there,",
    intro: (i, w) =>
      `${i} invited you to join the ${w} workspace on NoteSpark, where your team turns notes into clear next steps.`,
    labels: { workspace: "Workspace:", invitedBy: "Invited by:", role: "Your role:", team: "Team:" },
    roles: { admin: "Admin", member: "Member" },
    teamRoles: { lead: "Team Lead", member: "Member" },
    button: "Accept invitation",
    expiry: "This invitation expires in 7 days.",
    ignore: "If you weren't expecting this, you can ignore this email.",
  },
  fr: {
    subject: (w) => `Vous êtes invité à rejoindre ${w} sur NoteSpark`,
    preheader: (i, w) => `${i} vous invite à réfléchir ensemble dans ${w}.`,
    heading: (w) => `Rejoignez ${w} sur NoteSpark`,
    greeting: "Bonjour,",
    intro: (i, w) =>
      `${i} vous invite à rejoindre l’espace de travail ${w} sur NoteSpark, où votre équipe transforme ses notes en prochaines étapes claires.`,
    labels: {
      workspace: `Espace de travail${NBSP}:`,
      invitedBy: `Invité par${NBSP}:`,
      role: `Votre rôle${NBSP}:`,
      team: `Équipe${NBSP}:`,
    },
    roles: { admin: "Administrateur", member: "Membre" },
    teamRoles: { lead: "Responsable d’équipe", member: "Membre" },
    button: "Accepter l’invitation",
    expiry: "Cette invitation expire dans 7 jours.",
    ignore: "Si vous ne vous attendiez pas à cette invitation, vous pouvez ignorer cet e-mail.",
  },
  ar: {
    subject: (w) => `أنت مدعو للانضمام إلى ${w} على NoteSpark`,
    preheader: (i, w) => `دعاك ${i} للتفكير معًا في ${w}.`,
    heading: (w) => `انضم إلى ${w} على NoteSpark`,
    greeting: "مرحبًا،",
    intro: (i, w) =>
      `دعاك ${i} للانضمام إلى مساحة العمل ${w} على NoteSpark، حيث يحوّل فريقك الملاحظات إلى خطوات تالية واضحة.`,
    labels: { workspace: "مساحة العمل:", invitedBy: "الدعوة من:", role: "دورك:", team: "الفريق:" },
    roles: { admin: "مسؤول", member: "عضو" },
    teamRoles: { lead: "قائد الفريق", member: "عضو" },
    button: "قبول الدعوة",
    expiry: "تنتهي صلاحية هذه الدعوة خلال 7 أيام.",
    ignore: "إذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.",
  },
};

// Every value (inviter, workspace and team names) is escaped by the layout.
export function invitationEmail(language: Language, details: InvitationEmailDetails, link: string): RenderedEmail {
  const lang = language in invitationCopy ? language : "en";
  const copy = invitationCopy[lang];
  const { inviterName, workspaceName, workspaceRole, team } = details;
  const items = [
    { label: copy.labels.workspace, value: workspaceName },
    { label: copy.labels.invitedBy, value: inviterName },
    { label: copy.labels.role, value: copy.roles[workspaceRole] },
  ];
  if (team) items.push({ label: copy.labels.team, value: `${team.name} · ${copy.teamRoles[team.role]}` });
  return renderEmail({
    language: lang,
    subject: copy.subject(workspaceName),
    preheader: copy.preheader(inviterName, workspaceName),
    heading: copy.heading(workspaceName),
    greeting: copy.greeting,
    blocks: [
      { type: "paragraph", text: copy.intro(inviterName, workspaceName) },
      { type: "details", items },
    ],
    button: { label: copy.button, url: link },
    linkFallback: linkFallback[lang],
    notes: [copy.expiry],
    footer: [copy.ignore, tagline[lang]],
  });
}

// Every template, for the preview script and tests.
export const emailTemplates = {
  verification: verificationEmail,
  welcome: welcomeEmail,
  passwordReset: passwordResetEmail,
  passwordChanged: passwordChangedEmail,
  passwordUpdated: passwordUpdatedEmail,
  accountDeleted: accountDeletedEmail,
} as const;
