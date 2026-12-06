import request from "supertest";
import { afterEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app";
import { prisma } from "../src/lib/prismaClient";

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
