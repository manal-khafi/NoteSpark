import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createShutdown } from "../src/utils/shutdown";

// A real HTTP server with a slow route: shutdown lets the request in flight finish, refuses
// new connections, stops the timers, disconnects, then exits.

let server: Server | null = null;
afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = null;
});

function start(delayMs: number) {
  server = createServer((req, res) => {
    setTimeout(() => res.end("done"), req.url === "/slow" ? delayMs : 0);
  });
  return new Promise<number>((resolve) => server!.listen(0, "127.0.0.1", () => resolve((server!.address() as AddressInfo).port)));
}

function get(port: number, path: string) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, agent: false }, (res) => {
      let body = "";
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("graceful shutdown", () => {
  it("finishes the request in flight, refuses new ones, clears timers, disconnects, exits 0", async () => {
    const port = await start(300);
    const timer = setInterval(() => undefined, 1000);
    const clear = vi.spyOn(globalThis, "clearInterval");
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const exit = vi.fn();
    const shutdown = createShutdown({ server: server!, timers: [timer], disconnect, exit, log: () => undefined, graceMs: 5_000 });

    const inFlight = get(port, "/slow");
    await new Promise((r) => setTimeout(r, 50));
    const done = shutdown("SIGTERM");
    await expect(get(port, "/")).rejects.toThrow();
    expect(await inFlight).toEqual({ status: 200, body: "done" });
    await done;
    expect(clear).toHaveBeenCalledWith(timer);
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
    // A second signal does nothing more.
    await shutdown("SIGINT");
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("cuts requests still open after the grace period and exits 1", async () => {
    const port = await start(60_000);
    const disconnect = vi.fn().mockResolvedValue(undefined);
    const exit = vi.fn();
    const shutdown = createShutdown({ server: server!, timers: [], disconnect, exit, log: () => undefined, graceMs: 200 });
    const hanging = get(port, "/slow").catch(() => "cut");
    await new Promise((r) => setTimeout(r, 50));
    await shutdown("SIGTERM");
    expect(await hanging).toBe("cut");
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
  });
});
