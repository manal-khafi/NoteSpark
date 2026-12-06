import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real email service (the other test files mock it). Brevo's HTTP API through a stubbed
// fetch; SMTP through a mocked nodemailer. No network.

const { sendMail, createTransport } = vi.hoisted(() => {
  const sendMail = vi.fn().mockResolvedValue({});
  return { sendMail, createTransport: vi.fn(() => ({ sendMail })) };
});
vi.mock("nodemailer", () => ({ default: { createTransport } }));

import { BREVO_API_URL, EMAIL_TIMEOUT_MS, EmailSendError, parseSender, sendEmail, smtpTransportOptions } from "../src/services/emailService";

const saved = { ...process.env };
const EMAIL = ["user@example.com", "Subject line", "<p>Hello</p>", "Hello"] as const;

beforeEach(() => {
  sendMail.mockClear();
  createTransport.mockClear();
});
afterEach(() => {
  process.env = { ...saved };
  vi.unstubAllGlobals();
});

describe("Brevo HTTP API (EMAIL_PROVIDER=brevo-api)", () => {
  beforeEach(() => {
    process.env.EMAIL_PROVIDER = "brevo-api";
    process.env.BREVO_API_KEY = "throwaway-key";
    process.env.EMAIL_FROM = "NoteSpark <no-reply@notespark.example>";
  });

  it("posts the sender, recipient, subject, HTML and text with the api-key header and a timeout", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201 });
    vi.stubGlobal("fetch", fetchMock);
    await sendEmail(...EMAIL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(BREVO_API_URL);
    expect(init.method).toBe("POST");
    expect(init.headers["api-key"]).toBe("throwaway-key");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      sender: { name: "NoteSpark", email: "no-reply@notespark.example" },
      to: [{ email: "user@example.com" }],
      subject: "Subject line",
      htmlContent: "<p>Hello</p>",
      textContent: "Hello",
    });
    expect(createTransport).not.toHaveBeenCalled();
  });

  it("fails with a generic error on an error response, without reading it and without retrying", async () => {
    const json = vi.fn();
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 401, json, text: json });
    vi.stubGlobal("fetch", fetchMock);
    const error = await sendEmail(...EMAIL).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EmailSendError);
    expect((error as Error).message).toBe("provider responded 401");
    expect(json).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a timeout or a network error without details, once", async () => {
    const timeout = vi.fn().mockRejectedValue(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }));
    vi.stubGlobal("fetch", timeout);
    await expect(sendEmail(...EMAIL)).rejects.toThrow(/^timeout$/);
    expect(timeout).toHaveBeenCalledTimes(1);
    const down = vi.fn().mockRejectedValue(new Error("getaddrinfo ENOTFOUND api.brevo.com user@example.com"));
    vi.stubGlobal("fetch", down);
    const error = (await sendEmail(...EMAIL).catch((e: unknown) => e)) as Error;
    expect(error.message).toBe("network error");
    expect(error.message).not.toContain("user@example.com");
  });

  it("refuses to send without an API key", async () => {
    process.env.BREVO_API_KEY = "";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(sendEmail(...EMAIL)).rejects.toBeInstanceOf(EmailSendError);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("SMTP (default)", () => {
  it("sends through nodemailer with EMAIL_FROM", async () => {
    delete process.env.EMAIL_PROVIDER;
    process.env.EMAIL_FROM = "NoteSpark <no-reply@notespark.example>";
    await sendEmail(...EMAIL);
    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledWith({ from: "NoteSpark <no-reply@notespark.example>", to: EMAIL[0], subject: EMAIL[1], html: EMAIL[2], text: EMAIL[3] });
  });

  it("refuses an unknown EMAIL_PROVIDER", async () => {
    process.env.EMAIL_PROVIDER = "fax";
    await expect(sendEmail(...EMAIL)).rejects.toThrow("EMAIL_PROVIDER must be one of");
  });

  it("requires STARTTLS on 587 in production, TLS from the start on 465, and has timeouts", () => {
    const base = { host: "smtp.example", user: "u", pass: "p" };
    expect(smtpTransportOptions({ ...base, port: 587 }, true)).toMatchObject({ secure: false, requireTLS: true });
    expect(smtpTransportOptions({ ...base, port: 465 }, true)).toMatchObject({ secure: true });
    expect(smtpTransportOptions({ ...base, port: 465 }, true)).not.toHaveProperty("requireTLS");
    expect(smtpTransportOptions({ ...base, port: 1025 }, false)).not.toHaveProperty("requireTLS");
    expect(smtpTransportOptions({ ...base, port: 587 }, true).connectionTimeout).toBe(EMAIL_TIMEOUT_MS);
    expect(smtpTransportOptions({ host: "mailpit", port: 1025, user: "", pass: "" }, false).auth).toBeUndefined();
  });
});

describe("parseSender", () => {
  it.each([
    ["NoteSpark <no-reply@x.example>", { name: "NoteSpark", email: "no-reply@x.example" }],
    ['"Note Spark" <a@x.example>', { name: "Note Spark", email: "a@x.example" }],
    ["<a@x.example>", { email: "a@x.example" }],
    ["a@x.example", { email: "a@x.example" }],
  ])("%s", (input, expected) => {
    expect(parseSender(input)).toEqual(expected);
  });
});
