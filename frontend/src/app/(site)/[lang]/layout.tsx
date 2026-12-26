import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { Inter } from "next/font/google";
import "../../../site/landing.css";
import { LANGS, isLang } from "../../../site/seo";
import { SiteRoot, landingMetadata } from "../../../site/siteRoot";

// Root layout of the English and French landing pages (Arabic has its own: app/(site)/ar; the
// app too: app/(app)/layout.tsx). Served at / (English, through src/proxy.ts) and /fr; lang and
// dir come from the address, so they are right in the server-rendered HTML. Anything else is a 404.

// subsets = what is preloaded. The text needs only "latin"; the browser still fetches another
// subset (latin-ext, ...) by itself if a character needs it. Don't load Noto Sans Arabic here:
// sharing it with the app's layout also brings in that layout's fonts and their preloads.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const dynamicParams = false;
export function generateStaticParams() {
  return LANGS.filter((lang) => lang !== "ar").map((lang) => ({ lang }));
}

export const viewport: Viewport = { themeColor: "#023047" };

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  return isLang(lang) ? landingMetadata(lang) : {};
}

export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  return (
    <SiteRoot lang={lang} fontClass={inter.variable}>
      {children}
    </SiteRoot>
  );
}
