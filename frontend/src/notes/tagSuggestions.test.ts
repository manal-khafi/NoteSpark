import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { TEMPLATE_LANGUAGES, templateText } from "./noteTemplates.ts";
import { tooShortForTags } from "./tagSuggestions.ts";

// The same cases as backend/tests/tagSuggestions.test.ts.
test("an empty, short or template-only note has nothing to suggest", () => {
  for (const language of TEMPLATE_LANGUAGES)
    for (const type of ["lecture", "team_meeting", "study_session", "general"] as const) {
      assert.equal(tooShortForTags(templateText(type, language)), true);
      assert.equal(tooShortForTags(`${templateText(type, language)} one two three four`), true);
    }
  for (const text of ["", " \n ", "Call the bank", "- [ ] 12 34 56 78 90", "https://example.test/a/b/c/d/e x@y.test"]) assert.equal(tooShortForTags(text), true, text);
  for (const text of ["We launch the site Monday", "Décisions : on lance le site lundi", "القرارات: نطلق الموقع الجديد يوم الاثنين"]) assert.equal(tooShortForTags(text), false, text);
});

test("every text of the suggestions is in English, French and Arabic", () => {
  const source = readFileSync(new URL("./TagSuggestionsBox.tsx", import.meta.url), "utf8");
  const keys = [...source.matchAll(/tr\("([^"]+)"/g), ...source.matchAll(/(?:too_short|none): "([^"]+)"/g)].map((m) => m[1]).concat("Tags added");
  assert.ok(keys.length >= 14);
  for (const language of ["en", "fr", "ar"]) {
    const words = JSON.parse(readFileSync(new URL(`../locales/${language}.json`, import.meta.url), "utf8"));
    for (const key of keys) assert.ok(words[key], `${language}: ${key}`);
  }
});
