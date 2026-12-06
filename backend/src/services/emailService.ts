import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { envConfig } from "../config/envConfig";

// Every email the app sends goes through sendEmail. Three transports (EMAIL_PROVIDER):
// - "smtp" (default): nodemailer, Mailpit in development;
// - "resend-api": Resend's HTTP API (recommended in production, see DEPLOYMENT.md);
// - "brevo-api": Brevo's HTTP API.
// The HTTP APIs work on hosts that block outbound SMTP.
// Callers send in the background and log only a generic reason: never the recipient, the
// subject, the content or a provider's response. Failures are not retried (a retry after a
// timeout could send the same email twice).

export const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";
export const RESEND_API_URL = "https://api.resend.com/emails";
export const EMAIL_TIMEOUT_MS = 10_000;

// A failure without details: the message holds only the kind of failure (and an HTTP status).
export class EmailSendError extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "EmailSendError";
  }
}

// SMTP options. In production, port 465 is TLS from the start (secure) and other ports must
// upgrade with STARTTLS (requireTLS), so mail never goes out in clear text.
export function smtpTransportOptions(
  smtp: { host: string; port: number; user: string; pass: string },
  isProduction: boolean,
): SMTPTransport.Options {
  const secure = smtp.port === 465;
  return {
    host: smtp.host,
    port: smtp.port,
    secure,
    ...(isProduction && !secure ? { requireTLS: true } : {}),
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass } : undefined,
    connectionTimeout: EMAIL_TIMEOUT_MS,
    greetingTimeout: EMAIL_TIMEOUT_MS,
    socketTimeout: EMAIL_TIMEOUT_MS * 2,
  };
}

// "NoteSpark <no-reply@example.com>" or "no-reply@example.com" -> Brevo's sender object.
export function parseSender(from: string): { name?: string; email: string } {
  const match = /^\s*(.*?)\s*<\s*([^<>\s]+)\s*>\s*$/.exec(from);
  if (match) return match[1] ? { name: match[1].replace(/^"|"$/g, ""), email: match[2] } : { email: match[2] };
  return { email: from.trim() };
}

let transporter: { key: string; transport: Transporter } | null = null;

// Created on first use, so the API starts even when no mail server is reachable.
function getTransporter(): Transporter {
  const options = smtpTransportOptions(envConfig.smtp, envConfig.isProduction);
  const key = JSON.stringify(options);
  if (transporter?.key !== key) transporter = { key, transport: nodemailer.createTransport(options) };
  return transporter.transport;
}

// One POST to an email API, with a timeout. No retry; the response body is never read (it can
// echo the request), and errors carry only a generic reason.
async function postEmail(url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { accept: "application/json", "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(EMAIL_TIMEOUT_MS),
    });
  } catch (error) {
    throw new EmailSendError(error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network error");
  }
  if (!response.ok) throw new EmailSendError(`provider responded ${response.status}`);
}

async function sendWithResend(to: string, subject: string, html: string, text: string): Promise<void> {
  const apiKey = envConfig.email.resendApiKey;
  if (!apiKey) throw new EmailSendError("RESEND_API_KEY is not set");
  await postEmail(RESEND_API_URL, { authorization: `Bearer ${apiKey}` }, { from: envConfig.email.from, to: [to], subject, html, text });
}

async function sendWithBrevo(to: string, subject: string, html: string, text: string): Promise<void> {
  const apiKey = envConfig.email.brevoApiKey;
  if (!apiKey) throw new EmailSendError("BREVO_API_KEY is not set");
  await postEmail(BREVO_API_URL, { "api-key": apiKey }, {
    sender: parseSender(envConfig.email.from),
    to: [{ email: to }],
    subject,
    htmlContent: html,
    textContent: text,
  });
}

export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  const provider = envConfig.email.provider;
  if (provider === "resend-api") return sendWithResend(to, subject, html, text);
  if (provider === "brevo-api") return sendWithBrevo(to, subject, html, text);
  await getTransporter().sendMail({ from: envConfig.email.from, to, subject, html, text });
}
