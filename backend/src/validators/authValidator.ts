import { z } from "zod";

const email = z
  .string({ error: "Enter a valid email address." })
  .trim()
  .toLowerCase()
  .max(254, "Enter a valid email address.")
  .pipe(z.email("Enter a valid email address."));

const language = z.enum(["en", "fr", "ar"], { error: "Choose English, French or Arabic." }).optional();

export const password = z
  .string({ error: "Use a password that meets all the requirements." })
  .min(8, "Use a password that meets all the requirements.")
  .regex(/[A-Z]/, "Use a password that meets all the requirements.")
  .regex(/[a-z]/, "Use a password that meets all the requirements.")
  .regex(/[0-9]/, "Use a password that meets all the requirements.")
  // bcrypt only uses the first 72 bytes of a password.
  .refine((value) => Buffer.byteLength(value) <= 72, "Use a shorter password.");

export const registerSchema = z
  .object({
    firstName: z
      .string({ error: "Enter your first name." })
      .trim()
      .min(1, "Enter your first name.")
      .max(100),
    lastName: z
      .string({ error: "Enter your last name." })
      .trim()
      .min(1, "Enter your last name.")
      .max(100),
    email,
    password,
    confirmPassword: z.string({ error: "Passwords do not match" }),
    // The UI language at sign-up; used for emails.
    language,
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const loginSchema = z.object({
  email,
  password: z.string({ error: "Enter your password." }).min(1, "Enter your password.").max(1024),
});

// Same fields as login: the account's email and password.
export const reactivateSchema = loginSchema;

export const googleSchema = z.object({
  credential: z
    .string({ error: "Google sign-in failed. Please try again." })
    .min(1, "Google sign-in failed. Please try again.")
    .max(10_000, "Google sign-in failed. Please try again."),
  // The UI language, saved for a new user created by this sign-in.
  language,
});

export const verifyEmailSchema = z.object({
  token: z
    .string({ error: "This verification link is invalid." })
    .trim()
    // 32 random bytes in base64url are 43 characters.
    .regex(/^[A-Za-z0-9_-]{43}$/, "This verification link is invalid."),
});

export const resendVerificationSchema = z.object({ email });

// Same response for every address, so only the format is checked here.
export const forgotPasswordSchema = z.object({ email, language });

export const resetPasswordSchema = z
  .object({
    // Only the type and size are checked here; the format is checked with the token itself,
    // so a malformed link gets the same TOKEN_INVALID code as an unknown one.
    token: z
      .string({ error: "This reset link is invalid." })
      .trim()
      .max(256, "This reset link is invalid."),
    password,
    confirmPassword: z.string({ error: "Passwords do not match" }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

// An app code or a recovery code, as typed (spaces and dashes are ignored later).
export const twoFactorCodeSchema = z.strictObject(
  { code: z.string({ error: "Enter your code." }).trim().min(1, "Enter your code.").max(64, "Enter your code.") },
  { error: "Invalid request." },
);
export const twoFactorLinkSchema = z.strictObject(
  { token: z.string({ error: "This link is no longer valid." }).regex(/^[A-Za-z0-9_-]{43}$/, "This link is no longer valid.") },
  { error: "Invalid request." },
);

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type ReactivateInput = z.infer<typeof reactivateSchema>;
export type GoogleInput = z.infer<typeof googleSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;
