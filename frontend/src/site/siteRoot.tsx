import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headScript } from "./landingRoute";
import { LANDING_MESSAGES } from "./messages";
import { LANGS, OG_LOCALES, OG_SIZE, dirOf, landingPath, languageAlternates, ogImagePath, siteUrl } from "./seo";
import type { Lang } from "./seo";

// What the two landing root layouts share (app/(site)/[lang] for English and French,
// app/(site)/ar for Arabic). They are separate only so each preloads the font it uses.

export function landingMetadata(lang: Lang): Metadata {
  const m = LANDING_MESSAGES[lang];
  const path = landingPath(lang);
  const image = { url: ogImagePath(lang), ...OG_SIZE, type: "image/png", alt: m.share.alt };
  return {
    metadataBase: new URL(siteUrl()),
    title: m.title,
    description: m.description,
    applicationName: "NoteSpark",
    manifest: `/pwa/${lang}.webmanifest`,
    alternates: { canonical: path, languages: languageAlternates() },
    openGraph: {
      type: "website",
      siteName: "NoteSpark",
      url: path,
      title: m.title,
      description: m.description,
      locale: OG_LOCALES[lang],
      alternateLocale: LANGS.filter((other) => other !== lang).map((other) => OG_LOCALES[other]),
      images: [image],
    },
    twitter: { card: "summary_large_image", title: m.title, description: m.description, images: [image] },
    robots: { index: true, follow: true },
  };
}

export function SiteRoot({ lang, fontClass, children }: { lang: Lang; fontClass: string; children: ReactNode }) {
  return (
    <html lang={lang} dir={dirOf(lang)} className={fontClass} suppressHydrationWarning>
      <head>
        {/* Before first paint: the "js" class and the reload fix (src/site/landingRoute.ts). */}
        <script dangerouslySetInnerHTML={{ __html: headScript }} />
      </head>
      <body className="lp-body">{children}</body>
    </html>
  );
}
