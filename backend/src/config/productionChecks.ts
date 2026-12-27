import { DEV_EMAIL_FROM, DEV_SMTP_HOST, DEV_SMTP_PORT, EMAIL_PROVIDERS } from "./defaults";

// Settings a production server must have (NODE_ENV=production only; never in development or
// tests). Returns one plain message per problem, naming the variable but never its value.
// server.ts prints them and exits before the API starts.

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]);
const MIN_JWT_SECRET = 32;
const MIN_PROXY_SECRET = 32;

type Env = Record<string, string | undefined>;
const value = (env: Env, name: string) => env[name]?.trim() ?? "";

export function productionConfigProblems(env: Env): string[] {
  const problems: string[] = [];

  if (value(env, "JWT_SECRET").length < MIN_JWT_SECRET) {
    problems.push(`JWT_SECRET must be at least ${MIN_JWT_SECRET} characters long (a long random value).`);
  }
  if (!value(env, "DATABASE_URL")) problems.push("DATABASE_URL is missing.");

  const frontendUrl = value(env, "FRONTEND_URL");
  if (!frontendUrl) problems.push("FRONTEND_URL is missing (the site's public address, used in email links and CORS).");
  else if (!frontendUrl.startsWith("https://")) problems.push("FRONTEND_URL must start with https://.");

  const trustProxy = value(env, "TRUST_PROXY");
  if (!trustProxy) problems.push("TRUST_PROXY must be set explicitly (a number of proxy hops; see DEPLOYMENT.md).");
  else if (!/^\d+$/.test(trustProxy)) problems.push("TRUST_PROXY must be a whole number of proxy hops.");

  // Optional; it is set on the website first, then here (DEPLOYMENT.md).
  const proxySecret = value(env, "PROXY_SECRET");
  if (proxySecret && proxySecret.length < MIN_PROXY_SECRET) {
    problems.push(`PROXY_SECRET must be at least ${MIN_PROXY_SECRET} characters long (a long random value).`);
  }

  const provider = value(env, "EMAIL_PROVIDER").toLowerCase() || "smtp";
  const from = value(env, "EMAIL_FROM");
  if (!from || from === DEV_EMAIL_FROM) problems.push("EMAIL_FROM must be set to a verified sender address.");
  if (!(EMAIL_PROVIDERS as readonly string[]).includes(provider)) {
    problems.push(`EMAIL_PROVIDER must be one of: ${EMAIL_PROVIDERS.join(", ")}.`);
  } else if (provider === "resend-api") {
    if (!value(env, "RESEND_API_KEY")) problems.push("RESEND_API_KEY is missing (EMAIL_PROVIDER=resend-api).");
  } else if (provider === "brevo-api") {
    if (!value(env, "BREVO_API_KEY")) problems.push("BREVO_API_KEY is missing (EMAIL_PROVIDER=brevo-api).");
  } else {
    const host = value(env, "SMTP_HOST");
    if (!host || host === DEV_SMTP_HOST) problems.push("SMTP_HOST must be set to a real mail server (not the Mailpit default).");
    if (!value(env, "SMTP_PORT") || Number(value(env, "SMTP_PORT")) === DEV_SMTP_PORT) {
      problems.push("SMTP_PORT must be set (587 or 465), not the Mailpit default.");
    }
    if (!value(env, "SMTP_USER") || !env.SMTP_PASS) problems.push("SMTP_USER and SMTP_PASS are required.");
  }

  // The AI service is optional; when its address is given it must be reachable and protected.
  const aiUrl = value(env, "AI_SERVICE_URL");
  if (aiUrl) {
    let host = "";
    try {
      host = new URL(aiUrl).hostname.toLowerCase();
    } catch {
      problems.push("AI_SERVICE_URL is not a valid URL.");
    }
    if (host && LOCAL_HOSTS.has(host)) problems.push("AI_SERVICE_URL must not point to localhost in production.");
    if (!value(env, "AI_SERVICE_TOKEN")) problems.push("AI_SERVICE_TOKEN is required when AI_SERVICE_URL is set.");
  }

  return problems;
}
