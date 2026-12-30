import type { Language } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { renderEmail } from "../src/templates/emailLayout";
import { emailTemplates, invitationEmail } from "../src/templates/emailTemplates";

// Renders templates only: nothing touches the database or sends mail.
const languages: Language[] = ["en", "fr", "ar"];
const hostileName = `<script>alert("x")</script> & O'Brien`;
const urls = {
  verification: "http://localhost:5173/verify-email?token=abc_DEF-123&lang=fr",
  welcome: "https://app.notespark.test/login",
  passwordReset: "http://localhost:5173/reset-password?token=abc_DEF-123&x=1",
  passwordChanged: "https://app.notespark.test/login",
  passwordUpdated: "https://app.notespark.test/forgot-password",
  accountDeleted: "https://app.notespark.test/",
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

  it("the password reset email mentions the 1-hour expiry and that the password will not change", () => {
    const en = emailTemplates.passwordReset("en", "Alex", urls.passwordReset);
    expect(en.subject).toBe("Reset your NoteSpark password");
    expect(en.text).toContain("This link expires in 1 hour");
    expect(en.text).toContain(
      "If you didn't request this, you can ignore this email. Your password will not change.",
    );
    expect(en.html).toContain(">Reset my password</a>");
    expect(en.html).toContain("background-color:#023047"); // navy header
    expect(en.html).toContain("background-color:#FFB703"); // yellow stripe
    expect(en.html).toMatch(/background-color:#FB8500;[^"]*color:#023047;/); // orange button, navy text
    for (const language of languages) {
      expect(emailTemplates.passwordReset(language, "Alex", urls.passwordReset).text).toContain("1");
    }
  });

  it("the password changed email tells the user what to do if it wasn't them", () => {
    const en = emailTemplates.passwordChanged("en", "Alex", urls.passwordChanged);
    expect(en.subject).toBe("Your NoteSpark password was changed");
    expect(en.text).toContain("If this wasn't you, reset your password again.");
    for (const language of languages) {
      const email = emailTemplates.passwordChanged(language, "Alex", urls.passwordChanged);
      for (const body of [email.html, email.text]) {
        expect(body).not.toMatch(/\bsupport\b|\bassistance\b|الدعم/i);
      }
    }
    expect(emailTemplates.passwordChanged("fr", "Alex", urls.passwordChanged).subject).toBe(
      "Votre mot de passe NoteSpark a été modifié",
    );
    expect(emailTemplates.passwordChanged("ar", "Alex", urls.passwordChanged).html).toContain('dir="rtl"');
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

describe.each(languages)("invitation email (%s)", (language) => {
  const url = "http://localhost:5173/invitation?token=abc_DEF-123&x=1";
  const details = {
    inviterName: hostileName,
    workspaceName: `<b>Lab</b> & "Co"`,
    workspaceRole: "member" as const,
    team: { name: "<i>Design</i>", role: "lead" as const },
  };
  const email = invitationEmail(language, details, url);

  it("has a subject, an HTML version and a plain-text version", () => {
    expect(email.subject.trim()).not.toBe("");
    expect(email.html).toMatch(/^<!doctype html>/);
    expect(email.text.trim()).not.toBe("");
  });

  it("escapes the inviter, workspace and team names", () => {
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<b>Lab</b>");
    expect(email.html).not.toContain("<i>Design</i>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).toContain("&lt;b&gt;Lab&lt;/b&gt; &amp; &quot;Co&quot;");
    expect(email.html).toContain("&lt;i&gt;Design&lt;/i&gt;");
  });

  it("links the button and the plain link to the invitation", () => {
    const escaped = url.replace("&", "&amp;");
    expect(email.html.split(`href="${escaped}"`).length - 1).toBe(2);
    expect(email.text).toContain(url);
  });

  it("uses the shared layout: navy header, yellow stripe, orange button with navy text", () => {
    expect(email.html).toContain("background-color:#023047");
    expect(email.html).toContain("height:4px;background-color:#FFB703");
    expect(email.html).toMatch(/background-color:#FB8500;[^"]*color:#023047/);
  });

  it(`is ${language === "ar" ? "right-to-left" : "left-to-right"}`, () => {
    expect(email.html).toContain(`<html lang="${language}" dir="${language === "ar" ? "rtl" : "ltr"}"`);
  });
});

describe("invitation email content", () => {
  const url = "https://app.notespark.test/invitation?token=x";
  const base = { inviterName: "Maya Chen", workspaceName: "Product Lab", workspaceRole: "admin" as const };

  it("names the workspace, inviter, role and team, with the 7-day expiry and the ignore line", () => {
    const email = invitationEmail("en", { ...base, team: { name: "Design", role: "lead" } }, url);
    expect(email.subject).toBe("You're invited to join Product Lab on NoteSpark");
    for (const text of [
      "Accept invitation",
      "Maya Chen",
      "Product Lab",
      "Admin",
      "Design · Team Lead",
      "This invitation expires in 7 days.",
      "If you weren't expecting this, you can ignore this email.",
    ]) {
      expect(email.text).toContain(text);
    }
  });

  it("leaves the team line out when no team was chosen", () => {
    expect(invitationEmail("en", { ...base, team: null }, url).text).not.toContain("Team:");
  });

  it("is translated", () => {
    expect(invitationEmail("fr", { ...base, team: null }, url).text).toContain("Accepter l’invitation");
    expect(invitationEmail("fr", { ...base, team: null }, url).text).toContain("Administrateur");
    expect(invitationEmail("ar", { ...base, team: null }, url).text).toContain("قبول الدعوة");
  });
});

describe("password updated (Settings) email content", () => {
  const url = "https://app.notespark.test/forgot-password";

  it("says this device stays logged in and links to the forgot-password page", () => {
    const en = emailTemplates.passwordUpdated("en", "Alex", url);
    expect(en.subject).toBe("Your NoteSpark password was changed");
    expect(en.text).toContain("If this wasn't you, reset your password now.");
    expect(en.text).toContain("Every other device has been logged out.");
    expect(en.text).toContain("Reset my password");
    expect(en.text).toContain(url);
  });

  it("is translated, and right-to-left in Arabic", () => {
    expect(emailTemplates.passwordUpdated("fr", "Alex", url).text).toContain("Réinitialiser mon mot de passe");
    const ar = emailTemplates.passwordUpdated("ar", "Alex", url);
    expect(ar.text).toContain("إعادة تعيين كلمة المرور");
    expect(ar.html).toContain('dir="rtl"');
  });
});

