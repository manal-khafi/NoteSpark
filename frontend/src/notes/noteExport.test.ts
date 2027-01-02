import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { strFromU8, unzipSync } from "fflate";
import type { NoteDetail } from "../types/noteTypes.ts";
import { TASK_REPEAT_LABELS, type NoteTask } from "../types/taskTypes.ts";
import { buildNoteExport, directionOf, directionRuns, printable, safeFileName } from "./noteExport.ts";
import { wordFile } from "./noteWord.ts";
import { openPrint, pageMargin } from "./printPage.ts";

const LANGUAGES = ["en", "fr", "ar"] as const;
type Language = (typeof LANGUAGES)[number];
const catalogs = Object.fromEntries(
  LANGUAGES.map((l) => [l, JSON.parse(readFileSync(new URL(`../locales/${l}.json`, import.meta.url), "utf8")) as Record<string, string>]),
);
const words = (language: Language) => ({
  language,
  // Unlike the app's t(), a missing key fails the test.
  t: (key: string, values: Record<string, string | number> = {}) => {
    assert.ok(key in catalogs[language], `missing in ${language}: ${key}`);
    return catalogs[language][key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name]));
  },
  date: (value: string) => value,
  noteType: "Team Meeting",
  person: (name: string) => name,
  columns: { todo: "To do", doing: "Doing", done: "Done" },
  priorities: { high: "High priority", medium: "Medium priority", low: "Low priority" },
  repeats: TASK_REPEAT_LABELS,
});
const items = (...list: string[]) => list.map((content, position) => ({ id: position + 1, content, position }));
const note = (changes: Partial<NoteDetail> = {}) =>
  ({
    id: 1, title: "Plan", noteType: "team_meeting", visibility: "private", team: null, author: { id: 1, name: "Zoé Martin" },
    isPinned: false, isArchived: false, rawContent: "", bullets: [], takeaways: [], noteDate: "2027-01-02", tags: [],
    createdAt: "", updatedAt: "", permissions: { edit: true, delete: true, changeVisibility: true }, ...changes,
  }) as NoteDetail;
const task = (changes: Partial<NoteTask> = {}) => ({ id: 1, title: "Write it", column: "todo", dueDate: null, priority: null, repeat: null, assignee: null, checklist: [], ...changes }) as NoteTask;

const wordParts = async (n: NoteDetail, tasks: NoteTask[] = [], language: Language = "en") => {
  const zip = unzipSync(new Uint8Array(await (await wordFile(buildNoteExport(n, tasks, words(language)))).arrayBuffer()));
  const xml = strFromU8(zip["word/document.xml"]);
  return { xml, paragraphs: xml.match(/<w:p>.*?<\/w:p>/gs) ?? [] };
};
const textOf = (xml: string) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");

test("file names keep accents, Arabic and emojis, and lose what a system refuses", () => {
  assert.equal(safeFileName("Réunion d’équipe : été"), "Réunion d’équipe été");
  assert.equal(safeFileName("اجتماع الفريق / يناير"), "اجتماع الفريق يناير");
  assert.equal(safeFileName("Launch 🚀"), "Launch 🚀");
  assert.equal(safeFileName('a<b>c:d"e/f\\g|h?i*j'), "a b c d e f g h i j");
  assert.equal(safeFileName("../../etc/passwd"), "etc passwd");
  assert.equal(safeFileName("  .hidden. . "), "hidden");
  assert.equal(safeFileName("line\nbreak\ttab\u0000"), "line break tab");
  // Right-to-left marks can make "gpj.exe" look like "exe.jpg".
  assert.equal(safeFileName("photo\u202Egpj.exe"), "photo gpj.exe");
  for (const name of ["CON", "nul", "com1", "LPT9", "con.notes", "aux ."]) assert.match(safeFileName(name), /^_/, name);
  assert.equal(safeFileName("Concert"), "Concert");
  for (const name of ["", "???", "...", "\u200F", "///"]) assert.equal(safeFileName(name), "NoteSpark");
  for (const letter of ["a", "ب", "🚀", "日"]) {
    const long = safeFileName(letter.repeat(200));
    assert.ok([...long].length <= 100 && new TextEncoder().encode(`${long}.docx`).length <= 255);
    assert.equal(printable(long), long, "never half an emoji");
  }
});

