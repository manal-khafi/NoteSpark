import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Inter, Noto_Sans_Arabic } from "next/font/google";
// Global CSS in the order the Vite build produced it (main.tsx imported App, whose components
// imported their own CSS, before index.css and settings.css). Kept identical so nothing moves.
import "../workspaces.css";
import "../activity.css";
import "../notifications.css";
import "../tags.css";
import "../tasks.css";
import "../notes.css";
import "../calendar.css";
import "../dashboard.css";
import "../index.css";
import "../settings.css";

// Self-hosted by Next (no request to Google from the browser). index.css and settings.css use
// these variables, with the family names as a fallback.
const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });
const notoSansArabic = Noto_Sans_Arabic({
  subsets: ["arabic"],
  variable: "--font-noto-sans-arabic",
  display: "swap",
  // Only Arabic uses it: loaded when the page needs it, not preloaded for everyone.
  preload: false,
});

export const metadata: Metadata = {
  title: "NoteSpark",
  icons: { icon: "/favicon.png" },
};

// lang and dir are set by the app (i18n.tsx) once it knows the saved language.
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${notoSansArabic.variable}`}>
      <body>{children}</body>
    </html>
  );
}
