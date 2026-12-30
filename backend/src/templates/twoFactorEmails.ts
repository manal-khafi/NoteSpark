import type { Language } from "@prisma/client";
import { renderEmail, type EmailBlock, type RenderedEmail } from "./emailLayout";
import { greeting, linkFallback, tagline } from "./emailTemplates";

// Two-factor authentication emails, in English, French and Arabic. {date} is when a reset can
// finish. The url is the app, or the link that starts or cancels a reset.

export type TwoFactorEmailKind =
  | "enabled"
  | "disabled"
  | "recoveryCodeUsed"
  | "recoveryCodesReplaced"
  | "resetRequested"
  | "resetStarted"
  | "resetReminder"
  | "resetFinalReminder";

type Copy = { subject: string; intro: string; more?: string; tip: string; button: string };

const tipTitle: Record<Language, string> = { en: "Wasn't you?", fr: "Ce n’était pas vous\u00a0?", ar: "لم تكن أنت؟" };
const reason: Record<Language, string> = {
  en: "You're receiving this email because it's about the security of your NoteSpark account.",
  fr: "Vous recevez cet e-mail parce qu’il concerne la sécurité de votre compte NoteSpark.",
  ar: "تصلك هذه الرسالة لأنها تتعلق بأمان حسابك على NoteSpark.",
};