test("each line gets the direction of its first letter", () => {
  assert.equal(directionOf("القرارات: launch", "ltr"), "rtl");
  assert.equal(directionOf("« Décisions » : القرار", "rtl"), "ltr");
  assert.equal(directionOf("1. المهام", "ltr"), "rtl");
  assert.equal(directionOf("2026 - 12", "rtl"), "rtl");
  assert.equal(directionOf("", "ltr"), "ltr");
});

test("mixed lines are cut into runs that lose nothing", () => {
  assert.deepEqual(directionRuns("نستخدم Next.js 16 في المشروع.", "rtl"), [
    { text: "نستخدم ", direction: "rtl" },
    { text: "Next.js 16", direction: "ltr" },
    { text: " في المشروع.", direction: "rtl" },
  ]);
  assert.deepEqual(directionRuns("يوم 12/01 (الاثنين)", "rtl"), [{ text: "يوم 12/01 (الاثنين)", direction: "rtl" }]);
  assert.deepEqual(directionRuns("Réunion : été 2027 !", "ltr"), [{ text: "Réunion : été 2027 !", direction: "ltr" }]);
  for (const text of ["", "a ب 1 c، د!", "🚀 مُحَمَّد & Zoé\t<b>", "٢٠٢٧ test"])
    for (const direction of ["ltr", "rtl"] as const) assert.equal(directionRuns(text, direction).map((r) => r.text).join(""), text);
});

test("the export has the note's parts in order, in the three languages, and leaves empty ones out", () => {
  const full = note({ rawContent: "one\n\ntwo", bullets: items("b"), takeaways: items("k"), tags: [{ id: 1, name: "x" }, { id: 2, name: "y" }] as NoteDetail["tags"] });
  const tasks = [task({ column: "doing", priority: "high", repeat: "monthly", checklist: [{ id: 1, title: "Book", done: true }, { id: 2, title: "<b>حجز</b>", done: false }], dueDate: "2027-02-01", assignee: { id: 2, name: "Sara", deactivated: false } }), task()];
  for (const language of LANGUAGES) {
    const made = buildNoteExport(full, tasks, words(language));
    const word = catalogs[language];
    assert.deepEqual(made.sections.map((s) => s.heading), [word.Notes, word["Bullet points"], word["Key takeaways"], word.Tasks]);
    assert.equal(made.direction, language === "ar" ? "rtl" : "ltr");
    assert.equal(made.details.length, 4);
    const section = made.sections[3];
    assert.ok(section.kind === "tasks" && section.limit === "");
    assert.equal(section.tasks[0].details.length, 5);
    assert.equal(section.tasks[0].details[1], word["High priority"]);
    assert.equal(section.tasks[0].details[3], word["Repeats monthly"]);
    assert.ok(section.tasks[0].details[4].includes("Sara"));
    assert.deepEqual(section.tasks.map((t) => t.subtasks), [[{ text: "Book", direction: "ltr", done: true }, { text: "<b>حجز</b>", direction: "ltr", done: false }], []]);
    assert.deepEqual(section.tasks[1].details, [word["To do"], word.Unassigned]);
    assert.deepEqual(buildNoteExport(note({ rawContent: " \n " }), [], words(language)).sections, []);
    const many = buildNoteExport(note(), Array.from({ length: 200 }, () => task()), words(language)).sections[0];
    assert.ok(many.kind === "tasks" && many.limit.includes("200"));
  }
});

