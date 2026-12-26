import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Noto_Sans_Arabic } from "next/font/google";
import "../../../site/landing.css";
import { SiteRoot, landingMetadata } from "../../../site/siteRoot";

// Root layout of the Arabic landing page (/ar). Apart from the other two so that it alone
// preloads Noto Sans Arabic, which draws all its text. Don't add Inter here: two layouts that
// declare the same font get one shared font stylesheet, and / and /fr would then preload the
// Arabic font too (check the preload links in .next/server/app/*.html after changing fonts).
const notoSansArabic = Noto_Sans_Arabic({ subsets: ["arabic"], variable: "--font-noto-sans-arabic", display: "swap" });

export const viewport: Viewport = { themeColor: "#023047" };
export const metadata: Metadata = landingMetadata("ar");

export default function ArabicLayout({ children }: { children: ReactNode }) {
  return (
    <SiteRoot lang="ar" fontClass={notoSansArabic.variable}>
      {children}
    </SiteRoot>
  );
}
