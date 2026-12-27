// Draws the app icons from the logo's own shape (the "spark" of src/site/SiteIcon.tsx), sharp at
// every size. Run by hand if the logo changes (Node 22 and Chrome or Chromium):
//   node scripts/app-icons.mjs [folder]   (default: this frontend; CHROME=/path/to/chrome)
// Same shape and colors everywhere; only the margin differs:
//   src/app/icon.png        favicon, and the logo in the structured data (/icon.png)
//   src/app/apple-icon.png  iPhone and iPad home screen
//   public/pwa/*.png        the installed app (maskable: Android crops it to its own shape)
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SPARK = ["m12 3 2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5Z", "m20 2 .5 1.5L22 4l-1.5.5L20 6l-.5-1.5L18 4l1.5-.5Z"];
// logo: the logo's share of the icon's width. Maskable keeps it inside the safe circle (80%).
const ICONS = [
  { file: "src/app/icon.png", size: 192, logo: 0.83 },
  { file: "src/app/apple-icon.png", size: 180, logo: 0.72 },
  { file: "public/pwa/icon-192.png", size: 192, logo: 0.83 },
  { file: "public/pwa/icon-512.png", size: 512, logo: 0.83 },
  { file: "public/pwa/icon-maskable-512.png", size: 512, logo: 0.62 },
];

// The drawing covers x 2.2 to 22.8 and y 1.2 to 21.8, strokes included: 20.6 units, center 12.5, 11.5.
const svg = (size, logo) => {
  const view = 20.6 / logo;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${12.5 - view / 2} ${11.5 - view / 2} ${view} ${view}" fill="none" stroke="#ffb703" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${SPARK.map((d) => `<path d="${d}"/>`).join("")}</svg>`;
};

const out = resolve(process.argv[2] ?? fileURLToPath(new URL("..", import.meta.url)));
const work = mkdtempSync(join(tmpdir(), "app-icons-"));
try {
  for (const { file, size, logo } of ICONS) {
    const page = join(work, "icon.html");
    const target = join(out, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(page, `<!doctype html><style>*{margin:0}body{width:${size}px;height:${size}px;overflow:hidden;background:#023047}svg{display:block}</style>${svg(size, logo)}`);
    execFileSync(
      process.env.CHROME || "google-chrome",
      ["--headless=new", `--user-data-dir=${join(work, "profile")}`, "--hide-scrollbars", "--force-device-scale-factor=1", `--window-size=${size},${size}`, `--screenshot=${target}`, `file://${page}`],
      { stdio: "ignore", timeout: 60_000 },
    );
    console.log(file);
  }
} finally {
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
