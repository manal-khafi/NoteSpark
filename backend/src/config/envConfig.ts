import { AI_SERVICE_TIMEOUT_DEFAULT_MS, AI_SERVICE_TIMEOUT_MAX_MS, DEV_AI_SERVICE_URL, DEV_EMAIL_FROM, DEV_SMTP_HOST, DEV_SMTP_PORT, EMAIL_PROVIDERS, type EmailProvider } from "./defaults";
import { parseTwoFactorKey } from "./twoFactorKey";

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
  // Shared with the website (Vercel): only requests carrying it are answered. Empty = no check.
  get proxySecret(): string {
    return process.env.PROXY_SECRET?.trim() || "";
  },
  // Encrypts authenticator secrets; null = two-factor can't be turned on. Checked at startup
  // (server.ts), read on each use.
  get twoFactorKey(): Buffer | null {
    return parseTwoFactorKey(process.env.TWO_FACTOR_KEY);
  },
  // Optional: without it only Google sign-in is unavailable (503). Read on each use.
  get googleClientId(): string {
    return process.env.GOOGLE_CLIENT_ID?.trim() || "";
  },
  // Outgoing mail (emailService.ts), read on each use. EMAIL_PROVIDER: "smtp" (default),
  // "resend-api" or "brevo-api" (HTTP APIs, for hosts that block outbound SMTP). The SMTP defaults send to
  // the Mailpit container used in development.
  email: {
    get provider(): EmailProvider {
      const raw = process.env.EMAIL_PROVIDER?.trim().toLowerCase() || "smtp";
      if (!(EMAIL_PROVIDERS as readonly string[]).includes(raw)) {
        throw new Error(`EMAIL_PROVIDER must be one of: ${EMAIL_PROVIDERS.join(", ")}.`);
      }
      return raw as EmailProvider;
    },
    get from(): string {
      return process.env.EMAIL_FROM?.trim() || DEV_EMAIL_FROM;
    },
    get brevoApiKey(): string {
      return process.env.BREVO_API_KEY?.trim() || "";
    },
    get resendApiKey(): string {
      return process.env.RESEND_API_KEY?.trim() || "";
    },
  },
  smtp: {
    get host(): string {
      return process.env.SMTP_HOST?.trim() || DEV_SMTP_HOST;
    },
    get port(): number {
      return Number(process.env.SMTP_PORT) || DEV_SMTP_PORT;
    },
    get user(): string {
      return process.env.SMTP_USER?.trim() || "";
    },
    get pass(): string {
      return process.env.SMTP_PASS || "";
    },
  },
  // GET /api/health/client-ip, to choose TRUST_PROXY after deploying. Off unless "true".
  get ipDebug(): boolean {
    return process.env.ENABLE_IP_DEBUG?.trim() === "true";
  },
  // Python Flask AI service (I2). Optional: falls back gracefully if unavailable or unconfigured.
  aiService: {
    // Production uses the AI service only when AI_SERVICE_URL is set (never a localhost default).
    get configured(): boolean {
      return Boolean(process.env.AI_SERVICE_URL?.trim()) || process.env.NODE_ENV !== "production";
    },
    get url(): string {
      return (process.env.AI_SERVICE_URL?.trim() || DEV_AI_SERVICE_URL).replace(/\/+$/, "");
    },
    // How long the backend waits for the AI service before using its own fallback. Default 12 s:
    // above the AI service's total model deadline (LLM_TIMEOUT_SECONDS, 8 s) and at most 18 s,
    // below the browser's 20 s for AI calls (frontend/src/services/noteService.ts).
    get timeoutMs(): number {
      const parsed = Number(process.env.AI_SERVICE_TIMEOUT_MS);
      if (!process.env.AI_SERVICE_TIMEOUT_MS?.trim() || !Number.isFinite(parsed) || parsed < 1000) return AI_SERVICE_TIMEOUT_DEFAULT_MS;
      return Math.min(parsed, AI_SERVICE_TIMEOUT_MAX_MS);
    },
    get token(): string {
      return process.env.AI_SERVICE_TOKEN?.trim() || "";
    },
  },
};
