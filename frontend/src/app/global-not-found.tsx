import type { Metadata } from "next";
import { Inter } from "next/font/google";
import "../site/landing.css";

// Any address that matches no route. With two root layouts ((app) and (site)/[lang]) there is no
// single layout to build a 404 from, so this page brings its own html, font and styles
// (experimental.globalNotFound in next.config.ts). Plain server-rendered English, as before.
const inter = Inter({ subsets: ["latin", "latin-ext"], variable: "--font-inter", display: "swap" });

// Next adds <meta name="robots" content="noindex"> to 404 pages itself.
export const metadata: Metadata = {
  title: "Page not found · NoteSpark",
};

export default function GlobalNotFound() {
  return (
    <html lang="en" className={inter.variable}>
      <body className="lp-body">
        <main className="lp-not-found">
          <h1>Page not found</h1>
          <p>This page doesn’t exist or has moved.</p>
          <a href="/">Go to NoteSpark</a>
        </main>
      </body>
    </html>
  );
}
