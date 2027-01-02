import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Inter, Noto_Sans_Arabic } from "next/font/google";
import ClientApp from "./ClientApp";
import { installPromptScript } from "../../pwa/installPrompt";
// Global CSS in the order the Vite build produced it (main.tsx imported App, whose components
// imported their own CSS, before index.css and settings.css). Kept identical so nothing moves.
import "../../workspaces.css";
import "../../activity.css";
import "../../notifications.css";
import "../../tags.css";
import "../../tasks.css";
import "../../notes.css";
import "../../calendar.css";
import "../../dashboard.css";
import "../../index.css";
import "../../settings.css";
import "../../export.css";
import "../../tagSuggestions.css";
import "../../checklist.css";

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

// The app and its account and email-link pages (/login, /register, /verify-email, ...) are kept
// out of search results; the public pages are the landing pages in app/(site). next.config.ts
// also sends an X-Robots-Tag header for these routes.
export const metadata: Metadata = {
  title: "NoteSpark",
  robots: { index: false, follow: false },
  // The installable app. i18n.tsx switches to the manifest of the saved language.
  manifest: "/pwa/en.webmanifest",
  appleWebApp: { title: "NoteSpark" },
};

// One of two root layouts (the other is app/(site)/[lang]/layout.tsx). lang and dir are set by
// the app (i18n.tsx) once it knows the saved language.
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${notoSansArabic.variable}`}>
      <head>
        {/* Keeps the browser's install offer for Settings > Account (src/pwa/installPrompt.ts). */}
        <script dangerouslySetInnerHTML={{ __html: installPromptScript }} />
      </head>
      <body>
        {/* Here, not in the pages: Next keeps a layout when the address changes, so Back and
            Forward never restart the app. */}
        <ClientApp />
        {children}
      </body>
    </html>
  );
}
