function readJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "JWT_SECRET is missing. Set it in backend/.env (see backend/.env.example) before starting the API.",
    );
  }
  return secret;
}

export const envConfig = {
  isProduction: process.env.NODE_ENV === "production",
  isTest: process.env.NODE_ENV === "test",
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
  jwtSecret: readJwtSecret(),
  // Optional: without it only Google sign-in is unavailable (503). Read on each use.
  get googleClientId(): string {
    return process.env.GOOGLE_CLIENT_ID?.trim() || "";
  },
  // Outgoing mail. The defaults send to the Mailpit container used in development.
  smtp: {
    host: process.env.SMTP_HOST?.trim() || "mailpit",
    port: Number(process.env.SMTP_PORT) || 1025,
    user: process.env.SMTP_USER?.trim() || "",
    pass: process.env.SMTP_PASS || "",
    from: process.env.EMAIL_FROM?.trim() || "NoteSpark <no-reply@notespark.local>",
  },
};
