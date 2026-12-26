"use client";

import type { ReactNode } from "react";
import type { Lang } from "./seo";

// A link from a landing page into the app (/login or /register). On click it saves the page's
// language under the key the app reads at start-up (src/i18n.tsx), so the app opens in the
// language the visitor was reading. A plain link without JavaScript; storage may be blocked.
export default function AppLink({ href, lang, className, children }: { href: "/login" | "/register"; lang: Lang; className?: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className={className}
      onClick={() => {
        try {
          localStorage.setItem("notespark-language", lang);
        } catch {
          /* The app falls back to its saved or default language. */
        }
      }}
    >
      {children}
    </a>
  );
}
