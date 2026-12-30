import { z } from "zod";
import { aiLevelSchema } from "./aiValidator";
import { password } from "./authValidator";

// Every schema here is strict: unknown fields (email, passwordHash, isActive, avatarUrl...)
// are refused instead of being ignored, so nothing else can ever be changed through Settings.

const name = (field: string) =>
  z
    .string({ error: `Enter your ${field}.` })
    .trim()
    .min(1, `Enter your ${field}.`)
    .max(100, `Use 100 characters or fewer for your ${field}.`);

export const updateProfileSchema = z
  .strictObject(
    {
      firstName: name("first name").optional(),
      lastName: name("last name").optional(),
      preferredLanguage: z.enum(["en", "fr", "ar"], { error: "Choose English, French or Arabic." }).optional(),
      aiLevel: aiLevelSchema.optional(),
    },
    { error: "Only your name, language and AI level can be changed here." },
  )
  .refine(
    (data) =>
      data.firstName !== undefined ||
      data.lastName !== undefined ||
      data.preferredLanguage !== undefined ||
      data.aiLevel !== undefined,
    { error: "Nothing to update." },
  );

export const changePasswordSchema = z.strictObject(
  {
    // Not checked for strength: it is compared with the stored password. May be empty for a
    // Google-only account, which gets NO_PASSWORD_SET.
    currentPassword: z.string({ error: "Enter your current password." }).max(1024, "Enter your current password."),
    // The same rules as registration.
    newPassword: password,
  },
  { error: "Invalid request." },
);

// Password accounts confirm with their password; Google-only accounts type their own email.
export const deactivateSchema = z.strictObject(
  {
    password: z.string().max(1024).optional(),
    confirmEmail: z.string().trim().toLowerCase().max(254).optional(),
  },
  { error: "Invalid request." },
);

// Exporting, deleting, or changing two-factor: the password, or a fresh Google credential for an account without one.
const identity = {
  password: z.string().max(1024).optional(),
  credential: z.string().max(10_000).optional(),
  // Needed when two-factor is on: an app code or a recovery code.
  code: z.string().max(64).optional(),
};
export const confirmIdentitySchema = z.strictObject(identity, { error: "Invalid request." });

export const DELETE_WORD = "DELETE";
// The word is the same in every language, typed exactly.
export const deleteAccountSchema = z.strictObject(
  { ...identity, confirm: z.literal(DELETE_WORD, { error: "Type DELETE to confirm." }) },
  { error: "Invalid request." },
);

export type ConfirmIdentityInput = z.infer<typeof confirmIdentitySchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type DeactivateInput = z.infer<typeof deactivateSchema>;
