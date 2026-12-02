import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { envConfig } from "../config/envConfig";

let transporter: Transporter | null = null;

// Created on first use, so the API starts even when no mail server is reachable.
function getTransporter(): Transporter {
  const { host, port, user, pass } = envConfig.smtp;
  transporter ??= nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: user ? { user, pass } : undefined,
  });
  return transporter;
}

// Every email the app sends goes through here. Never log the recipient's content.
export async function sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  await getTransporter().sendMail({ from: envConfig.smtp.from, to, subject, html, text });
}