const copies: Record<Language, Record<TwoFactorEmailKind, Copy>> = {
  en: {
    enabled: {
      subject: "Two-factor authentication is on",
      intro: "Logging in to NoteSpark now also needs a code from your authenticator app. Your other devices were logged out.",
      more: "Keep your recovery codes somewhere safe, away from your phone.",
      tip: "Someone who can log in to your account did this. Reset your password, then log in and ask for a two-factor reset.",
      button: "Open NoteSpark",
    },
    disabled: {
      subject: "Two-factor authentication is off",
      intro: "Logging in to NoteSpark no longer needs a code. Your other devices were logged out.",
      more: "You can turn it on again in Settings, under Account.",
      tip: "Log in, change your password and turn two-factor authentication on again.",
      button: "Open NoteSpark",
    },
    recoveryCodeUsed: {
      subject: "A recovery code was used",
      intro: "One of your NoteSpark recovery codes was just used. It won't work again.",
      more: "If you're running low, create new ones in Settings, under Account.",
      tip: "Someone has your recovery codes. Change your password and create new codes.",
      button: "Open NoteSpark",
    },
    recoveryCodesReplaced: {
      subject: "You have new recovery codes",
      intro: "New recovery codes were created for your NoteSpark account. The old ones no longer work.",
      tip: "Change your password, then create new codes again.",
      button: "Open NoteSpark",
    },
    resetRequested: {
      subject: "Reset two-factor authentication?",
      intro: "Someone logged in with your password or Google account and said they lost their authenticator app and recovery codes.",
      more: "If it was you, open this link to start a 7-day wait. After it, you can log in without a code. The link works once, for 1 hour.",
      tip: "Don't open the link: nothing changes without it. Someone may know your password, so change it.",
      button: "Start the 7-day wait",
    },
    resetStarted: {
      subject: "Your two-factor reset has started",
      intro: "Two-factor authentication can be turned off at your next login after {date}.",
      more: "We'll remind you twice before then. Logging in with a code also cancels the reset.",
      tip: "Cancel the reset now, then change your NoteSpark password and your email password.",
      button: "Cancel the reset",
    },
    resetReminder: {
      subject: "Reminder: your two-factor reset is running",
      intro: "Two-factor authentication can be turned off at your next login after {date}.",
      more: "If you asked for this, there's nothing to do.",
      tip: "Cancel the reset now, then change your NoteSpark password and your email password.",
      button: "Cancel the reset",
    },
    resetFinalReminder: {
      subject: "Last reminder: two-factor authentication can be turned off tomorrow",
      intro: "This is the last reminder. Two-factor authentication can be turned off at your next login after {date}.",
      more: "If you asked for this, log in after that time to finish.",
      tip: "Cancel the reset now, then change your NoteSpark password and your email password.",
      button: "Cancel the reset",
    },
  },
  fr: {
    enabled: {
      subject: "La double authentification est activée",
      intro: "La connexion à NoteSpark demande désormais aussi un code de votre application d’authentification. Vos autres appareils ont été déconnectés.",
      more: "Gardez vos codes de récupération en lieu sûr, ailleurs que sur votre téléphone.",
      tip: "Une personne qui peut se connecter à votre compte l’a fait. Réinitialisez votre mot de passe, puis connectez-vous et demandez une réinitialisation de la double authentification.",
      button: "Ouvrir NoteSpark",
    },
    disabled: {
      subject: "La double authentification est désactivée",
      intro: "La connexion à NoteSpark ne demande plus de code. Vos autres appareils ont été déconnectés.",
      more: "Vous pouvez la réactiver dans les paramètres, sous Compte.",
      tip: "Connectez-vous, changez votre mot de passe et réactivez la double authentification.",
      button: "Ouvrir NoteSpark",
    },
    recoveryCodeUsed: {
      subject: "Un code de récupération a été utilisé",
      intro: "L’un de vos codes de récupération NoteSpark vient d’être utilisé. Il ne fonctionnera plus.",
      more: "S’il vous en reste peu, créez-en de nouveaux dans les paramètres, sous Compte.",
      tip: "Quelqu’un a vos codes de récupération. Changez votre mot de passe et créez de nouveaux codes.",
      button: "Ouvrir NoteSpark",
    },
    recoveryCodesReplaced: {
      subject: "Vous avez de nouveaux codes de récupération",
      intro: "De nouveaux codes de récupération ont été créés pour votre compte NoteSpark. Les anciens ne fonctionnent plus.",
      tip: "Changez votre mot de passe, puis créez à nouveau des codes.",
      button: "Ouvrir NoteSpark",
    },
    resetRequested: {
      subject: "Réinitialiser la double authentification\u00a0?",
      intro: "Une personne s’est connectée avec votre mot de passe ou votre compte Google et a indiqué avoir perdu son application d’authentification et ses codes de récupération.",
      more: "Si c’était vous, ouvrez ce lien pour lancer une attente de 7 jours. Ensuite, vous pourrez vous connecter sans code. Le lien fonctionne une seule fois, pendant 1 heure.",
      tip: "N’ouvrez pas le lien\u00a0: sans lui, rien ne change. Quelqu’un connaît peut-être votre mot de passe, changez-le.",
      button: "Lancer l’attente de 7 jours",
    },
    resetStarted: {
      subject: "La réinitialisation de la double authentification a commencé",
      intro: "La double authentification pourra être désactivée à votre prochaine connexion après le {date}.",
      more: "Nous vous le rappellerons deux fois d’ici là. Une connexion avec un code annule aussi la réinitialisation.",
      tip: "Annulez la réinitialisation maintenant, puis changez votre mot de passe NoteSpark et celui de votre messagerie.",
      button: "Annuler la réinitialisation",
    },
    resetReminder: {
      subject: "Rappel\u00a0: une réinitialisation de la double authentification est en cours",
      intro: "La double authentification pourra être désactivée à votre prochaine connexion après le {date}.",
      more: "Si vous l’avez demandé, vous n’avez rien à faire.",
      tip: "Annulez la réinitialisation maintenant, puis changez votre mot de passe NoteSpark et celui de votre messagerie.",
      button: "Annuler la réinitialisation",
    },
    resetFinalReminder: {
      subject: "Dernier rappel\u00a0: la double authentification pourra être désactivée demain",
      intro: "Ceci est le dernier rappel. La double authentification pourra être désactivée à votre prochaine connexion après le {date}.",
      more: "Si vous l’avez demandé, connectez-vous après cette date pour terminer.",
      tip: "Annulez la réinitialisation maintenant, puis changez votre mot de passe NoteSpark et celui de votre messagerie.",
      button: "Annuler la réinitialisation",
    },
  },
  ar: {
    enabled: {
      subject: "تم تفعيل المصادقة الثنائية",
      intro: "أصبح تسجيل الدخول إلى NoteSpark يتطلب أيضًا رمزًا من تطبيق المصادقة. وتم تسجيل خروجك من أجهزتك الأخرى.",
      more: "احفظ رموز الاسترداد في مكان آمن بعيدًا عن هاتفك.",
      tip: "فعل ذلك شخص يمكنه الدخول إلى حسابك. أعد تعيين كلمة مرورك، ثم سجّل الدخول واطلب إعادة ضبط المصادقة الثنائية.",
      button: "فتح NoteSpark",
    },
    disabled: {
      subject: "تم إيقاف المصادقة الثنائية",
      intro: "لم يعد تسجيل الدخول إلى NoteSpark يتطلب رمزًا. وتم تسجيل خروجك من أجهزتك الأخرى.",
      more: "يمكنك تفعيلها مجددًا من الإعدادات، ضمن الحساب.",
      tip: "سجّل الدخول وغيّر كلمة مرورك وفعّل المصادقة الثنائية من جديد.",
      button: "فتح NoteSpark",
    },
    recoveryCodeUsed: {
      subject: "تم استخدام رمز استرداد",
      intro: "استُخدم للتو أحد رموز الاسترداد الخاصة بك على NoteSpark. ولن يعمل مرة أخرى.",
      more: "إن بقي لديك القليل منها، فأنشئ رموزًا جديدة من الإعدادات، ضمن الحساب.",
      tip: "لدى شخص ما رموز الاسترداد الخاصة بك. غيّر كلمة مرورك وأنشئ رموزًا جديدة.",
      button: "فتح NoteSpark",
    },
    recoveryCodesReplaced: {
      subject: "لديك رموز استرداد جديدة",
      intro: "أُنشئت رموز استرداد جديدة لحسابك على NoteSpark. ولم تعد الرموز القديمة تعمل.",
      tip: "غيّر كلمة مرورك، ثم أنشئ رموزًا جديدة مرة أخرى.",
      button: "فتح NoteSpark",
    },
    resetRequested: {
      subject: "هل تريد إعادة ضبط المصادقة الثنائية؟",
      intro: "سجّل شخص الدخول بكلمة مرورك أو بحسابك على Google وقال إنه فقد تطبيق المصادقة ورموز الاسترداد.",
      more: "إن كنت أنت، فافتح هذا الرابط لبدء انتظار مدته 7 أيام. بعدها يمكنك تسجيل الدخول دون رمز. يعمل الرابط مرة واحدة ولمدة ساعة.",
      tip: "لا تفتح الرابط: لن يتغير شيء بدونه. قد يعرف شخص ما كلمة مرورك، فغيّرها.",
      button: "بدء انتظار 7 أيام",
    },
    resetStarted: {
      subject: "بدأت إعادة ضبط المصادقة الثنائية",
      intro: "يمكن إيقاف المصادقة الثنائية عند تسجيل دخولك التالي بعد {date}.",
      more: "سنذكّرك مرتين قبل ذلك. كما أن تسجيل الدخول برمز يلغي إعادة الضبط.",
      tip: "ألغِ إعادة الضبط الآن، ثم غيّر كلمة مرورك على NoteSpark وكلمة مرور بريدك الإلكتروني.",
      button: "إلغاء إعادة الضبط",
    },
    resetReminder: {
      subject: "تذكير: إعادة ضبط المصادقة الثنائية جارية",
      intro: "يمكن إيقاف المصادقة الثنائية عند تسجيل دخولك التالي بعد {date}.",
      more: "إن كنت قد طلبت ذلك، فلا يلزمك فعل شيء.",
      tip: "ألغِ إعادة الضبط الآن، ثم غيّر كلمة مرورك على NoteSpark وكلمة مرور بريدك الإلكتروني.",
      button: "إلغاء إعادة الضبط",
    },
    resetFinalReminder: {
      subject: "آخر تذكير: يمكن إيقاف المصادقة الثنائية غدًا",
      intro: "هذا آخر تذكير. يمكن إيقاف المصادقة الثنائية عند تسجيل دخولك التالي بعد {date}.",
      more: "إن كنت قد طلبت ذلك، فسجّل الدخول بعد هذا الموعد لإتمامه.",
      tip: "ألغِ إعادة الضبط الآن، ثم غيّر كلمة مرورك على NoteSpark وكلمة مرور بريدك الإلكتروني.",
      button: "إلغاء إعادة الضبط",
    },
  },
};

