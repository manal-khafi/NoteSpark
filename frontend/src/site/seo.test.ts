import { test } from "node:test";
import assert from "node:assert/strict";
import { decideLandingRoute } from "./landingRoute.ts";
import { LANDING_MESSAGES } from "./messages.ts";
import { DEFAULT_SITE_URL, LANGS, landingPath, languageAlternates, siteUrl, sitemapEntries } from "./seo.ts";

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
