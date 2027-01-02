import { foldText } from "./searchText";
import { withoutTemplateHeadings } from "./noteHeadings";
import { MAX_SUGGESTED_TAGS } from "../types/tagTypes";
import { tagNameSchema } from "../validators/tagValidator";

// NoteSpark's own rules for suggesting tags: no AI and no network. They compare words, not meaning.
// Pure functions (no database). See backend/TAGS.md (Suggestions).

// Fewer words than this (template headings don't count): nothing to suggest, and no AI is called.
// The app uses the same rule (frontend/src/notes/tagSuggestions.ts).
export const MIN_WORDS_FOR_TAGS = 5;

const LINKS = /\b(?:https?:\/\/|www\.)\S+|\S+@\S+/giu;
const WORD = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;
const wordsOf = (text: string) => text.replace(LINKS, " \n ").match(WORD) ?? [];

export const tooShortForTags = (rawContent: string) =>
  wordsOf(withoutTemplateHeadings(rawContent)).filter((word) => /\p{L}/u.test(word)).length < MIN_WORDS_FOR_TAGS;

// ---------------------------------------------------------------------------
// Comparing words: capitals, accents, the Arabic article and simple plurals don't count.

const ARTICLE = /^(?:وال|بال|فال|كال|لل|ال)(?=\p{L}{3})/u;

// Every form a word is compared with. Two words are the same when they share one.
function forms(word: string): Set<string> {
  const folded = foldText(word);
  const out = new Set([folded]);
  if (/\p{Script=Arabic}/u.test(folded)) {
    const bare = folded.replace(ARTICLE, "");
    out.add(bare);
    if (/^\p{L}{3,}ات$/u.test(bare)) {
      out.add(bare.slice(0, -2));
      out.add(`${bare.slice(0, -2)}ه`);
    }
    return out;
  }
  if (folded.length < 4 || /(?:ss|us|is)$/.test(folded)) return out;
  if (folded.endsWith("ies") && folded.length > 4) out.add(`${folded.slice(0, -3)}y`);
  if (/(?:s|x|z|ch|sh)es$/.test(folded)) out.add(folded.slice(0, -2));
  if (folded.endsWith("s") || /(?:eau|eu)x$/.test(folded)) out.add(folded.slice(0, -1));
  return out;
}
const sameWord = (a: Set<string>, b: Set<string>) => [...a].some((form) => b.has(form));

