import { describe, expect, it } from "vitest";
import { productionConfigProblems } from "../src/config/productionChecks";

// A complete, valid production environment (throwaway values).
const valid = {
  NODE_ENV: "production",
  JWT_SECRET: "x".repeat(48),
  DATABASE_URL: "postgresql://user:pw@db.example:5432/app?sslmode=require",
  FRONTEND_URL: "https://notespark.example",
  TRUST_PROXY: "2",
  EMAIL_PROVIDER: "brevo-api",
  BREVO_API_KEY: "throwaway-key",
  EMAIL_FROM: "NoteSpark <no-reply@notespark.example>",
  AI_SERVICE_URL: "http://ai-service.railway.internal:5000",
  AI_SERVICE_TOKEN: "throwaway-token",
};
const problems = (changes: Record<string, string | undefined>) => productionConfigProblems({ ...valid, ...changes });

describe("productionConfigProblems", () => {
  it("accepts a complete production environment", () => {
    expect(productionConfigProblems(valid)).toEqual([]);
  });

  it("accepts SMTP with a real server and credentials, and no AI service", () => {
    expect(
      problems({ EMAIL_PROVIDER: "smtp", BREVO_API_KEY: undefined, SMTP_HOST: "smtp-relay.brevo.com", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASS: "p", AI_SERVICE_URL: undefined, AI_SERVICE_TOKEN: undefined }),
    ).toEqual([]);
  });

  it("PROXY_SECRET is optional, but not when short, and its value is never shown", () => {
    expect(problems({ PROXY_SECRET: "y".repeat(32) })).toEqual([]);
    const found = problems({ PROXY_SECRET: "short-value" });
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("PROXY_SECRET");
    expect(found[0]).not.toContain("short-value");
  });

  it("accepts Resend with an API key and a sender", () => {
    expect(problems({ EMAIL_PROVIDER: "resend-api", BREVO_API_KEY: undefined, RESEND_API_KEY: "re_throwaway", EMAIL_FROM: "NoteSpark <noreply@mail.notespark.example>" })).toEqual([]);
  });

  it("requires RESEND_API_KEY and EMAIL_FROM with resend-api, naming them without their values", () => {
    const found = problems({ EMAIL_PROVIDER: "resend-api", BREVO_API_KEY: "brevo-value-not-used", RESEND_API_KEY: "  ", EMAIL_FROM: "" });
    expect(found.some((p) => p.includes("RESEND_API_KEY is missing"))).toBe(true);
    expect(found.some((p) => p.includes("EMAIL_FROM must be set"))).toBe(true);
    expect(found.join("\n").includes("brevo-value-not-used")).toBe(false);
    // No SMTP or Brevo requirement for this provider.
    expect(found.some((p) => p.includes("SMTP") || p.includes("BREVO"))).toBe(false);
  });

  it("still refuses SMTP on the Mailpit host when another provider's key is present", () => {
    const found = problems({ EMAIL_PROVIDER: "smtp", RESEND_API_KEY: "re_throwaway", SMTP_HOST: "mailpit", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASS: "p" });
    expect(found.some((p) => p.includes("SMTP_HOST must be set"))).toBe(true);
  });

  it.each([
    ["a short JWT_SECRET", { JWT_SECRET: "too-short" }, "JWT_SECRET must be at least 32"],
    ["no DATABASE_URL", { DATABASE_URL: undefined }, "DATABASE_URL is missing"],
    ["no FRONTEND_URL", { FRONTEND_URL: "" }, "FRONTEND_URL is missing"],
    ["an http FRONTEND_URL", { FRONTEND_URL: "http://notespark.example" }, "FRONTEND_URL must start with https://"],
    ["no TRUST_PROXY", { TRUST_PROXY: undefined }, "TRUST_PROXY must be set explicitly"],
    ["a TRUST_PROXY that is not a number", { TRUST_PROXY: "true" }, "TRUST_PROXY must be a whole number"],
    ["no EMAIL_FROM", { EMAIL_FROM: undefined }, "EMAIL_FROM must be set"],
    ["the development EMAIL_FROM", { EMAIL_FROM: "NoteSpark <no-reply@notespark.local>" }, "EMAIL_FROM must be set"],
    ["an unknown EMAIL_PROVIDER", { EMAIL_PROVIDER: "carrier-pigeon" }, "EMAIL_PROVIDER must be one of"],
    ["brevo-api without a key", { BREVO_API_KEY: "" }, "BREVO_API_KEY is missing"],
    ["SMTP with the Mailpit defaults", { EMAIL_PROVIDER: "smtp", SMTP_HOST: "mailpit", SMTP_PORT: "1025", SMTP_USER: "u", SMTP_PASS: "p" }, "SMTP_HOST must be set"],
    ["SMTP with no host (the Mailpit default)", { EMAIL_PROVIDER: "smtp", SMTP_PORT: "587", SMTP_USER: "u", SMTP_PASS: "p" }, "SMTP_HOST must be set"],
    ["SMTP on the Mailpit port", { EMAIL_PROVIDER: "smtp", SMTP_HOST: "smtp.example", SMTP_PORT: "1025", SMTP_USER: "u", SMTP_PASS: "p" }, "SMTP_PORT must be set"],
    ["SMTP without credentials", { EMAIL_PROVIDER: "smtp", SMTP_HOST: "smtp.example", SMTP_PORT: "587" }, "SMTP_USER and SMTP_PASS are required"],
    ["an AI service on localhost", { AI_SERVICE_URL: "http://localhost:5000" }, "AI_SERVICE_URL must not point to localhost"],
    ["an AI service on 127.0.0.1", { AI_SERVICE_URL: "http://127.0.0.1:5000" }, "AI_SERVICE_URL must not point to localhost"],
    ["an AI service without a token", { AI_SERVICE_TOKEN: "" }, "AI_SERVICE_TOKEN is required"],
    ["an invalid AI_SERVICE_URL", { AI_SERVICE_URL: "not a url" }, "AI_SERVICE_URL is not a valid URL"],
  ])("refuses %s", (_name, changes, message) => {
    const found = problems(changes);
    expect(found.some((p) => p.includes(message))).toBe(true);
  });

  it("names the variables but never prints their values", () => {
    const secrets = { JWT_SECRET: "short-secret-value", SMTP_PASS: "pass-value-123", FRONTEND_URL: "http://private-host.example" };
    const text = problems({ ...secrets, EMAIL_PROVIDER: "smtp", SMTP_HOST: "mailpit" }).join("\n");
    for (const v of Object.values(secrets)) expect(text).not.toContain(v);
  });
});
