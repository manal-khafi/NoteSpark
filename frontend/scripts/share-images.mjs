// Makes public/og/{en,fr,ar}.png, the link preview images, from the tagline in
// src/site/messages.ts. Run it by hand after changing a tagline (Node 22 and Chrome or Chromium):
//   node scripts/share-images.mjs        (CHROME=/path/to/chrome if it isn't google-chrome)
// A real browser draws them because next/og cannot shape Arabic. The Arabic font comes from
// Google Fonts, so it needs a network connection.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LANDING_MESSAGES } from "../src/site/messages.ts";
import { LANGS, OG_SIZE, dirOf, ogImagePath } from "../src/site/seo.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const geist = readFileSync(join(root, "node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf")).toString("base64");

const NOTE = ["M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z", "M14 3v6h6M8 13h8M8 17h5"];
const SPARK = ["m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z", "m20 2 .5 1.5L22 4l-1.5.5L20 6l-.5-1.5L18 4l1.5-.5Z"];
const CHECK = ["M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5Z", "m7.5 12 3 3 6-6"];
const ARROW = ["M4 12h16m-6-6 6 6-6 6"];
const icon = (paths, color, size, flip = false) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"${flip ? ' style="transform:scaleX(-1)"' : ""}>${paths.map((d) => `<path d="${d}"/>`).join("")}</svg>`;

function html(lang) {
  const rtl = dirOf(lang) === "rtl";
  const arrow = icon(ARROW, "#417084", 60, rtl);
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@500&display=block">
<style>
@font-face { font-family: Geist; src: url(data:font/ttf;base64,${geist}); }
* { margin: 0; box-sizing: border-box; font-synthesis: none; }
body { width: ${OG_SIZE.width}px; height: ${OG_SIZE.height}px; overflow: hidden; display: flex; flex-direction: column; justify-content: center; align-items: center; background: #023047; color: white; font-family: Geist, "Noto Sans Arabic"; }
.brand { display: flex; align-items: center; gap: 24px; font-size: 104px; line-height: 1.2; letter-spacing: -4px; }
.brand b { font-weight: 400; color: #ffb703; }
.tagline { margin-top: 26px; font-size: 46px; line-height: 1.5; color: #f0f6f8; }
.steps { display: flex; align-items: center; gap: 40px; margin-top: 52px; }
</style></head><body>
<div class="brand">${icon(SPARK, "#ffb703", 110)}<span>NoteSpark<b>.</b></span></div>
<p class="tagline" dir="${dirOf(lang)}">${LANDING_MESSAGES[lang].share.tagline}</p>
<div class="steps" dir="${dirOf(lang)}">${icon(NOTE, "#ffb703", 96)}${arrow}${icon(SPARK, "#fb8500", 96)}${arrow}${icon(CHECK, "#ffb703", 96)}</div>
</body></html>`;
}

const work = mkdtempSync(join(tmpdir(), "share-images-"));
try {
  for (const lang of LANGS) {
    const page = join(work, `${lang}.html`);
    writeFileSync(page, html(lang));
    execFileSync(
      process.env.CHROME || "google-chrome",
      ["--headless=new", `--user-data-dir=${join(work, "profile")}`, "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${OG_SIZE.width},${OG_SIZE.height}`, "--virtual-time-budget=5000", `--screenshot=${join(root, "public", ogImagePath(lang))}`, `file://${page}`],
      { stdio: "ignore", timeout: 60_000 },
    );
    console.log(`public${ogImagePath(lang)}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
