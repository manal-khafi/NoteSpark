// Public landing pages: languages, addresses and the alternates search engines read (hreflang,
// canonical, sitemap). No Next.js import, so `node --test` can load it.

export const LANGS = ["en", "fr", "ar"] as const;
export type Lang = (typeof LANGS)[number];

export const isLang = (value: string): value is Lang => (LANGS as readonly string[]).includes(value);

// The production address. SITE_URL (read when the site is built) overrides it, for example on a
// preview deployment, so its pages don't point search engines at production.
export const DEFAULT_SITE_URL = "https://app.notespark.site";
export function siteUrl(env: Record<string, string | undefined> = process.env): string {
  return (env.SITE_URL?.trim() || DEFAULT_SITE_URL).replace(/\/+$/, "");
}

// English is the site root (and the x-default); the others have a prefix. /en redirects to /.
export function landingPath(lang: Lang): string {
  return lang === "en" ? "/" : `/${lang}`;
}

// hreflang values: language only (the pages are not region-specific).
export function languageAlternates(): Record<Lang | "x-default", string> {
  return { en: landingPath("en"), fr: landingPath("fr"), ar: landingPath("ar"), "x-default": landingPath("en") };
}

export const OG_LOCALES: Record<Lang, string> = { en: "en_US", fr: "fr_FR", ar: "ar_AR" };

// The link preview images (Open Graph and Twitter/X), one per language, made from the landing text
// by scripts/share-images.mjs. Static files because next/og cannot shape Arabic.
export const OG_SIZE = { width: 1200, height: 630 };
export const ogImagePath = (lang: Lang): string => `/og/${lang}.png`;

export const dirOf = (lang: Lang): "rtl" | "ltr" => (lang === "ar" ? "rtl" : "ltr");

// sitemap.xml: one entry per landing page, each listing every language version.
export function sitemapEntries(base: string) {
  const languages = Object.fromEntries(LANGS.map((lang) => [lang, base + landingPath(lang)]));
  return LANGS.map((lang) => ({
    url: base + landingPath(lang),
    changeFrequency: "monthly" as const,
    priority: lang === "en" ? 1 : 0.8,
    alternates: { languages: { ...languages, "x-default": base + landingPath("en") } },
  }));
}