// The server doesn't know the reader's time zone, so the email says UTC.
const formatDate = (date: Date, language: Language) =>
  `${new Intl.DateTimeFormat(language, { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }).format(date)} (UTC)`;

type Template = (language: Language, firstName: string, url: string, date?: Date) => RenderedEmail;

const template =
  (kind: TwoFactorEmailKind): Template =>
  (language, firstName, url, date = new Date()) => {
    const lang = language in copies ? language : "en";
    const copy = copies[lang][kind];
    const intro = copy.intro.replace("{date}", formatDate(date, lang));
    const blocks: EmailBlock[] = [
      { type: "paragraph", text: intro },
      ...(copy.more ? [{ type: "paragraph", text: copy.more } as const] : []),
      { type: "tip", title: tipTitle[lang], text: copy.tip },
    ];
    return renderEmail({
      language: lang,
      subject: copy.subject,
      preheader: intro,
      heading: copy.subject,
      greeting: greeting[lang](firstName),
      blocks,
      button: { label: copy.button, url },
      linkFallback: linkFallback[lang],
      footer: [reason[lang], tagline[lang]],
    });
  };

export const twoFactorEmails = Object.fromEntries(
  (Object.keys(copies.en) as TwoFactorEmailKind[]).map((kind) => [kind, template(kind)]),
) as Record<TwoFactorEmailKind, Template>;
