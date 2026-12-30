// Renders every email template in every language to backend/email-previews/ (ignored by Git),
// so they can be opened in a browser. It only renders: it never sends an email.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Language } from "@prisma/client";
import { emailTemplates, invitationEmail } from "../src/templates/emailTemplates";
import { twoFactorEmails } from "../src/templates/twoFactorEmails";
import type { InvitationEmailDetails } from "../src/templates/emailTemplates";

const outDir = path.resolve(__dirname, "..", "email-previews");
const languages: Language[] = ["en", "fr", "ar"];
const sampleNames: Record<Language, string> = { en: "Alex", fr: "Camille", ar: "سارة" };
// Sample links only; no real token.
const sampleUrls = {
  verification: "http://localhost:5173/verify-email?token=PREVIEW-ONLY-NOT-A-REAL-TOKEN",
  welcome: "http://localhost:5173/login",
  passwordReset: "http://localhost:5173/reset-password?token=PREVIEW-ONLY-NOT-A-REAL-TOKEN",
  passwordChanged: "http://localhost:5173/login",
  passwordUpdated: "http://localhost:5173/forgot-password",
  accountDeleted: "http://localhost:5173/",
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

// Two-factor authentication.
for (const [name, render] of Object.entries(twoFactorEmails)) {
  for (const language of languages) {
    const email = render(language, sampleNames[language], "http://localhost:5173/two-factor-cancel?token=PREVIEW-ONLY-NOT-A-REAL-TOKEN");
    const base = `twoFactor-${name}-${language}`;
    writeFileSync(path.join(outDir, `${base}.html`), email.html);
    writeFileSync(path.join(outDir, `${base}.txt`), `Subject: ${email.subject}\n\n${email.text}\n`);
    links.push(
      `<li><a href="${base}.html">${base}</a> · <a href="${base}.txt">plain text</a> · <em>${email.subject}</em></li>`,
    );
  }
}

// Invitations: one with a team and one without, per language.
const invitationSamples: Record<Language, InvitationEmailDetails[]> = {
  en: [
    { inviterName: "Maya Chen", workspaceName: "Product Lab", workspaceRole: "member", team: { name: "Design", role: "lead" } },
    { inviterName: "Maya Chen", workspaceName: "Product Lab", workspaceRole: "admin", team: null },
  ],
  fr: [
    { inviterName: "Camille Martin", workspaceName: "Atelier Produit", workspaceRole: "member", team: { name: "Design", role: "member" } },
    { inviterName: "Camille Martin", workspaceName: "Atelier Produit", workspaceRole: "admin", team: null },
  ],
  ar: [
    { inviterName: "سارة أحمد", workspaceName: "مختبر المنتج", workspaceRole: "member", team: { name: "التصميم", role: "lead" } },
    { inviterName: "سارة أحمد", workspaceName: "مختبر المنتج", workspaceRole: "admin", team: null },
  ],
};
const invitationUrl = "http://localhost:5173/invitation?token=PREVIEW-ONLY-NOT-A-REAL-TOKEN";
for (const language of languages) {
  invitationSamples[language].forEach((details, i) => {
    const email = invitationEmail(language, details, invitationUrl);
    const base = `invitation${i === 0 ? "" : "-no-team"}-${language}`;
    writeFileSync(path.join(outDir, `${base}.html`), email.html);
    writeFileSync(path.join(outDir, `${base}.txt`), `Subject: ${email.subject}\n\n${email.text}\n`);
    links.push(
      `<li><a href="${base}.html">${base}</a> · <a href="${base}.txt">plain text</a> · <em>${email.subject}</em></li>`,
    );
  });
}

writeFileSync(
  path.join(outDir, "index.html"),
  `<!doctype html><html><head><meta charset="utf-8"><title>NoteSpark email previews</title></head>
<body style="font-family:Arial,sans-serif;padding:24px;line-height:1.8"><h1>NoteSpark email previews</h1><ul>
${links.join("\n")}
</ul></body></html>\n`,
);
console.log(`Wrote ${links.length} previews to ${outDir}`);
