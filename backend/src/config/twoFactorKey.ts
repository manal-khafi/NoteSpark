// TWO_FACTOR_KEY encrypts the authenticator secrets (AES-256: 32 bytes, as 64 hex characters).
// Empty = two-factor can't be turned on. The error never contains the value.
export const TWO_FACTOR_KEY_ERROR =
  "TWO_FACTOR_KEY must be exactly 64 hexadecimal characters (create one with: openssl rand -hex 32).";

export function parseTwoFactorKey(raw: string | undefined): Buffer | null {
  const value = raw?.trim();
  if (!value) return null;
  if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error(TWO_FACTOR_KEY_ERROR);
  return Buffer.from(value, "hex");
}