test("Word: Arabic paragraphs, bullets and runs are right to left, also in the English app", async () => {
  const { paragraphs } = await wordParts(
    note({ title: "خطة", rawContent: "القرارات: نطلق Next.js يوم الاثنين.\nDécisions : on lance lundi\n2027", bullets: items("نقطة", "point été") }),
    [task({ title: "اكتب التقرير" }), task({ title: "Ship", priority: "low", checklist: [{ id: 1, title: "احجز القاعة", done: false }, { id: 2, title: "Call <Sara>", done: true }] })],
  );
  const find = (text: string) => paragraphs.find((p) => textOf(p) === text) ?? assert.fail(text);
  const isRtl = (p: string) => /<w:bidi\/>/.test(p);
  for (const text of ["خطة", "القرارات: نطلق Next.js يوم الاثنين.", "2027", "نقطة", "اكتب التقرير"]) assert.ok(isRtl(find(text)), text);
  for (const text of ["Décisions : on lance lundi", "point été", "Bullet points", "To do · Unassigned", "To do · Low priority · Unassigned"]) assert.ok(!isRtl(find(text)), text);
  assert.ok(isRtl(find("☐ احجز القاعة")) && !isRtl(find("☑ Call &lt;Sara&gt;")), "subtasks follow their own text");
  assert.match(find("☐ احجز القاعة"), /<w:jc w:val="right"\/>/, "beside its English title");
  // In the Arabic app, the Arabic details of an English task: on the left, which Word calls "right" here.
  const arabic = (await wordParts(note(), [task({ title: "Ship" })], "ar")).paragraphs.at(-1)!;
  assert.ok(isRtl(arabic) && /<w:jc w:val="right"\/>/.test(arabic), arabic);
  const mixed = find("القرارات: نطلق Next.js يوم الاثنين.").match(/<w:r>.*?<\/w:r>/gs)!;
  assert.deepEqual(mixed.map((r) => [textOf(r), /<w:rtl\/>/.test(r)]), [["القرارات: نطلق ", true], ["Next.js", false], [" يوم الاثنين.", true]]);
  assert.match(find("نقطة"), /<w:numPr>/);
  assert.match(find("To do · Unassigned"), /<w:jc w:val="right"\/>/, "under its Arabic title");
});

test("Word: markup stays text, and characters that would break the file are removed", async () => {
  const { xml, paragraphs } = await wordParts(note({ title: "<b>&\u0001", rawContent: "a\u0000\u000Bb \uD83D c\uFFFF <w:p>\r\nnext 🚀", bullets: items("one\ntwo") }));
  assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(xml));
  assert.equal(textOf(paragraphs[0]!), "&lt;b&gt;&amp;");
  assert.ok(xml.includes("🚀") && paragraphs.some((p) => textOf(p) === "ab  c &lt;w:p&gt;"));
  assert.match(paragraphs.find((p) => textOf(p) === "onetwo")!, /<w:br\/>/);
});

test("Word: the longest note is made", async () => {
  const long = note({ rawContent: "كلمة word\n".repeat(10_000).slice(0, 100_000), bullets: items(...Array.from({ length: 200 }, (_, i) => `b${i}`)) });
  assert.ok((await wordParts(long)).paragraphs.length > 9_000);
});

const fakeWindow = (print: ((win: EventTarget) => void) | undefined) => {
  const win = new EventTarget();
  return Object.assign(win, print ? { print: () => print(win) } : {}) as unknown as Window;
};
test("printing says whether the print window opened", async () => {
  assert.equal(await openPrint(fakeWindow(undefined), 20), false, "no print()");
  assert.equal(await openPrint(fakeWindow(() => undefined), 20), false, "a print() that does nothing");
  assert.equal(await openPrint(fakeWindow(() => { throw new Error("blocked"); }), 20), false);
  assert.equal(await openPrint(fakeWindow((win) => win.dispatchEvent(new Event("beforeprint"))), 20), true);
  assert.equal(await openPrint(fakeWindow((win) => void setTimeout(() => win.dispatchEvent(new Event("beforeprint")), 5)), 200), true);
  const media = new EventTarget();
  const safari = Object.assign(fakeWindow(() => void media.dispatchEvent(new Event("change"))), { matchMedia: () => media as MediaQueryList });
  assert.equal(await openPrint(safari, 20), true, "only the print media query changes");
  assert.equal(pageMargin("Apple Computer, Inc."), "18mm");
  assert.equal(pageMargin("Google Inc."), "0");
});
