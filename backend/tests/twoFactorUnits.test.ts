import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import type { Language } from "@prisma/client";
import { describe, expect, it } from "vitest";
import { TWO_FACTOR_KEY_ERROR, parseTwoFactorKey } from "../src/config/twoFactorKey";
import { DAY_MS, dueReminder, resetStatus } from "../src/services/twoFactorResetState";
import { twoFactorEmails } from "../src/templates/twoFactorEmails";
import { open, seal } from "../src/utils/secretBox";
import { base32, codeForStep, fromBase32, matchingSteps, newSecret, otpauthUri, stepAt } from "../src/utils/totp";

describe("app codes", () => {
  // RFC 6238, appendix B (SHA-1), last 6 of the 8 digits.
  const secret = base32(Buffer.from("12345678901234567890"));
  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1111111111, "050471"],
    [1234567890, "005924"],
    [2000000000, "279037"],
    [20000000000, "353130"],
  ])("matches the official example at %i s", (seconds, code) => {
    expect(codeForStep(secret, stepAt(seconds * 1000))).toBe(code);
  });

  it("accepts a clock 30 seconds off either way, and nothing further", () => {
    const step = 60_000_000;
    // At the start, in the middle and at the end of a 30-second step.
    for (const offset of [0, 15_000, 29_999]) {
      const now = step * 30_000 + offset;
      for (const drift of [-1, 0, 1]) expect(matchingSteps(secret, codeForStep(secret, step + drift), now)).toEqual([step + drift]);
      for (const drift of [-20, -3, -2, 2, 3, 20]) expect(matchingSteps(secret, codeForStep(secret, step + drift), now)).toEqual([]);
    }
  });

  it("refuses anything that isn't 6 digits", () => {
    for (const code of ["", "12345", "1234567", "12345a", " 12345", "١٢٣٤٥٦"]) expect(matchingSteps(secret, code)).toEqual([]);
  });

  it("base32 goes both ways, and secrets are 160 random bits", () => {
    for (let i = 0; i < 50; i++) {
      const bytes = randomBytes(i);
      expect(fromBase32(base32(bytes))).toEqual(bytes);
    }
    expect(newSecret()).toMatch(/^[A-Z2-7]{32}$/);
    expect(newSecret()).not.toBe(newSecret());
    const uri = new URL(otpauthUri("ABC", "a+b@example.test"));
    expect(decodeURIComponent(uri.pathname)).toContain("NoteSpark:a+b@example.test");
    expect(uri.searchParams.get("secret")).toBe("ABC");
  });
});

describe("encryption", () => {
  const key = randomBytes(32);
  it("needs the same key and the same account, and notices changes", () => {
    const sealed = seal("SECRET", 7, key);
    expect(sealed).not.toContain("SECRET");
    expect(seal("SECRET", 7, key)).not.toBe(sealed);
    expect(open(sealed, 7, key)).toBe("SECRET");
    expect(() => open(sealed, 8, key)).toThrow();
    expect(() => open(sealed, 7, randomBytes(32))).toThrow();
    const parts = sealed.split(".");
    parts[3] = Buffer.from("OTHERS").toString("base64url");
    expect(() => open(parts.join("."), 7, key)).toThrow();
    expect(() => open("nonsense", 7, key)).toThrow();
  });
});

describe("TWO_FACTOR_KEY", () => {
  const good = "ab".repeat(32);
  it("is 64 hexadecimal characters, or empty", () => {
    expect(parseTwoFactorKey(good)).toHaveLength(32);
    expect(parseTwoFactorKey(` ${good.toUpperCase()}\n`)).toHaveLength(32);
    for (const empty of [undefined, "", "  "]) expect(parseTwoFactorKey(empty)).toBeNull();
    for (const bad of ["short", good.slice(1), `${good}a`, `${good.slice(1)}g`, `"${good}"`]) {
      expect(() => parseTwoFactorKey(bad)).toThrow(TWO_FACTOR_KEY_ERROR);
    }
  });

  it("a malformed key stops the server at startup without being printed", () => {
    const bad = "not-a-real-key-VISIBLE";
    const run = spawnSync("npx", ["tsx", "src/server.ts"], {
      env: { ...process.env, NODE_ENV: "development", PORT: "0", TWO_FACTOR_KEY: bad },
      encoding: "utf8",
      timeout: 25_000,
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(TWO_FACTOR_KEY_ERROR);
    expect(run.stdout + run.stderr).not.toContain("VISIBLE");
  }, 30_000);
});

describe("reset dates", () => {
  const start = Date.UTC(2031, 0, 1);
  const at = (days: number) => start + days * DAY_MS;
  const row = (extra: object = {}) => ({
    startedAt: new Date(start),
    availableAt: new Date(at(7)),
    halfwayReminderSentAt: null as Date | null,
    finalReminderSentAt: null as Date | null,
    ...extra,
  });

  it("reminds halfway and the day before", () => {
    expect(dueReminder(row(), at(3.4))).toBeNull();
    expect(dueReminder(row(), at(3.5))).toBe("halfway");
    const halfway = { halfwayReminderSentAt: new Date(at(3.5)) };
    expect(dueReminder(row(halfway), at(5.9))).toBeNull();
    expect(dueReminder(row(halfway), at(6))).toBe("final");
    // The server was down at the halfway point: only the last one.
    expect(dueReminder(row(), at(6))).toBe("final");
    expect(dueReminder(row({ finalReminderSentAt: new Date(at(6)) }), at(6.5))).toBeNull();
  });

  it("is ready after 7 days, never before, and for 7 days", () => {
    const sent = row({ finalReminderSentAt: new Date(at(5.96)) });
    expect(resetStatus(sent, at(6.99))).toEqual({ state: "waiting", availableAt: new Date(at(7)) });
    expect(resetStatus(sent, at(7)).state).toBe("ready");
    expect(resetStatus(sent, at(13.99)).state).toBe("ready");
    expect(resetStatus(sent, at(14)).state).toBe("none");
    expect(resetStatus(null, at(1))).toEqual({ state: "none" });
  });

  it("a late last reminder makes the wait longer; without it the reset never gets ready", () => {
    const late = row({ finalReminderSentAt: new Date(at(8)) });
    expect(resetStatus(late, at(8.5))).toEqual({ state: "waiting", availableAt: new Date(at(9)) });
    expect(resetStatus(late, at(9)).state).toBe("ready");
    expect(resetStatus(row(), at(100)).state).toBe("waiting");
  });
});

describe("emails", () => {
  const languages: Language[] = ["en", "fr", "ar"];
  it.each(Object.keys(twoFactorEmails) as (keyof typeof twoFactorEmails)[])("%s in every language", (kind) => {
    const subjects = languages.map((language) => {
      const url = "https://app.notespark.test/two-factor-cancel?token=abc";
      const email = twoFactorEmails[kind](language, "<b>Al</b>", url, new Date("2031-05-06T10:00:00Z"));
      expect(email.html).toContain("&lt;b&gt;Al&lt;/b&gt;");
      expect(email.text).toContain(url);
      expect(email.html + email.text + email.subject).not.toContain("{date}");
      if (["resetStarted", "resetReminder", "resetFinalReminder"].includes(kind)) expect(email.text).toMatch(/2031|٢٠٣١/);
      expect(email.html).not.toMatch(/<img\b|<script\b/i);
      return email.subject;
    });
    expect(new Set(subjects).size).toBe(3);
  });
});
