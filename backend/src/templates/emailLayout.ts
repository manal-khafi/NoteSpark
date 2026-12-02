import type { Language } from "@prisma/client";

// One layout for every email, so they all look the same in Gmail, Outlook and Apple Mail:
// table-based, inline CSS only, no remote images, tracking pixels or web fonts, light scheme only.
// Every string passed in is plain text: this file escapes it.

const color = {
  navy: "#023047",
  teal: "#219EBC",
  lightBlue: "#8ECAE6",
  yellow: "#FFB703",
  orange: "#FB8500",
  page: "#EEF7FB", // soft tint of #8ECAE6
  tipBackground: "#FFF6DB", // soft tint of #FFB703
  stepBackground: "#DDF0F8", // tint of #8ECAE6
  muted: "#4F6B7C", // muted navy, readable on the page background
  white: "#FFFFFF",
};

export type EmailBlock =
  | { type: "paragraph"; text: string }
  | { type: "steps"; items: { marker: string; title: string; text: string }[] }
  | { type: "tip"; title: string; text: string }
  // Label and value pairs, such as the workspace and role of an invitation.
  | { type: "details"; items: { label: string; value: string }[] };

export type EmailContent = {
  language: Language;
  subject: string;
  preheader: string;
  heading: string;
  greeting: string;
  blocks: EmailBlock[];
  button: { label: string; url: string };
  // Shown under the button with the plain link, for when the button does not work.
  linkFallback: string;
  // Small notes under the link, such as an expiry sentence.
  notes?: string[];
  footer: string[];
};

export type RenderedEmail = { subject: string; html: string; text: string };

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeUrl(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Email links must use http or https.");
  }
  return parsed.toString();
}

export function renderEmail(content: EmailContent): RenderedEmail {
  return { subject: content.subject, html: renderHtml(content), text: renderText(content) };
}

