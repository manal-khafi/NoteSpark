import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { encode } from "uqr";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

test("every two-factor text is in English, French and Arabic", () => {
  const strings = ["./TwoFactorAuth.tsx", "./TwoFactorSettings.tsx", "./services/twoFactorService.ts", "./AccountData.tsx"].flatMap((file) =>
    [...read(file).replace(/^import .*$/gm, "").replace(/\/\/ .*$/gm, "").matchAll(/"((?:[^"\\\n]|\\.)+)"/g)].map((m) => m[1]),
  );
  const auditKeys = [...read("./auditText.ts").matchAll(/t\("([^"]*(?:two-factor|recovery code)[^"]*)"\)/gi)].map((m) => m[1]);
  assert.equal(auditKeys.length, 7);
  // Texts start with a capital (or a digit) and have a space, or are a one-word button.
  const words = ["Copy", "Copied", "Done", "Continue", "Off", "Cancel", "Download"];
  const keys = [...new Set([...strings.filter((s) => (/^[A-Z0-9]/.test(s) && / /.test(s) && !/^M\d|XXXX/.test(s)) || words.includes(s)), ...auditKeys])];
  assert.ok(keys.length > 80, String(keys.length));
  const en = JSON.parse(read("./locales/en.json"));
  for (const lang of ["fr", "ar"]) {
    const catalog = JSON.parse(read(`./locales/${lang}.json`));
    for (const key of keys) {
      assert.equal(en[key], key, `en: ${key}`);
      assert.ok(catalog[key] && catalog[key] !== key, `${lang}: ${key}`);
      assert.deepEqual(catalog[key].match(/\{\w+\}/g)?.sort(), key.match(/\{\w+\}/g)?.sort(), `${lang}: ${key}`);
    }
  }
});

test("the QR code is drawn locally from the whole text", () => {
  const uri = `otpauth://totp/NoteSpark%3Aperson%40example.test?secret=${"A".repeat(32)}&issuer=NoteSpark`;
  const { data, size } = encode(uri, { ecc: "M", border: 4 });
  assert.equal(data.length, size);
  assert.ok(data.slice(0, 4).every((row) => row.every((dark) => !dark)), "quiet zone");
  // The top left finder pattern.
  assert.ok(data[4].slice(4, 11).every(Boolean));
  assert.doesNotMatch(read("./components/QrCode.tsx") + read("./TwoFactorSettings.tsx"), /https?:\/\/|fetch\(|<img/);
});

test("the emailed links have pages", () => {
  for (const page of ["two-factor-reset", "two-factor-cancel"]) {
    assert.ok(existsSync(new URL(`./app/(app)/${page}/page.tsx`, import.meta.url)), page);
  }
});
