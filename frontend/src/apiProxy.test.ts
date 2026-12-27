import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PROXY_SECRET_HEADER, withProxySecret } from "./apiProxy.ts";

test("the secret is added and the visitor's other headers are kept", () => {
  const visitor = new Headers({ cookie: "notespark_session=abc", "content-type": "application/json" });
  const forwarded = withProxySecret(visitor, " the-secret ");
  assert.equal(forwarded.get(PROXY_SECRET_HEADER), "the-secret");
  assert.equal(forwarded.get("cookie"), "notespark_session=abc");
  assert.equal(forwarded.get("content-type"), "application/json");
  assert.equal(visitor.get(PROXY_SECRET_HEADER), null);
});

test("a value sent by the visitor never reaches the backend", () => {
  const visitor = new Headers({ "X-NoteSpark-Proxy-Secret": "guess" });
  assert.equal(withProxySecret(visitor, "the-secret").get(PROXY_SECRET_HEADER), "the-secret");
  for (const unset of [undefined, "", "  "]) assert.equal(withProxySecret(visitor, unset).has(PROXY_SECRET_HEADER), false);
});

test("only the server-side proxy reads PROXY_SECRET, never under a public name", () => {
  const src = new URL("./", import.meta.url);
  const users: string[] = [];
  for (const file of readdirSync(src, { recursive: true }) as string[]) {
    if (!/\.tsx?$/.test(file) || file.endsWith(".test.ts")) continue;
    const text = readFileSync(new URL(file, src), "utf8");
    assert.ok(!/NEXT_PUBLIC_\w*SECRET/.test(text), file);
    if (/process\.env\.PROXY_SECRET/.test(text)) users.push(file);
  }
  assert.deepEqual(users, ["proxy.ts"]);
});
