import { useCallback, useEffect, useRef, useState } from "react";
import { addressPath, authPath, nextAddress, parseAddress } from "./appRoutes";
import type { Address } from "./appRoutes";

// Keeps the browser's address and history in step with the screen (the addresses themselves are
// in appRoutes.ts). Next.js accepts history.pushState and keeps its own data next to ours.

// Saved with each history entry: its position, and the address it was opened from.
type Entry = { i: number; from?: string };
function entry(): Entry {
  const saved = (history.state as { notespark?: Entry } | null)?.notespark;
  return saved && typeof saved.i === "number" ? saved : { i: 0 };
}
const here = () => window.location.pathname + window.location.search;
let position = 0;

function write(path: string, replace: boolean) {
  if (path === here()) return;
  const now = entry();
  const next = replace ? now : { i: now.i + 1, from: here() };
  history[replace ? "replaceState" : "pushState"]({ notespark: next }, "", path);
  position = next.i;
}

// The login screens: their address, keeping the page to open afterwards.
export const AUTH_PATHS: Record<string, string> = { Login: "/login", Register: "/register", Forgot: "/forgot-password" };
export function showAuthPath(path: string, replace: boolean) {
  write(authPath(path, window.location.pathname, window.location.search), replace);
}
// After signing out: nothing of the page that was open stays in the address.
export const showLoginPath = (path = "/login") => write(path, true);
// The login screen the address asks for. Any other address is a private page: log in first.
export function authScreenHere(): "Login" | "Register" | "Forgot" {
  const path = window.location.pathname.replace(/\/+$/, "");
  return path === "/register" ? "Register" : path === "/forgot-password" ? "Forgot" : "Login";
}

// The page to open once logged in: the address itself, or the one /login remembers.
export const wantedAddress = (): Address =>
  parseAddress(window.location.pathname, window.location.search) ??
  nextAddress(new URLSearchParams(window.location.search).get("next"));

// Asked before Back or Forward leaves a screen. It returns true to hold the move (unsaved
// changes), and calls proceed if the move can happen after all.
export type LeaveGuard = (proceed: () => void) => boolean;

export function useAddress(onMove: (address: Address | null) => void) {
  const [address, setAddress] = useState<Address>({ page: "Dashboard" });
  const guard = useRef<LeaveGuard | null>(null);
  const undoing = useRef(false);
  const proceeding = useRef(false);
  const moved = useRef(onMove);
  moved.current = onMove;

  useEffect(() => {
    position = entry().i;
    const onPop = () => {
      // The move below was taken back: the screen never changed.
      if (undoing.current) {
        undoing.current = false;
        return;
      }
      const delta = position - entry().i;
      // The browser has already moved. Go back to where we were while the screen decides.
      if (delta !== 0 && !proceeding.current) {
        const held = guard.current?.(() => {
          proceeding.current = true;
          history.go(-delta);
        });
        if (held) {
          undoing.current = true;
          history.go(delta);
          return;
        }
      }
      proceeding.current = false;
      position = entry().i;
      moved.current(parseAddress(window.location.pathname, window.location.search));
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Opens a screen: a new history entry, or the current one with replace.
  const open = useCallback((next: Address, replace = false) => {
    const path = addressPath(next);
    if (path) write(path, replace);
    setAddress({ ...next });
  }, []);
  // Closes a note or task: back to the list when it was opened from there, so closing doesn't
  // add to the history; otherwise the list takes its place.
  const close = useCallback(
    (list: Address) => {
      if (entry().from === addressPath(list)) {
        proceeding.current = true;
        history.back();
      } else open(list, true);
    },
    [open],
  );
  const guardLeaving = useCallback((next: LeaveGuard) => {
    guard.current = next;
    return () => {
      if (guard.current === next) guard.current = null;
    };
  }, []);
  return { address, setAddress, open, close, guardLeaving };
}
