import { z } from "zod";

const email = z
  .string({ error: "Enter a valid email address." })
  .trim()
  .toLowerCase()
  .max(254, "Enter a valid email address.")
  .pipe(z.email("Enter a valid email address."));

const password = z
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
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords do not match",
    path: ["confirmPassword"],
  });

export const loginSchema = z.object({
  email,
  password: z.string({ error: "Enter your password." }).min(1, "Enter your password.").max(1024),
});

export const googleSchema = z.object({
  credential: z
    .string({ error: "Google sign-in failed. Please try again." })
    .min(1, "Google sign-in failed. Please try again.")
    .max(10_000, "Google sign-in failed. Please try again."),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type GoogleInput = z.infer<typeof googleSchema>;
