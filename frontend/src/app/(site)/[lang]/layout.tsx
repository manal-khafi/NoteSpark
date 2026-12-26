import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Inter, Noto_Sans_Arabic } from "next/font/google";
import "../../../site/landing.css";
import { headScript } from "../../../site/landingRoute";
import { LANDING_MESSAGES } from "../../../site/messages";
import { LANGS, OG_LOCALES, dirOf, isLang, landingPath, languageAlternates, siteUrl } from "../../../site/seo";

// The public landing pages' root layout (the app has its own: app/(app)/layout.tsx). Served at
// / (English, through src/proxy.ts), /fr and /ar; lang and dir come from the address, so they
// are right in the server-rendered HTML. Only these three are built; anything else is a 404.

const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });
const notoSansArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  variable: "--font-noto-sans-arabic",
  display: "swap",
  preload: false,
});

export const dynamicParams = false;
export function generateStaticParams() {
  return LANGS.map((lang) => ({ lang }));
}

export const viewport: Viewport = { themeColor: "#023047" };

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const m = LANDING_MESSAGES[lang];
  const path = landingPath(lang);
  return {
    metadataBase: new URL(siteUrl()),
    title: m.title,
    description: m.description,
    applicationName: "NoteSpark",
    alternates: { canonical: path, languages: languageAlternates() },
    openGraph: {
      type: "website",
      siteName: "NoteSpark",
      url: path,
      title: m.title,
      description: m.description,
      locale: OG_LOCALES[lang],
      alternateLocale: LANGS.filter((other) => other !== lang).map((other) => OG_LOCALES[other]),
    },
    twitter: { card: "summary_large_image", title: m.title, description: m.description },
    robots: { index: true, follow: true },
  };
}

export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return (
    <html lang={lang} dir={dirOf(lang)} className={`${inter.variable} ${notoSansArabic.variable}`} suppressHydrationWarning>
      <head>
        {/* Before first paint: the "js" class and the reload fix (src/site/landingRoute.ts). */}
        <script dangerouslySetInnerHTML={{ __html: headScript }} />
      </head>
      <body className="lp-body">{children}</body>
    </html>
  );
}
