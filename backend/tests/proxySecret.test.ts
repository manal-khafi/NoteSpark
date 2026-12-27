import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { PROXY_SECRET_HEADER } from "../src/middlewares/proxySecretMiddleware";

const SECRET = "throwaway-proxy-secret-for-tests-0123456789";
const saved = process.env.PROXY_SECRET;

afterEach(() => {
  vi.restoreAllMocks();
  if (saved === undefined) delete process.env.PROXY_SECRET;
  else process.env.PROXY_SECRET = saved;
});

describe("PROXY_SECRET not set", () => {
  it("answers as before", async () => {
    delete process.env.PROXY_SECRET;
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    process.env.PROXY_SECRET = "   ";
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
  });
});

describe("PROXY_SECRET set", () => {
  beforeEach(() => {
    process.env.PROXY_SECRET = SECRET;
  });

  it.each([
    ["get", "/api/auth/me"],
    ["post", "/api/auth/login"],
    ["post", "/api/auth/google"],
    ["post", "/api/auth/verify-email"],
    ["get", "/api/invitations/preview?token=x"],
    ["get", "/api/workspaces"],
    ["get", "/api/unknown"],
  ] as const)("refuses %s %s without the secret", async (method, path) => {
    const res = await request(app)[method](path);
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ message: "Forbidden.", code: "PROXY_REQUIRED" });
  });

  it("refuses a wrong, empty, shorter or longer secret, before reading the body", async () => {
    for (const wrong of ["", "wrong", SECRET.slice(0, -1), `${SECRET}x`, SECRET.toUpperCase()]) {
      const res = await request(app).post("/api/auth/login").set(PROXY_SECRET_HEADER, wrong).set("Content-Type", "application/json").send("{not json");
      expect(res.status).toBe(403);
    }
  });

  it("with the secret, requests reach the routes", async () => {
    expect((await request(app).get("/api/auth/me").set(PROXY_SECRET_HEADER, SECRET)).status).toBe(401);
    expect((await request(app).post("/api/auth/login").set(PROXY_SECRET_HEADER, SECRET).send({})).status).toBe(400);
    expect((await request(app).get("/api/unknown").set(PROXY_SECRET_HEADER, SECRET)).status).toBe(404);
  });

  it("the health checks stay open, for Render and uptime monitors (GET and HEAD)", async () => {
    expect((await request(app).get("/api/health")).status).toBe(200);
    expect((await request(app).head("/api/health")).status).toBe(200);
    expect((await request(app).get("/api/health/ready")).status).toBe(200);
  });

  it("never shows or logs the secret", async () => {
    const logs = (["log", "warn", "error"] as const).map((name) => vi.spyOn(console, name).mockImplementation(() => undefined));
    const answers = [
      await request(app).get("/api/auth/me").set(PROXY_SECRET_HEADER, `${SECRET}x`),
      await request(app).get("/api/auth/me").set(PROXY_SECRET_HEADER, SECRET),
    ];
    for (const res of answers) expect(JSON.stringify([res.headers, res.text])).not.toContain(SECRET);
    expect(JSON.stringify(logs.map((log) => log.mock.calls))).not.toContain(SECRET);
  });
});
