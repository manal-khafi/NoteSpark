// Renders every email template in every language to backend/email-previews/ (ignored by Git),
// so they can be opened in a browser. It only renders: it never sends an email.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Language } from "@prisma/client";
import { emailTemplates } from "../src/templates/emailTemplates";

const outDir = path.resolve(__dirname, "..", "email-previews");
const languages: Language[] = ["en", "fr", "ar"];
const sampleNames: Record<Language, string> = { en: "Alex", fr: "Camille", ar: "سارة" };
// Sample links only; no real token.
const sampleUrls = {
  verification: "http://localhost:5173/verify-email?token=PREVIEW-ONLY-NOT-A-REAL-TOKEN",
  welcome: "http://localhost:5173/",
  passwordReset: "http://localhost:5173/reset-password?token=PREVIEW-ONLY-NOT-A-REAL-TOKEN",
  passwordChanged: "http://localhost:5173/",
} satisfies Record<keyof typeof emailTemplates, string>;

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });

const links: string[] = [];
for (const [name, render] of Object.entries(emailTemplates) as [keyof typeof emailTemplates, typeof emailTemplates.welcome][]) {
  for (const language of languages) {
    const email = render(language, sampleNames[language], sampleUrls[name]);
    const base = `${name}-${language}`;
    writeFileSync(path.join(outDir, `${base}.html`), email.html);
    writeFileSync(path.join(outDir, `${base}.txt`), `Subject: ${email.subject}\n\n${email.text}\n`);
    links.push(
      `<li><a href="${base}.html">${name} (${language})</a> · <a href="${base}.txt">plain text</a> · <em>${email.subject}</em></li>`,
    );
  }
}

writeFileSync(
  path.join(outDir, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>NoteSpark email previews</title></head>
<body style="font-family:Arial,sans-serif;padding:24px;line-height:1.8"><h1>NoteSpark email previews</h1><ul>
${links.join("\n")}
</ul></body></html>\n`,
);
console.log(`Wrote ${links.length} previews to ${outDir}`);
