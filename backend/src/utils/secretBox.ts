import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

// AES-256-GCM. The user id is authenticated with the text: a value copied to another account's
// row doesn't decrypt there. Format: v1.<iv>.<tag>.<data>, base64url.
const context = (userId: number) => Buffer.from(`two-factor:${userId}`);

export function seal(text: string, userId: number, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(context(userId));
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return ["v1", ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64url"))].join(".");
}

// Throws if the key, the account or the value is not the right one.
export function open(sealed: string, userId: number, key: Buffer): string {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unknown format.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"), { authTagLength: 16 })
    .setAAD(context(userId))
    .setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
