// Development defaults, shared by envConfig.ts and the production checks (productionChecks.ts),
// which refuse to start a production server that still uses them.
export const DEV_SMTP_HOST = "mailpit";
export const DEV_SMTP_PORT = 1025;
export const DEV_EMAIL_FROM = "NoteSpark <no-reply@notespark.local>";
export const DEV_AI_SERVICE_URL = "http://localhost:5000";
export const AI_SERVICE_TIMEOUT_DEFAULT_MS = 12_000;
export const AI_SERVICE_TIMEOUT_MAX_MS = 18_000;
export const EMAIL_PROVIDERS = ["smtp", "brevo-api", "resend-api"] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number];
