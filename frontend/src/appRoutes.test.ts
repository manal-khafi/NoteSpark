import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { PAGE_PATHS, addressPath, authPath, nextAddress, parseAddress } from "./appRoutes.ts";

const next = (value: string | null) => addressPath(nextAddress(value));
// As the browser reads it from the address of the login page.
const fromLogin = (raw: string) => next(new URLSearchParams(`?next=${raw}`).get("next"));

test("every screen has an address that opens it again, with its workspace", () => {
  for (const [page, path] of Object.entries(PAGE_PATHS)) {
    assert.deepEqual(parseAddress(path), { page });
    assert.equal(addressPath({ page }), path);
  }
  for (const path of ["/notes/45?w=12", "/notes/new?w=12", "/tasks/45?w=12", "/dashboard?w=12", "/workspace?w=12"]) {
    const [pathname, search] = path.split("?");
    assert.equal(addressPath(parseAddress(pathname!, `?${search}`)!), path);
  }
  assert.deepEqual(parseAddress("/notes/45", "?w=12"), { page: "Notes", itemId: 45, workspaceId: 12 });
  assert.deepEqual(parseAddress("/settings", "?w=12"), { page: "Settings" });
});

test("other addresses are not screens", () => {
  for (const path of ["/", "/login", "/fr", "/ar", "/notes/abc", "/notes/1/2", "/tasks/new", "/settings/1", "/nope", "//notes", "/Notes"]) {
    assert.equal(parseAddress(path), null, path);
  }
});

test("numbers that can't exist are kept apart, so they show not found", () => {
  assert.equal(parseAddress("/notes/0")?.itemId, 0);
  assert.equal(parseAddress("/notes/99999999999999999999")?.itemId, 0);
  for (const w of ["abc", "", "0", "-1", "1.5", "99999999999"]) assert.equal(parseAddress("/notes", `?w=${w}`)?.workspaceId, 0, w);
});

test("only known fields go in an address", () => {
  assert.equal(addressPath({ page: "Notes", itemId: 4, workspaceId: 2, commentId: 9, noteDate: "2027-01-02" }), "/notes/4?w=2");
  assert.equal(addressPath({ page: "Audit Log" }), null);
});

test("next accepts the app's own addresses", () => {
  for (const path of ["/notes", "/notes/45?w=12", "/notes/new", "/tasks/45?w=12", "/my-day", "/settings"]) {
    assert.equal(next(path), path);
    assert.equal(fromLogin(encodeURIComponent(path)), path);
  }
});

test("unsafe next values all go to the dashboard, encoded once or twice too", () => {
  const unsafe = [
    "//evil.com", "///evil.com", "////evil.com", "//evil.com/notes", "//evil.com/%2e%2e", "https://evil.com", "http://evil.com/notes/45",
    "https:evil.com", "https:/evil.com", "HTTPS://EVIL.COM", "//user@evil.com", "http://app.notespark.site@evil.com",
    "\\\\evil.com", "\\/evil.com", "/\\evil.com", "/\\/evil.com", "/notes\\..\\evil", "\\notes", "\\\\evil.com\\notes",
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "blob:https://evil.com/1",
    "/\t/evil.com", "/\n/evil.com", "\t//evil.com", " //evil.com", " /notes", "/notes ", "/notes\n", "/notes\r\nLocation: https://evil.com", "/notes\0",
    "/notes/..//evil.com", "/notes/../../evil.com", "/./notes", "/notes//evil.com", "/notes/45/https://evil.com", "/.evil.com", "/@evil.com",
    "/notes@evil.com", "/notes.evil.com", "/notes?w=12&next=//evil.com", "/notes?next=https://evil.com", "/notes?url=//evil.com", "/notes?w=//evil.com",
    "/notes#//evil.com", "/notes?w=1#x", "/notes?w=abc", "/notes/abc", "/notes/0", "/notes/٤٥", "／／evil.com", "/／evil.com", "//evil。com",
    "/login", "/login?next=//evil.com", "/api/auth/logout", "/verify-email?token=x", "/", "", "notes", "evil.com", "www.evil.com", "constructor", "/constructor",
    "%2F%2Fevil.com", "%5C%5Cevil.com", "/%5Cevil.com", "/%2Fevil.com", "/%09/evil.com", "%68ttps://evil.com", "https%3A%2F%2Fevil.com", "/%2e%2e//evil.com", "%2Fnotes", "/notes/%34%35",
  ];
  for (const value of unsafe) {
    const once = encodeURIComponent(value);
    assert.equal(next(value), "/dashboard", JSON.stringify(value));
    assert.equal(fromLogin(once), "/dashboard", `encoded: ${once}`);
    assert.equal(fromLogin(encodeURIComponent(once)), "/dashboard", `encoded twice: ${once}`);
  }
  assert.equal(next(null), "/dashboard");
  // As typed in the address bar, without encoding.
  for (const raw of ["//evil.com", "https://evil.com", "/\\evil.com", "\\\\evil.com", "%2f%2fevil.com", "%5c%5cevil.com", "%252f%252fevil.com", "%09//evil.com", "/%0a/evil.com"]) {
    assert.equal(fromLogin(raw), "/dashboard", raw);
  }
  // A second next can't get past the first.
  assert.equal(fromLogin("//evil.com&next=/notes"), "/dashboard");
});

test("the login address remembers a private page, and only that", () => {
  assert.equal(authPath("/login", "/notes/45", "?w=12"), "/login?next=%2Fnotes%2F45%3Fw%3D12");
  assert.equal(authPath("/register", "/login", "?next=%2Fnotes%2F45%3Fw%3D12"), "/register?next=%2Fnotes%2F45%3Fw%3D12");
  assert.equal(authPath("/login", "/login", "?next=https://evil.com"), "/login");
  assert.equal(authPath("/login", "/dashboard", ""), "/login");
  assert.equal(authPath("/login", "/notes", "?w=12&email=a@b.c"), "/login?next=%2Fnotes%3Fw%3D12");
});

test("every screen has a page file and is kept out of search results", () => {
  const config = readFileSync(new URL("../next.config.ts", import.meta.url), "utf8");
  const listed = /noindexRoutes = "\/:path\(([^)]+)\)"/.exec(config)![1]!.split("|");
  const pages = [...Object.values(PAGE_PATHS).map((path) => path.slice(1)), "login", "register", "verify-email", "reset-password", "forgot-password", "invitation", "two-factor-reset", "two-factor-cancel"];
  for (const name of pages) {
    assert.ok(existsSync(new URL(`./app/(app)/${name}/page.tsx`, import.meta.url)), name);
    assert.ok(listed.includes(name), name);
  }
  assert.match(config, /noindexItems = "\/:path\(notes\|tasks\)\/:item"/);
  assert.match(config, /\[noindexRoutes, noindexItems\]\.map/);
});
