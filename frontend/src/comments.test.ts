import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { commentBody, commentParts, editableText, mentionAt } from "./commentText.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const ana = { id: 1, name: "Ana Lee" };
const anaMaria = { id: 2, name: "Ana Lee Maria" };
const omar = { id: 3, name: "عمر خالد" };

test("picked names become ids, and nothing else does", () => {
  assert.equal(commentBody("Hi @Ana Lee, and @Ana Lee Maria!", [ana, anaMaria]), "Hi <@1>, and <@2>!");
  assert.equal(commentBody("مرحبا @عمر خالد، شكرا", [omar]), "مرحبا <@3>، شكرا");
  assert.equal(commentBody("Hi @Ana Lee", []), "Hi @Ana Lee");
  assert.equal(commentBody("me@Ana Lee @Ana Leeds @Ana", [ana]), "me@Ana Lee @Ana Leeds @Ana");
  // Two people with the same name, in the order they were picked.
  assert.equal(commentBody("@Ana Lee @Ana Lee @Ana Lee", [ana, { id: 9, name: "Ana Lee" }]), "<@1> <@9> <@9>");
});

test("a comment can be edited and saved unchanged", () => {
  const body = "Ask <@1> or <@3>\n<b>now</b>";
  assert.equal(editableText(body, [ana, omar]), "Ask @Ana Lee or @عمر خالد\n<b>now</b>");
  assert.equal(commentBody(editableText(body, [ana, omar]), [ana, omar]), body);
  assert.deepEqual(commentParts("<@1>x<@7>", [ana]), [{ mention: ana }, { text: "x<@7>" }]);
});

test("suggests people while a name is typed after @", () => {
  const people = [ana, omar, { id: 4, name: "Élodie Noël" }];
  const found = (text: string) => mentionAt(text, text.length, people)?.matches.map((p) => p.id) ?? null;
  assert.deepEqual(found("Hi @"), [1, 3, 4]);
  assert.deepEqual(found("Hi @an"), [1]);
  assert.deepEqual(found("Hi @ana l"), [1]);
  assert.deepEqual(found("@elo"), [4]);
  assert.deepEqual(found("@noe"), [4]);
  assert.deepEqual(found("@خالد"), [3]);
  for (const text of ["Hi", "me@an", "@ ana", "@ana\n", "@zzz"]) assert.equal(found(text), null, text);
});

test("the text is never shown as HTML", () => {
  assert.doesNotMatch(read("./Comments.tsx"), /dangerouslySetInnerHTML|innerHTML|<a\b/);
});

test("every comment text is in English, French and Arabic", () => {
  const sources = ["./Comments.tsx", "./services/commentService.ts", "./notes/NoteEditor.tsx", "./tasks/taskUi.tsx", "./notificationText.ts", "./auditText.ts"];
  const strings = sources.flatMap((file) => [...read(file).matchAll(/"((?:[^"\\\n]|\\.)+)"/g)].map((m) => m[1]));
  const keys = [...new Set(strings.filter((s) => /comment|mention/i.test(s) && (/^[A-Z{].* /.test(s) || s === "Comments")))];
  assert.ok(keys.length >= 28, String(keys.length));
  const en = JSON.parse(read("./locales/en.json"));
  for (const lang of ["fr", "ar"]) {
    const catalog = JSON.parse(read(`./locales/${lang}.json`));
    for (const key of [...keys, "Edited", "Save", "Edit", "Delete", "Characters left: {count}"]) {
      assert.equal(en[key], key, `en: ${key}`);
      assert.ok(catalog[key] && catalog[key] !== key, `${lang}: ${key}`);
      assert.deepEqual(catalog[key].match(/\{\w+\}/g)?.sort(), key.match(/\{\w+\}/g)?.sort(), `${lang}: ${key}`);
    }
  }
});
