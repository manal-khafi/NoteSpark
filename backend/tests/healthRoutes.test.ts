import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";
import { resetAiDiagnosisCache } from "../src/services/aiService";

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.ENABLE_IP_DEBUG;
});

describe("health", () => {
  it("liveness answers without login, without details, not cached", async () => {
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("readiness checks the database", async () => {
    const res = await request(app).get("/api/health/ready");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("readiness is 503 without details when the database fails", async () => {
    vi.spyOn(prisma, "$queryRaw").mockRejectedValueOnce(new Error("connection refused at db.internal:5432"));
    const res = await request(app).get("/api/health/ready");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: "unavailable" });
  });

  it("readiness is 503 when the database is too slow", async () => {
    vi.spyOn(prisma, "$queryRaw").mockReturnValueOnce(new Promise(() => undefined) as never);
    const res = await request(app).get("/api/health/ready");
    expect(res.status).toBe(503);
  }, 10_000);

  it("client-ip does not exist unless ENABLE_IP_DEBUG=true", async () => {
    expect((await request(app).get("/api/health/client-ip")).status).toBe(404);
    process.env.ENABLE_IP_DEBUG = "yes";
    expect((await request(app).get("/api/health/client-ip")).status).toBe(404);
  });

  it("client-ip, when enabled, returns only req.ip and the number of X-Forwarded-For entries", async () => {
    process.env.ENABLE_IP_DEBUG = "true";
    const res = await request(app).get("/api/health/client-ip").set("X-Forwarded-For", "198.51.100.1, 203.0.113.9");
    expect(res.status).toBe(200);
    expect(Object.keys(res.body).sort()).toEqual(["forwardedForEntries", "ip"]);
    expect(res.body.forwardedForEntries).toBe(2);
    expect(typeof res.body.ip).toBe("string");
  });
});

describe("GET /api/health/ai", () => {
  const saved = { url: process.env.AI_SERVICE_URL, token: process.env.AI_SERVICE_TOKEN, nodeEnv: process.env.NODE_ENV };
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const [key, name] of [["url", "AI_SERVICE_URL"], ["token", "AI_SERVICE_TOKEN"], ["nodeEnv", "NODE_ENV"]] as const) {
      if (saved[key] === undefined) delete process.env[name];
      else process.env[name] = saved[key];
    }
    resetAiDiagnosisCache();
  });

  // /health answers the mode; /api/v1/auth-check answers the token check.
  function stubAiService(health: { status: number; provider?: string } | Error, auth: number | Error) {
    const fetchMock = vi.fn(async (url: string, _init?: RequestInit) => {
      const answer = url.endsWith("/health") ? health : auth;
      if (answer instanceof Error) throw answer;
      const status = typeof answer === "number" ? answer : answer.status;
      const body = typeof answer === "number" ? {} : { status: "ok", provider: answer.provider };
      return { ok: status >= 200 && status < 300, status, json: async () => body };
    });
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }
  const get = () => request(app).get("/api/health/ai");

  it("needs no login and reports yes/no answers only: no URL, host, token or model", async () => {
    process.env.AI_SERVICE_URL = "http://ai-service.railway.internal:5000";
    process.env.AI_SERVICE_TOKEN = "test-shared-token";
    const fetchMock = stubAiService({ status: 200, provider: "openai_compatible" }, 200);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.body).toEqual({ configured: true, reachable: true, authOk: true, mode: "llm" });
    expect(JSON.stringify(res.body)).not.toMatch(/railway|5000|test-shared-token/);
    // The token is sent to the AI service, never returned.
    expect(fetchMock.mock.calls.every(([, init]) => (init as { headers: Record<string, string> }).headers.Authorization === "Bearer test-shared-token")).toBe(true);
    // Short timeout on each call.
    expect(fetchMock.mock.calls.every(([, init]) => (init as { signal?: AbortSignal }).signal instanceof AbortSignal)).toBe(true);
  });

  it("heuristic mode, and a rejected token", async () => {
    stubAiService({ status: 200, provider: "heuristic" }, 401);
    expect((await get()).body).toEqual({ configured: true, reachable: true, authOk: false, mode: "heuristic" });
  });

  it("an older AI service without the auth check: token not checked", async () => {
    stubAiService({ status: 200, provider: "heuristic" }, 404);
    expect((await get()).body).toEqual({ configured: true, reachable: true, authOk: null, mode: "heuristic" });
  });

  it("unreachable (connection refused or DNS)", async () => {
    stubAiService(new TypeError("fetch failed"), new TypeError("fetch failed"));
    expect((await get()).body).toEqual({ configured: true, reachable: false, authOk: null, mode: null });
  });

  it("not configured in production: no call at all", async () => {
    delete process.env.AI_SERVICE_URL;
    process.env.NODE_ENV = "production";
    const fetchMock = stubAiService({ status: 200 }, 200);
    const res = await get();
    process.env.NODE_ENV = saved.nodeEnv;
    expect(res.body).toEqual({ configured: false, reachable: false, authOk: null, mode: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("readiness never depends on the AI service", async () => {
    const fetchMock = stubAiService(new TypeError("fetch failed"), new TypeError("fetch failed"));
    const res = await request(app).get("/api/health/ready");
    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
