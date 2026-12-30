import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// Authenticator app codes: TOTP (RFC 6238) with the settings every app supports, SHA-1,
// 6 digits, 30 seconds.
export const STEP_SECONDS = 30;
// The code just before and just after the current one are accepted too: a clock may be about
// 30 seconds off, no more.
export const ALLOWED_DRIFT_STEPS = 1;
const DIGITS = 6;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
  }
  return bits ? out + ALPHABET[(value << (5 - bits)) & 31] : out;
}

export function fromBase32(text: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of text) {
    const digit = ALPHABET.indexOf(char);
    if (digit < 0) throw new Error("Invalid base32.");
    value = (value << 5) | digit;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

// 160 random bits, in base32 as authenticator apps expect.
export const newSecret = () => base32(randomBytes(20));

export const stepAt = (now: number) => Math.floor(now / 1000 / STEP_SECONDS);

export function codeForStep(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac("sha1", fromBase32(secret)).update(counter).digest();
  const offset = digest[digest.length - 1] & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 10 ** DIGITS).padStart(DIGITS, "0");
}

// The steps this code is right for, among the accepted ones.
export function matchingSteps(secret: string, code: string, now = Date.now()): number[] {
  if (!/^\d{6}$/.test(code)) return [];
  const current = stepAt(now);
  const matches: number[] = [];
  for (let step = current - ALLOWED_DRIFT_STEPS; step <= current + ALLOWED_DRIFT_STEPS; step++) {
    if (timingSafeEqual(Buffer.from(codeForStep(secret, step)), Buffer.from(code))) matches.push(step);
  }
  return matches;
}

// What the QR code holds.
export function otpauthUri(secret: string, account: string): string {
  const label = `NoteSpark:${account}`;
  return `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=NoteSpark&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
}
