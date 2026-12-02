import type { Language } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { renderEmail } from "../src/templates/emailLayout";
import { emailTemplates } from "../src/templates/emailTemplates";

// Renders templates only: nothing touches the database or sends mail.
const languages: Language[] = ["en", "fr", "ar"];
const hostileName = `<script>alert("x")</script> & O'Brien`;
const urls = {
  verification: "http://localhost:5173/verify-email?token=abc_DEF-123&lang=fr",
  welcome: "https://app.notespark.test/",
};
const cases = (Object.keys(emailTemplates) as (keyof typeof emailTemplates)[]).flatMap((name) =>
  languages.map((language) => [name, language] as const),
);

describe.each(cases)("%s email (%s)", (name, language) => {
  const url = urls[name];
  const email = emailTemplates[name](language, hostileName, url);

  it("has a subject, an HTML version and a plain-text version", () => {
    expect(email.subject.trim()).not.toBe("");
    expect(email.html).toMatch(/^<!doctype html>/);
    expect(email.text.trim()).not.toBe("");
    // No markup in the text version (other than the name itself, which is shown as typed).
    expect(email.text.replaceAll(hostileName, "")).not.toMatch(/<\/?[a-z][^>]*>/i);
  });

  it("escapes the user's name", () => {
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; O&#39;Brien");
    // Plain text is not HTML, so the name is shown as typed.
    expect(email.text).toContain(hostileName);
  });

  it("loads nothing remote: no images, tracking pixels, stylesheets or web fonts", () => {
    expect(email.html).not.toMatch(/<img\b/i);
    expect(email.html).not.toMatch(/<link\b/i);
    expect(email.html).not.toMatch(/<style\b/i);
    expect(email.html).not.toMatch(/<script\b/i);
    expect(email.html).not.toMatch(/url\(|@import|@font-face/i);
    expect(email.html).not.toMatch(/\bsrc=/i);
  });

  it("links the button to the expected URL, and shows the plain link too", () => {
    const escaped = url.replace(/&/g, "&amp;");
    const hrefs = [...email.html.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1]);
    expect(hrefs).toEqual([escaped, escaped]);
    expect(email.html).toContain(`>${escaped}</a>`);
    expect(email.text).toContain(url);
  });

  it("uses the shared layout: light scheme only, hidden preheader, 600px card", () => {
    expect(email.html).toContain('<meta name="color-scheme" content="light only">');
    expect(email.html).toMatch(/<div style="display:none;[^"]*mso-hide:all;/);
    expect(email.html).toContain('width="600"');
    expect(email.html).toContain("background-color:#FB8500");
    expect(email.html).toContain(`lang="${language}"`);
  });

  it("is right-to-left in Arabic only", () => {
    const dir = language === "ar" ? "rtl" : "ltr";
    expect(email.html).toContain(`<html lang="${language}" dir="${dir}"`);
    expect(email.html).toContain(`<body dir="${dir}"`);
    if (language === "ar") {
      expect(email.html).toContain("text-align:right");
      expect(email.html).toContain("font-family:Tahoma, Arial, Helvetica, sans-serif");
      expect(email.html).not.toContain("text-align:left");
    } else {
      expect(email.html).not.toContain('dir="rtl"');
    }
  });
});

describe("template content", () => {
  it("the verification email mentions the 24-hour expiry and the ignore line", () => {
    const en = emailTemplates.verification("en", "Alex", urls.verification);
    expect(en.text).toContain("This link expires in 24 hours");
    expect(en.text).toContain("If you didn't create this account, you can ignore this email.");
    for (const language of languages) {
      expect(emailTemplates.verification(language, "Alex", urls.verification).text).toContain("24");
    }
  });

  it("the welcome email has three numbered points, a tip and the Open NoteSpark button", () => {
    const en = emailTemplates.welcome("en", "Alex", urls.welcome);
    expect(en.text).toMatch(/1\. .+\n2\. .+\n3\. .+/);
    expect(en.text).toContain("Personal space");
    expect(en.html).toContain(">Open NoteSpark</a>");
  });

  it("refuses links that are not http or https", () => {
    expect(() => emailTemplates.welcome("en", "Alex", "javascript:alert(1)")).toThrow();
    expect(() =>
      renderEmail({
        language: "en",
        subject: "s",
        preheader: "p",
        heading: "h",
        greeting: "g",
        blocks: [],
        button: { label: "b", url: "data:text/html,hi" },
        linkFallback: "l",
        footer: [],
      }),
    ).toThrow();
  });
});
