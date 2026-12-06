import type { Server } from "node:http";

// Graceful shutdown on SIGTERM / SIGINT (Railway and Docker send SIGTERM before stopping):
// stop accepting connections, let in-flight requests finish (up to `graceMs`), stop the
// background timers, disconnect from the database, then exit. 0 when everything finished in
// time, 1 when open connections had to be cut.

export const SHUTDOWN_GRACE_MS = 10_000;

type Options = {
  server: Server;
  timers: NodeJS.Timeout[];
  disconnect: () => Promise<void>;
  exit: (code: number) => void;
  log?: (message: string) => void;
  graceMs?: number;
};

export function createShutdown({ server, timers, disconnect, exit, log = console.log, graceMs = SHUTDOWN_GRACE_MS }: Options) {
  let started = false;
  return async function shutdown(signal: string): Promise<void> {
    if (started) return;
    started = true;
    log(`${signal} received: shutting down.`);
    for (const timer of timers) clearInterval(timer);

    const closed = new Promise<boolean>((resolve) => server.close(() => resolve(true)));
    // Keep-alive connections with no request in flight would hold close() open.
    server.closeIdleConnections();
    let forceTimer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<boolean>((resolve) => {
      forceTimer = setTimeout(() => resolve(false), graceMs);
    });
    const finished = await Promise.race([closed, timedOut]);
    clearTimeout(forceTimer);
    if (!finished) {
      log("Requests still open after the grace period: closing them.");
      server.closeAllConnections();
    }

    try {
      await disconnect();
    } catch {
      log("Database disconnect failed.");
    }
    exit(finished ? 0 : 1);
  };
}
