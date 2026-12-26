import type { Language } from "@prisma/client";
import { envConfig } from "../config/envConfig";
import { welcomeEmail } from "../templates/emailTemplates";
import { sendEmail } from "./emailService";

export type WelcomeRecipient = {
  email: string;
  firstName: string;
  preferredLanguage: Language;
};

// Sent once, when an account becomes verified: after verify-email, when Google sign-in
// creates a new user, when Google sign-in links (and so verifies) an unverified account, or
// when a password reset verifies an unverified account.
// Callers do not wait for it, and it never throws: a failure is logged without any details
// (no address or content), and verification or login carries on.
export function sendWelcomeEmailInBackground(user: WelcomeRecipient): Promise<void> {
  return (async () => {
    // /login: "/" is the public landing page for visitors without a session; signed-in users
    // still get the app from /login.
    const appUrl = new URL("/login", envConfig.frontendUrl).toString();
    const { subject, html, text } = welcomeEmail(user.preferredLanguage, user.firstName, appUrl);
    await sendEmail(user.email, subject, html, text);
  })().catch((error: unknown) => {
    // Not retried, by design: there is no queue or outbox. The user can use the app normally
    // without this email.
    console.error("Welcome email could not be sent:", error instanceof Error ? error.name : typeof error);
  });
}
