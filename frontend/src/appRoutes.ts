// The app's addresses: which screen an address opens, and the address of a screen. No browser
// access and no import, so `node --test` can load it (appRoutes.test.ts). src/address.ts keeps
// the browser's address and the screen in step.
//
// Only screen names and numbers ever go in an address: never a title, an email, a search or a
// token. A new screen needs an entry here, a page file in src/app/(app)/ and its name in
// noindexRoutes (next.config.ts); the test checks the three.

export type Address = {
  page: string;
  // The note or task that is open; "new" is a note that isn't saved yet.
  itemId?: number | "new";
  // ?w=: the workspace the screen shows. 0 stands for a number that can't exist.
  workspaceId?: number;
  // Kept in memory only, not in the address: the comment to show, and a new note's day.
  commentId?: number | null;
  noteDate?: string;
  // The same note is already open: leave it as it is.
  keep?: boolean;
};

export const PAGE_PATHS: Record<string, string> = {
  Dashboard: "/dashboard",
  "My day": "/my-day",
  Notes: "/notes",
  Tasks: "/tasks",
  Calendar: "/calendar",
  Tags: "/tags",
  Notifications: "/notifications",
  Workspace: "/workspace",
  Settings: "/settings",
};
// The screens that show one workspace. The others are about the whole account.
const WORKSPACE_PAGES = ["Dashboard", "Notes", "Tasks", "Calendar", "Tags", "Workspace"];
export const showsWorkspace = (page: string) => WORKSPACE_PAGES.includes(page);

const MAX_ID = 2147483647; // the database's largest id
const toId = (digits: string) => (/^[1-9]\d{0,9}$/.test(digits) && Number(digits) <= MAX_ID ? Number(digits) : 0);

// null for an address that isn't one of the app's screens (/, /login, ...).
export function parseAddress(pathname: string, search = ""): Address | null {
  const match = /^(\/[a-z-]+)(?:\/(new|\d+))?\/?$/.exec(pathname);
  const page = match && Object.keys(PAGE_PATHS).find((name) => PAGE_PATHS[name] === match[1]);
  if (!match || !page) return null;
  const item = match[2];
  if (item && !(page === "Notes" || (page === "Tasks" && item !== "new"))) return null;
  const workspace = showsWorkspace(page) ? new URLSearchParams(search).get("w") : null;
  return {
    page,
    ...(item ? { itemId: item === "new" ? ("new" as const) : toId(item) } : {}),
    ...(workspace !== null ? { workspaceId: toId(workspace) } : {}),
  };
}

// null for a screen without an address (the demo's audit log), or a workspace number that can't
// exist.
export function addressPath({ page, itemId, workspaceId }: Address): string | null {
  const path = PAGE_PATHS[page];
  if (!path || workspaceId === 0) return null;
  return `${path}${itemId === undefined ? "" : `/${itemId}`}${workspaceId && showsWorkspace(page) ? `?w=${workspaceId}` : ""}`;
}

// Where to go after logging in: the "next" value of /login. Anyone can write that value in a
// link, so it must be exactly one of the app's own addresses; anything else is the dashboard.
// The result is built again from what was understood, never copied from the value.
export function nextAddress(next: string | null): Address {
  const match = /^(\/[a-z-]+(?:\/(?:new|[1-9]\d{0,9}))?)(\?w=[1-9]\d{0,9})?$/.exec(next ?? "");
  return (match && parseAddress(match[1]!, match[2])) || { page: "Dashboard" };
}

// /login, /register or /forgot-password, remembering the address to open after logging in.
export function authPath(path: string, pathname: string, search: string): string {
  const wanted = parseAddress(pathname, search);
  const next = addressPath(nextAddress(wanted ? addressPath(wanted) : new URLSearchParams(search).get("next")));
  return next && next !== PAGE_PATHS.Dashboard ? `${path}?next=${encodeURIComponent(next)}` : path;
}
