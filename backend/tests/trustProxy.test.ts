import request from "supertest";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

// TRUST_PROXY decides which address the rate limiters see. The IP limiters are off in tests,
// so each case loads a fresh app with NODE_ENV=development, and uses the login limiter
// (10 per 15 minutes per IP) with an empty body: rejected by validation, nothing reaches the
// database. The environment is restored afterwards.

const saved = { NODE_ENV: process.env.NODE_ENV, TRUST_PROXY: process.env.TRUST_PROXY };
const loaded: { $disconnect: () => Promise<void> }[] = [];

async function loadApp(trustProxy: string | undefined) {
  vi.resetModules();
  process.env.NODE_ENV = "development";
  if (trustProxy === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = trustProxy;
  try {
    const { app } = await import("../src/app");
    const { prisma } = await import("../src/lib/prismaClient");
    loaded.push(prisma);
    return app;
  } finally {
    process.env.NODE_ENV = saved.NODE_ENV;
  }
}

const login = (app: Parameters<typeof request>[0], forwardedFor?: string) => {
  const req = request(app).post("/api/auth/login");
  return (forwardedFor ? req.set("X-Forwarded-For", forwardedFor) : req).send({});
};

async function useUp(app: Parameters<typeof request>[0], forwardedFor?: string) {
  for (let i = 0; i < 10; i += 1) expect((await login(app, forwardedFor)).status).toBe(400);
}

afterEach(() => {
  if (saved.TRUST_PROXY === undefined) delete process.env.TRUST_PROXY;
  else process.env.TRUST_PROXY = saved.TRUST_PROXY;
  vi.restoreAllMocks();
});

afterAll(async () => {
  await Promise.all(loaded.map((p) => p.$disconnect()));
});

describe("TRUST_PROXY", () => {
  it("with one hop, each client behind the proxy is limited separately", async () => {
    const app = await loadApp("1");
    expect(app.get("trust proxy")).toBe(1);
    await useUp(app, "203.0.113.10");
    expect((await login(app, "203.0.113.10")).status).toBe(429);
    // Another client through the same proxy still gets through.
    expect((await login(app, "203.0.113.20")).status).toBe(400);
  });

  it("with one hop, a forged X-Forwarded-For does not get a client a new counter", async () => {
    const app = await loadApp("1");
    await useUp(app, "203.0.113.30");
    // The proxy appends the real address last; whatever the client wrote before it is ignored.
    expect((await login(app, "198.51.100.1, 203.0.113.30")).status).toBe(429);
  });

  it("by default (0) the header is ignored: everyone behind one proxy shares a counter", async () => {
    // express-rate-limit warns once about the untrusted header.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const app = await loadApp(undefined);
    expect(app.get("trust proxy")).toBe(0);
    await useUp(app, "203.0.113.40");
    expect((await login(app, "203.0.113.50")).status).toBe(429);
  });

  it("refuses to start with a value that is not a hop count", async () => {
    await expect(loadApp("two")).rejects.toThrow("TRUST_PROXY must be a whole number");
    await expect(loadApp("true")).rejects.toThrow("TRUST_PROXY must be a whole number");
  });
});
