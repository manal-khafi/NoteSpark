export const passwordRules = [
  { label: "At least 8 characters", test: (value: string) => value.length >= 8 },
  { label: "One uppercase letter", test: (value: string) => /[A-Z]/.test(value) },
  { label: "One lowercase letter", test: (value: string) => /[a-z]/.test(value) },
  { label: "One number", test: (value: string) => /[0-9]/.test(value) },
];
export const strongPassword = (value: string) => passwordRules.every((rule) => rule.test(value));
export async function passwordDigest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
export type AccountStatus = "active" | "self-deactivated" | "admin-deactivated";
export type Account = {
  firstName: string;
  lastName: string;
  photo: string;
  googleConnected: boolean;
  hasPassword: boolean;
  digest: string;
  status: AccountStatus;
};
export const ownerBlockers = <
  S extends { personal: boolean; owner: string; name: string; members: { email: string }[] },
>(
  spaces: S[],
  email: string,
) =>
  spaces.filter(
    (s) => !s.personal && s.owner === email && s.members.some((m) => m.email !== email),
  );
