import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decideLandingRoute, headScript, resumeAppOnReload } from "./landingRoute.ts";
import { LANDING_MESSAGES, fill } from "./messages.ts";
import { DEFAULT_SITE_URL, LANGS, landingPath, languageAlternates, ogImagePath, siteUrl, sitemapEntries } from "./seo.ts";
import { structuredData, structuredDataJson } from "./structuredData.ts";

test("/ is the landing page without a session cookie and the app with one", () => {
  assert.deepEqual(decideLandingRoute("/", false), { action: "landing", rewriteTo: "/en" });
  assert.deepEqual(decideLandingRoute("/", true), { action: "app" });
});

test("/en redirects to / whether or not a session cookie is present", () => {
  assert.deepEqual(decideLandingRoute("/en", false), { action: "redirect", to: "/" });
  assert.deepEqual(decideLandingRoute("/en/", true), { action: "redirect", to: "/" });
});

test("other addresses are left alone", () => {
  for (const path of ["/login", "/register", "/verify-email", "/invitation", "/fr", "/ar", "/api/auth/me"]) {
    assert.deepEqual(decideLandingRoute(path, false), { action: "app" }, path);
  }
});

test("English is the root and the x-default; French and Arabic have a prefix", () => {
  assert.equal(landingPath("en"), "/");
  assert.deepEqual(languageAlternates(), { en: "/", fr: "/fr", ar: "/ar", "x-default": "/" });
});

test("the site address defaults to production and SITE_URL overrides it", () => {
  assert.equal(siteUrl({}), DEFAULT_SITE_URL);
  assert.equal(siteUrl({ SITE_URL: "https://preview.example.com/" }), "https://preview.example.com");
});

test("the sitemap lists the three landing pages, each with every language version", () => {
  const entries = sitemapEntries("https://app.notespark.site");
  assert.deepEqual(
    entries.map((entry) => entry.url),
    ["https://app.notespark.site/", "https://app.notespark.site/fr", "https://app.notespark.site/ar"],
  );
  for (const entry of entries) {
    assert.deepEqual(Object.keys(entry.alternates.languages).sort(), ["ar", "en", "fr", "x-default"]);
  }
});

test("every language has the same landing text structure, with nothing left empty", () => {
  const shape = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(shape) : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shape(v)])) : typeof value;
  const strings = (value: unknown): string[] =>
    typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(strings) : [];
  for (const lang of LANGS) {
    assert.deepEqual(shape(LANDING_MESSAGES[lang]), shape(LANDING_MESSAGES.en), lang);
    assert.ok(strings(LANDING_MESSAGES[lang]).every((text) => text.trim().length > 0), lang);
  }
});

test("meta descriptions stay short enough for search results", () => {
  for (const lang of LANGS) assert.ok(LANDING_MESSAGES[lang].description.length <= 170, lang);
});

// A fake window for the landing pages' head script.
function fakeWindow({ path = "/", type = "navigate", marked = false, storageThrows = false } = {}) {
  const classes: string[] = [];
  const replaced: string[] = [];
  const win = {
    document: { documentElement: { classList: { add: (name: string) => classes.push(name) } } },
    location: { pathname: path, replace: (url: string) => replaced.push(url) },
    performance: { getEntriesByType: () => [{ type }] },
    sessionStorage: {
      getItem: (key: string) => {
        if (storageThrows) throw new Error("blocked");
        return marked && key === "notespark-app-tab" ? "1" : null;
      },
    },
  };
  return { win, classes, replaced };
}

test("the head script always adds the js class", () => {
  const { win, classes } = fakeWindow();
  resumeAppOnReload(win);
  assert.deepEqual(classes, ["js"]);
});

test("a first-time visitor stays on the landing page, even after reloading", () => {
  for (const type of ["navigate", "reload", "back_forward"]) {
    const { win, replaced } = fakeWindow({ type, marked: false });
    resumeAppOnReload(win);
    assert.deepEqual(replaced, [], type);
  }
});

test("reloading / in a tab that used the app goes back to the app at /login", () => {
  for (const type of ["reload", "back_forward"]) {
    const { win, replaced } = fakeWindow({ type, marked: true });
    resumeAppOnReload(win);
    assert.deepEqual(replaced, ["/login"], type);
  }
});

test("following a link to / in a tab that used the app still shows the landing page", () => {
  const { win, replaced } = fakeWindow({ type: "navigate", marked: true });
  resumeAppOnReload(win);
  assert.deepEqual(replaced, []);
});

test("the French and Arabic pages never redirect, and blocked storage is harmless", () => {
  for (const path of ["/fr", "/ar"]) {
    const { win, replaced } = fakeWindow({ path, type: "reload", marked: true });
    resumeAppOnReload(win);
    assert.deepEqual(replaced, [], path);
  }
  const { win, replaced, classes } = fakeWindow({ type: "reload", storageThrows: true });
  resumeAppOnReload(win);
  assert.deepEqual(replaced, []);
  assert.deepEqual(classes, ["js"]);
});

test("the inline head script is the same function, called with window", () => {
  assert.ok(headScript.startsWith("("));
  assert.ok(headScript.endsWith(")(window);"));
  assert.ok(headScript.includes("notespark-app-tab"));
});

test("demo samples: every language has the three samples, each with bullets, takeaways and tasks", () => {
  for (const lang of LANGS) {
    const samples = LANDING_MESSAGES[lang].demo.samples;
    assert.deepEqual(samples.map((s) => s.id), ["lecture", "meeting", "study"], lang);
    for (const s of samples) {
      assert.ok(s.raw.split("\n").length >= 3 && s.bullets.length > 0 && s.takeaways.length > 0 && s.tasks.length > 0, `${lang} ${s.id}`);
    }
  }
});

test("templates fill their placeholders in every language", () => {
  for (const lang of LANGS) {
    const { progress, announce } = LANDING_MESSAGES[lang].demo;
    assert.doesNotMatch(fill(progress, { done: 1, total: 3 }), /\{/, lang);
    assert.doesNotMatch(fill(announce, { bullets: 3, takeaways: 2, tasks: 3 }), /\{/, lang);
  }
});

test("the page makes no price, testimonial or user-count claims", () => {
  const all = JSON.stringify(LANDING_MESSAGES);
  assert.doesNotMatch(all, /[$€£]\s?\d|\d+\s?(users|utilisateurs|مستخدم)|testimonial|★/i);
});

test("structured data: one Organization and one WebApplication, with text from the page", () => {
  for (const lang of LANGS) {
    const [organization, app] = structuredData(lang, "https://app.notespark.site")["@graph"];
    assert.equal(organization["@type"], "Organization");
    assert.equal(app["@type"], "WebApplication");
    assert.equal(app.description, LANDING_MESSAGES[lang].description);
    // Google asks for both when there are no offers or ratings.
    assert.equal(app.applicationCategory, "ProductivityApplication");
    assert.equal(app.operatingSystem, "Web");
    assert.deepEqual(app.publisher, { "@id": organization["@id"] });
    assert.doesNotThrow(() => JSON.parse(structuredDataJson(lang)));
    assert.ok(!structuredDataJson(lang).includes("<"));
  }
});

test("structured data has no ratings, prices or company details", () => {
  for (const lang of LANGS) {
    assert.doesNotMatch(structuredDataJson(lang), /"(aggregateRating|review|offers|price|address|founder|contactPoint|email|telephone|sameAs)"/, lang);
  }
});

test("every language has its 1200x630 share image", () => {
  for (const lang of LANGS) {
    const png = readFileSync(new URL(`../../public${ogImagePath(lang)}`, import.meta.url));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1200, 630], lang);
  }
});