function renderHtml(content: EmailContent): string {
  const rtl = content.language === "ar";
  const dir = rtl ? "rtl" : "ltr";
  const start = rtl ? "right" : "left";
  const font = rtl ? "Tahoma, Arial, Helvetica, sans-serif" : "Arial, Helvetica, sans-serif";
  const text = `font-family:${font};color:${color.navy};`;
  const body = `${text}font-size:16px;line-height:1.6;`;
  const url = escapeHtml(safeUrl(content.button.url));
  const e = escapeHtml;

  const blocks = content.blocks
    .map((block) => {
      if (block.type === "paragraph") {
        return `<p style="margin:0 0 20px;${body}text-align:${start};">${e(block.text)}</p>`;
      }
      if (block.type === "details") {
        const rows = block.items
          .map(
            (item) => `<tr>
<td valign="top" style="padding:6px 0;padding-${start === "left" ? "right" : "left"}:16px;${text}font-size:14px;line-height:1.5;color:${color.muted};text-align:${start};white-space:nowrap;">${e(item.label)}</td>
<td valign="top" dir="auto" style="padding:6px 0;${text}font-size:15px;line-height:1.5;font-weight:bold;text-align:${start};">${e(item.value)}</td>
</tr>`,
          )
          .join("\n");
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" bgcolor="${color.page}" style="margin:4px 0 28px;background-color:${color.page};border-radius:8px;border-collapse:separate;">
<tr><td style="padding:14px 20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" dir="${dir}">
${rows}
</table>
</td></tr></table>`;
      }
      if (block.type === "tip") {
        return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="margin:4px 0 28px;border-collapse:separate;">
<tr><td bgcolor="${color.tipBackground}" style="background-color:${color.tipBackground};border-${start}:4px solid ${color.yellow};border-radius:8px;padding:16px 20px;${text}font-size:15px;line-height:1.6;text-align:${start};">
<strong style="${text}">${e(block.title)}</strong><br>${e(block.text)}
</td></tr></table>`;
      }
      const rows = block.items
        .map(
          (item) => `<tr>
<td width="36" valign="top" style="width:36px;padding:0 0 18px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td width="28" height="28" align="center" valign="middle" bgcolor="${color.stepBackground}" style="width:28px;height:28px;border-radius:14px;background-color:${color.stepBackground};${text}font-size:14px;font-weight:bold;line-height:28px;text-align:center;">${e(item.marker)}</td>
</tr></table>
</td>
<td valign="top" style="padding:2px 0 18px;padding-${start}:12px;${body}text-align:${start};">
<strong style="${text}">${e(item.title)}</strong><br>${e(item.text)}
</td>
</tr>`,
        )
        .join("\n");
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="margin:4px 0 12px;">
${rows}
</table>`;
    })
    .join("\n");

  const notes = (content.notes ?? [])
    .map(
      (note) =>
        `<p style="margin:8px 0 0;${text}font-size:13px;line-height:1.6;text-align:${start};">${e(note)}</p>`,
    )
    .join("\n");

  const footer = content.footer
    .map(
      (line) =>
        `<p style="margin:0 0 6px;font-family:${font};color:${color.muted};font-size:12px;line-height:1.6;text-align:center;">${e(line)}</p>`,
    )
    .join("\n");

  // The hidden preheader is padded so mail clients do not pull body text into the preview.
  const preheaderPadding = "&#847;&zwnj;&nbsp;".repeat(40);

  return `<!doctype html>
<html lang="${content.language}" dir="${dir}" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light only">
<meta name="supported-color-schemes" content="light only">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<title>${e(content.subject)}</title>
</head>
<body dir="${dir}" style="margin:0;padding:0;width:100%;background-color:${color.page};-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${color.page};opacity:0;">${e(content.preheader)}${preheaderPadding}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" dir="${dir}" bgcolor="${color.page}" style="background-color:${color.page};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" dir="${dir}" style="width:100%;max-width:600px;border-collapse:separate;">
<tr><td bgcolor="${color.navy}" style="background-color:${color.navy};border-radius:12px 12px 0 0;padding:24px 40px;text-align:${start};">
<span style="font-family:${font};font-size:24px;line-height:1.2;font-weight:bold;color:${color.white};letter-spacing:0.2px;" dir="ltr">NoteSpark</span>
</td></tr>
<tr><td height="4" bgcolor="${color.yellow}" style="height:4px;background-color:${color.yellow};font-size:0;line-height:0;">&nbsp;</td></tr>
<tr><td bgcolor="${color.white}" style="background-color:${color.white};border-radius:0 0 12px 12px;padding:40px 40px 36px;text-align:${start};">
<h1 style="margin:0 0 20px;${text}font-size:24px;line-height:1.3;font-weight:bold;text-align:${start};">${e(content.heading)}</h1>
<p style="margin:0 0 16px;${body}text-align:${start};">${e(content.greeting)}</p>
${blocks}
<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:12px auto 28px;">
<tr><td align="center" bgcolor="${color.orange}" style="border-radius:8px;background-color:${color.orange};mso-padding-alt:14px 28px;">
<a href="${url}" target="_blank" rel="noopener" style="display:inline-block;padding:14px 28px;border-radius:8px;background-color:${color.orange};font-family:${font};font-size:16px;line-height:1.2;font-weight:bold;color:${color.navy};text-decoration:none;">${e(content.button.label)}</a>
</td></tr>
</table>
<p style="margin:0;${text}font-size:13px;line-height:1.6;text-align:${start};">${e(content.linkFallback)}</p>
<p dir="ltr" style="margin:4px 0 0;font-family:Arial, Helvetica, sans-serif;font-size:13px;line-height:1.6;word-break:break-all;text-align:${start};"><a href="${url}" target="_blank" rel="noopener" style="color:${color.teal};text-decoration:underline;">${url}</a></p>
${notes}
</td></tr>
<tr><td style="padding:24px 24px 0;">
${footer}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

function renderText(content: EmailContent): string {
  const lines: string[] = ["NoteSpark", "", content.heading, "", content.greeting, ""];
  for (const block of content.blocks) {
    if (block.type === "paragraph") lines.push(block.text, "");
    if (block.type === "tip") lines.push(`${block.title} — ${block.text}`, "");
    if (block.type === "details") {
      for (const item of block.items) lines.push(`${item.label} ${item.value}`);
      lines.push("");
    }
    if (block.type === "steps") {
      for (const item of block.items) lines.push(`${item.marker}. ${item.title} — ${item.text}`);
      lines.push("");
    }
  }
  lines.push(content.button.label, content.button.url, "");
  for (const note of content.notes ?? []) lines.push(note);
  if (content.notes?.length) lines.push("");
  lines.push("--", ...content.footer);
  return lines.join("\n");
}