// "C++", "C#", "IT" or an emoji: letters alone would match too much, so it must be written exactly so.
const isSymbolic = (name: string) => Array.from(name.replace(/[^\p{L}\p{N}]/gu, "")).length <= 2 || /[+#]/.test(name);
const keyOf = (name: string) => foldText(name.normalize("NFC")).replace(/\s+/g, " ").trim();

export function sameTagName(a: string, b: string): boolean {
  if (keyOf(a) === keyOf(b)) return true;
  if (isSymbolic(a) || isSymbolic(b)) return false;
  const [left, right] = [wordsOf(a).map(forms), wordsOf(b).map(forms)];
  return left.length > 0 && left.length === right.length && left.every((word, i) => sameWord(word, right[i]));
}

type Words = Set<string>[];

function occurrences(name: string, text: string, words: Words): number {
  if (isSymbolic(name)) {
    const exact = name.normalize("NFC").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return (text.normalize("NFC").match(new RegExp(`(?<![\\p{L}\\p{N}'’])${exact}(?![\\p{L}\\p{M}\\p{N}'’+#])`, "gu")) ?? []).length;
  }
  const wanted = wordsOf(name).map(forms);
  if (!wanted.length) return 0;
  let count = 0;
  for (let i = 0; i + wanted.length <= words.length; i += 1) if (wanted.every((word, j) => sameWord(word, words[i + j]))) count += 1;
  return count;
}

// The person's tags that are written in the note, best first: in the title, then the most often.
export function matchTags<T extends { name: string }>(tags: T[], title: string, rawContent: string): T[] {
  const body = withoutTemplateHeadings(rawContent).replace(LINKS, " \n ");
  const [titleWords, bodyWords] = [wordsOf(title).map(forms), wordsOf(body).map(forms)];
  return tags
    .map((tag) => ({ tag, score: (occurrences(tag.name, title, titleWords) ? 5 : 0) + Math.min(5, occurrences(tag.name, body, bodyWords)) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score || a.tag.name.localeCompare(b.tag.name))
    .map(({ tag }) => tag);
}

// ---------------------------------------------------------------------------
// New tags

// Common words, and the words notes are made of (days, months, "meeting", "send"): never a tag.
const COMMON = new Set(
  `
  about above across after again against almost along already also although always among another around because become been
  before began behind being below best better between both bring call came check could create days didn does doesn doing done
  down during each either else enough even ever every everyone everything example finish first following from full gave give
  given goes going good great have having hello help here however important into isn item items just keep know last later least
  less like line list little long look made main make making many maybe mean meet meeting might more most much must near need
  needs never next nobody note notes nothing often only open other others over page part people perhaps person place plan please
  point points possible prepare question questions quite rather really review said same second seems send several shall share
  should show shown since some someone something soon start started still such sure take taken talk task tasks tell than thank
  thanks that their them then there these they thing things think this those though three through time times today together
  tomorrow toward under unless until update upon used useful using very wait want wants wasn week weeks well went were what
  when where whether which while whole whose will with within without work works would write year years yesterday your yours
  monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october
  november december morning afternoon evening night minutes hours hour month months topic summary agenda launch
  team teams lecture lectures class classes course chapter kickoff session study

  ainsi alors après aucun aussi autre autres avant avec avoir beaucoup besoin bien bonjour cela celle celui ceux chaque chez chose
  choses comme comment créer dans demain depuis dernier dernière derrière deux devant devoir devons doit doivent donc elle elles
  encore ensemble entre envoyer être exemple faire fait faut finir fois font grand grande heure heures hier ici importante
  jamais jour jours jusque leur leurs lors lorsque lui mais merci mettre mieux minute moins mois même mêmes nous notre nos
  nouveau nouvelle nouveaux parce parfois partie pendant peut peuvent personne personnes petit petite plus plusieurs pour pourquoi
  pouvoir premier première prendre préparer presque prochain prochaine puis quand quel quelle quelles quels quelque quelques qui quoi
  réunion rien sans sera seront ses seulement soir sommes sont sous souvent sujet sur tâche tâches tard tellement temps toujours
  tous tout toute toutes très trois trop vers voici voilà voir vont votre vous vraiment écrire était étaient aujourd question
  semaine semaines année années lundi mardi mercredi jeudi vendredi samedi dimanche janvier février mars avril juin juillet août
  septembre octobre novembre décembre lançons
  équipe équipes cours chapitre séance

  هذا هذه ذلك تلك هؤلاء الذي التي الذين التى على إلى عن في من مع كان كانت كانوا يكون تكون هو هي هم نحن أنا أنت أنتم كل بعض
  غير بعد قبل عند عندما حيث لأن لكن لكي أيضا أيضًا جدا جدًا فقط منذ حتى بين تحت فوق أمام خلف خلال حول دون كما مثل ماذا لماذا
  كيف متى أين هل لقد قد سوف ليس ليست لا ما لم لن إذا إن أن أو ثم بل اليوم غدا غدًا أمس الآن يوم أيام أسبوع أسابيع شهر أشهر سنة
  سنوات ساعة ساعات دقيقة وقت مرة أول أولى ثاني ثانية آخر أخرى جديد جديدة كبير صغير مهم مهمة مهام يجب ينبغي يمكن علينا سنقوم
  سأقوم المطلوب اجتماع ملاحظة ملاحظات سؤال أسئلة نقطة نقاط موضوع مثال شيء أشياء شخص أشخاص كتابة إرسال مراجعة إعداد
  الاثنين الإثنين الثلاثاء الأربعاء الخميس الجمعة السبت الأحد يناير فبراير مارس أبريل مايو يونيو يوليو أغسطس سبتمبر أكتوبر
  نوفمبر ديسمبر صباحا مساء هناك هنا لدينا لديه لديها عليه عليها فيه فيها منه منها به بها له لها نطلق سوى أكثر أقل
  فريق محاضرة درس جلسة فصل
  `
    .split(/\s+/)
    .filter(Boolean)
    .flatMap((word) => [foldText(word), foldText(word).replace(ARTICLE, "")]),
);
const isCommon = (word: string) => [...forms(word)].some((form) => COMMON.has(form));

// As shown: without the Arabic article and vowel marks, and with a capital when it has none.
function display(word: string): string {
  if (/\p{Script=Arabic}/u.test(word)) return word.replace(/\p{M}/gu, "").replace(ARTICLE, "");
  return word === word.toLowerCase() ? word.charAt(0).toUpperCase() + word.slice(1) : word;
}

// The note's main words: in the title, or written at least twice.
export function keywordTags(title: string, rawContent: string): string[] {
  const found: { forms: Set<string>; name: string; score: number; at: number }[] = [];
  const add = (word: string, points: number) => {
    const arabic = /\p{Script=Arabic}/u.test(word);
    const bare = arabic ? display(word) : word;
    if (!/^[\p{L}\p{M}]+$/u.test(word) || Array.from(bare).length < (arabic ? 3 : 4) || isCommon(word)) return;
    const mine = forms(word);
    const known = found.find((entry) => sameWord(entry.forms, mine));
    if (known) known.score += points;
    else found.push({ forms: mine, name: display(word), score: points, at: found.length });
  };
  for (const word of wordsOf(title)) add(word, 2);
  for (const word of wordsOf(withoutTemplateHeadings(rawContent))) add(word, 1);
  return found
    .filter(({ score }) => score >= 2)
    .sort((a, b) => b.score - a.score || a.at - b.at)
    .flatMap(({ name }) => cleanTagName(name) ?? []);
}

// A name from outside (the external AI) is untrusted: a short plain name, or null. Letters, digits
// and the signs of names like "R&D", "Next.js", "C++" or "l'été"; no links, markup or sentences.
const PLAIN_NAME = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .&+#'’_-]*$/u;
const MAX_NAME_WORDS = 3;

export function cleanTagName(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 200) return null;
  const parsed = tagNameSchema.safeParse(value.normalize("NFC").replace(/^\s*#+/, ""));
  if (!parsed.success) return null;
  const name = parsed.data;
  if (!PLAIN_NAME.test(name) || !/\p{L}/u.test(name) || /\bwww\./i.test(name)) return null;
  return name.split(" ").length <= MAX_NAME_WORDS ? name : null;
}

// Only the first few valid, different names of an answer count; anything else in it is ignored.
export function cleanTagNames(values: unknown): string[] {
  const names: string[] = [];
  for (const value of Array.isArray(values) ? values.slice(0, 50) : []) {
    const name = cleanTagName(value);
    if (name && !names.some((other) => sameTagName(other, name))) names.push(name);
    if (names.length >= MAX_SUGGESTED_TAGS) break;
  }
  return names;
}
