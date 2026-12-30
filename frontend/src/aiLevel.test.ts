import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AI_LEVELS,
  AI_LEVEL_DESCRIPTIONS,
  AI_LEVEL_LABELS,
  AI_LEVEL_UNREADABLE,
  aiLevelReason,
  parseAiLevel,
  parseAiLevelInfo,
} from "./aiLevel.ts";

const locale = (lang: string): Record<string, string> =>
  JSON.parse(readFileSync(new URL(`./locales/${lang}.json`, import.meta.url), "utf8"));

test("a missing or unknown level is never read as a level", () => {
  for (const level of AI_LEVELS) assert.equal(parseAiLevel(level), level);
  for (const bad of [undefined, null, "", "on", "EXTERNAL", 1, {}]) {
    assert.equal(parseAiLevel(bad), null);
    assert.equal(parseAiLevelInfo({ level: bad, limitedBy: null }), null);
  }
  for (const bad of [undefined, null, "external", "<html>", []]) assert.equal(parseAiLevelInfo(bad), null);
});

test("only the level and its source are kept, and an unknown source is dropped", () => {
  assert.deepEqual(parseAiLevelInfo({ level: "off", limitedBy: "author", name: "x" }), { level: "off", limitedBy: "author" });
  assert.deepEqual(parseAiLevelInfo({ level: "off", limitedBy: "Ana" }), { level: "off", limitedBy: null });
});

test("each source has its own reason", () => {
  const reasons = (["you", "workspace", "author", null] as const).map((limitedBy) => aiLevelReason({ level: "local", limitedBy }));
  assert.equal(new Set(reasons).size, 4);
});

test("NoteSpark only names the servers and never suggests the device", () => {
  assert.match(AI_LEVEL_DESCRIPTIONS.local, /NoteSpark’s own servers/);
  assert.match(AI_LEVEL_DESCRIPTIONS.local, /not sent to an external AI provider/);
  assert.doesNotMatch(`${AI_LEVEL_LABELS.local} ${AI_LEVEL_DESCRIPTIONS.local}`, /device|local|offline/i);
});

test("every text is translated in English, French and Arabic", () => {
  const texts = [
    ...Object.values(AI_LEVEL_LABELS),
    ...Object.values(AI_LEVEL_DESCRIPTIONS),
    AI_LEVEL_UNREADABLE,
    ...AI_LEVELS.flatMap((level) => (["you", "workspace", "author", null] as const).map((limitedBy) => aiLevelReason({ level, limitedBy }))),
  ];
  const en = locale("en");
  for (const lang of ["fr", "ar"]) {
    const catalog = locale(lang);
    for (const text of texts) {
      assert.equal(en[text], text);
      assert.ok(catalog[text] && catalog[text] !== text, `${lang}: ${text}`);
    }
  }
});
