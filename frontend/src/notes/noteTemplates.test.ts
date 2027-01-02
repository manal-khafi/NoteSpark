import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { TEMPLATES, TEMPLATE_LANGUAGES, applyTemplate, baseOf, canUndo, onlyHeadings, templateText, type Applied, type NoteText } from "./noteTemplates.ts";
import type { NoteType } from "../types/noteTypes.ts";

const TYPES = ["lecture", "team_meeting", "study_session", "general"] as NoteType[];
const empty: NoteText = { rawContent: "", noteType: "general" };
const add = (now: NoteText, applied: Applied | null, type: NoteType, language: "en" | "fr" | "ar") => {
  const base = baseOf(applied, now);
  const { caret, ...after } = applyTemplate(base, type, language);
  return { applied: { before: base, after }, after, caret };
};

test("every template is only headings, and any text on or under one is content", () => {
  for (const language of TEMPLATE_LANGUAGES)
    for (const type of TYPES) {
      const text = templateText(type, language);
      assert.equal(onlyHeadings(text), true);
      for (const line of text.split("\n\n")) {
        assert.equal(onlyHeadings(text.replace(line, `${line} نص text`)), false);
        assert.equal(onlyHeadings(text.replace(line, `${line}\ntext`)), false);
      }
    }
  assert.equal(onlyHeadings(""), true);
});

test("an empty note gets the text and the type, with the caret under the first heading", () => {
  const { after, caret } = add(empty, null, "lecture", "fr");
  assert.equal(after.noteType, "lecture");
  assert.equal(after.rawContent.slice(0, caret), "Sujet :\n");
  assert.equal(after.rawContent[caret], "\n");
});

test("existing text stays exactly as it is, above the template", () => {
  for (const mine of ["My text", "  My text  ", "My text\n", "My text\n\n", "Decisions: we launch Monday"]) {
    const now: NoteText = { rawContent: mine, noteType: "study_session" };
    const { after, applied } = add(now, null, "team_meeting", "en");
    assert.ok(after.rawContent.startsWith(mine));
    assert.ok(after.rawContent.endsWith(`\n\n${templateText("team_meeting", "en")}`), JSON.stringify(after.rawContent));
    assert.equal(after.noteType, "study_session");
    assert.deepEqual(applied.before, now);
  }
});

test("another template replaces one nobody has typed in, and nothing else", () => {
  const first = add(empty, null, "lecture", "en");
  const second = add(first.after, first.applied, "general", "ar");
  assert.deepEqual(second.after, { rawContent: templateText("general", "ar"), noteType: "general" });
  assert.deepEqual(second.applied.before, empty);
  // Also after the page was reloaded, when nothing is remembered.
  assert.equal(add(first.after, null, "general", "en").after.rawContent, templateText("general", "en"));
  const typed = { ...first.after, rawContent: first.after.rawContent.replace("Topic:", "Topic: cells") };
  assert.ok(add(typed, first.applied, "general", "en").after.rawContent.startsWith(typed.rawContent));
});

test("undo is offered until the next change", () => {
  const { after, applied } = add({ rawContent: "Mine", noteType: "general" }, null, "lecture", "en");
  assert.equal(canUndo(applied, after), true);
  assert.equal(canUndo(applied, { ...after, rawContent: `${after.rawContent} x` }), false);
  assert.equal(canUndo(applied, { ...after, noteType: "lecture" }), false);
  assert.equal(canUndo(null, after), false);
});

test("every text is in English, French and Arabic, and the backend tests use the same templates", () => {
  const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
  const keys = [...read("./TemplateDialog.tsx").matchAll(/tr\("((?:[^"\\]|\\.)+)"/g)].map((m) => m[1]);
  assert.ok(keys.length >= 8);
  const en = JSON.parse(read("../locales/en.json"));
  for (const lang of ["fr", "ar"]) {
    const catalog = JSON.parse(read(`../locales/${lang}.json`));
    for (const key of [...keys, "Use a template", "Template added", "Undo", "This note is too long to add a template."]) {
      assert.equal(en[key], key);
      assert.ok(catalog[key] && catalog[key] !== key, `${lang}: ${key}`);
    }
  }
  // The frontend container has no backend folder: checked where the whole repository is.
  const copy = new URL("../../../backend/tests/templatesForTests.ts", import.meta.url);
  if (existsSync(copy)) {
    const text = readFileSync(copy, "utf8");
    for (const language of TEMPLATE_LANGUAGES) for (const type of TYPES) assert.ok(text.includes(`${type}: ${JSON.stringify(TEMPLATES[language][type]).replaceAll('","', '", "')}`), `${language} ${type}`);
  }
});
