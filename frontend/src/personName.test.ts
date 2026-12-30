import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DELETED_NAME, personName } from "./personName.ts";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("only the whole name Deleted user is translated", () => {
  const translate = (key: string) => `[${key}]`;
  assert.equal(personName(DELETED_NAME, translate), "[Deleted user]");
  for (const name of ["", "Deleted", "Deleted user 2", "deleted user", "Al"]) assert.equal(personName(name, translate), name);
});

test("every text of the export and deletion screens is in English, French and Arabic", () => {
  const source = read("./AccountData.tsx");
  const keys = [...source.matchAll(/"((?:[^"\\\n]|\\.)+)"/g)].map((m) => m[1]).filter((s) => /^[A-Z].*[ .}]/.test(s) || s === "Download");
  assert.ok(keys.length > 20);
  const en = JSON.parse(read("./locales/en.json"));
  for (const lang of ["fr", "ar"]) {
    const catalog = JSON.parse(read(`./locales/${lang}.json`));
    for (const key of [...keys, DELETED_NAME]) {
      assert.equal(en[key], key, `en: ${key}`);
      assert.ok(catalog[key] && catalog[key] !== key, `${lang}: ${key}`);
      // The word to type is never translated.
      if (/\{word\}|DELETE/.test(key)) assert.match(catalog[key], /\{word\}|DELETE/);
    }
  }
});
