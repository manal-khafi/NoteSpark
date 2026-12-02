// Helpers for the mocked sendEmail(to, subject, html, text).
// Welcome emails are sent in the background, so tests look emails up by recipient and type
// instead of relying on the order of calls.
type Call = unknown[];

const VERIFY_LINK = /\/verify-email\?token=([A-Za-z0-9_-]{43})/;

export function tokenFromEmail(call: Call | undefined): string {
  const match = VERIFY_LINK.exec(String(call?.[3] ?? ""));
  if (!match) throw new Error("No verification link in the email");
  return match[1];
}

export function verificationEmailsTo(calls: Call[], to: string): Call[] {
  return calls.filter((call) => call[0] === to && VERIFY_LINK.test(String(call[3])));
}

export function welcomeEmailsTo(calls: Call[], to: string): Call[] {
  return calls.filter((call) => call[0] === to && !VERIFY_LINK.test(String(call[3])));
}

// The token from the most recent verification email sent to this address.
export function latestTokenFor(calls: Call[], to: string): string {
  return tokenFromEmail(verificationEmailsTo(calls, to).at(-1));
}

// Lets background work (resend, welcome) finish before checking that nothing more was sent.
export const settle = () => new Promise((resolve) => setTimeout(resolve, 300));
