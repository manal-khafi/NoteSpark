function readJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "JWT_SECRET is missing. Set it in backend/.env (see backend/.env.example) before starting the API.",
    );
  }
  return secret;
}

// How many proxies stand in front of the API (Express "trust proxy" as a hop count). The
// rate limiters key on req.ip, which is then read from X-Forwarded-For, counting back this many
// hops. 0 (the default) trusts no header: req.ip is the connecting address.
function readTrustProxy(): number {
  const raw = process.env.TRUST_PROXY?.trim();
  if (!raw) return 0;
  const hops = Number(raw);
  if (!Number.isInteger(hops) || hops < 0 || hops > 10) {
    throw new Error("TRUST_PROXY must be a whole number of proxy hops between 0 and 10.");
  }
  return hops;
}

export const envConfig = {
  isProduction: process.env.NODE_ENV === "production",
  isTest: process.env.NODE_ENV === "test",
  frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
  jwtSecret: readJwtSecret(),
  trustProxy: readTrustProxy(),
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
  // Python Flask AI service (I2). Optional: falls back gracefully if unavailable or unconfigured.
  aiService: {
    get url(): string {
      return (process.env.AI_SERVICE_URL?.trim() || "http://localhost:5000").replace(/\/+$/, "");
    },
    get timeoutMs(): number {
      const parsed = Number(process.env.AI_SERVICE_TIMEOUT_MS);
      return Number.isFinite(parsed) && parsed >= 1000 ? parsed : 8_000;
    },
    get token(): string {
      return process.env.AI_SERVICE_TOKEN?.trim() || "";
    },
  },
};
