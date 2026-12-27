import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { LANDING_MESSAGES } from "../site/messages.ts";
import { LANGS } from "../site/seo.ts";
import { installState } from "./installPrompt.ts";

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url));

test("one manifest per language, all describing the same app", () => {
  const manifests = LANGS.map((lang) => JSON.parse(read(`public/pwa/${lang}.webmanifest`).toString()));
  manifests.forEach((manifest, i) => {
    const lang = LANGS[i]!;
    assert.equal(manifest.lang, lang);
    assert.equal(manifest.dir, lang === "ar" ? "rtl" : "ltr");
    assert.equal(manifest.description, LANDING_MESSAGES[lang].description);
    const { lang: _l, dir: _d, description: _t, ...shared } = manifest;
    const { lang: _l0, dir: _d0, description: _t0, ...first } = manifests[0];
    assert.deepEqual(shared, first, lang);
  });
  assert.equal(manifests[0].id, "/");
  assert.equal(manifests[0].start_url, "/login");
  assert.equal(manifests[0].display, "standalone");
});

test("the manifest icons exist at their stated size, one of them maskable", () => {
  const { icons } = JSON.parse(read("public/pwa/en.webmanifest").toString());
  for (const icon of icons) {
    const png = read(`public${icon.src}`);
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.sizes, icon.src);
  }
  assert.ok(icons.some((icon: { purpose?: string }) => icon.purpose === "maskable"));
});

test("install help: installed, button, iPhone and iPad steps, or a hint", () => {
  const env = { standalone: false, hasPrompt: false, userAgent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/140", touchPoints: 0 };
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605";
  assert.equal(installState({ ...env, standalone: true, hasPrompt: true }), "installed");
  assert.equal(installState({ ...env, hasPrompt: true }), "prompt");
  assert.equal(installState({ ...env, userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)", touchPoints: 5 }), "ios");
  assert.equal(installState({ ...env, userAgent: mac, touchPoints: 5 }), "ios");
  assert.equal(installState({ ...env, userAgent: mac }), "other");
  assert.equal(installState(env), "other");
});

test("the three app languages have the same keys, the install texts included", () => {
  const [en, fr, ar] = LANGS.map((lang) => JSON.parse(read(`src/locales/${lang}.json`).toString()));
  assert.deepEqual(Object.keys(fr).sort(), Object.keys(en).sort());
  assert.deepEqual(Object.keys(ar).sort(), Object.keys(en).sort());
  for (const [, key] of read("src/pwa/InstallApp.tsx").toString().matchAll(/\bt\("([^"]+)"\)/g)) {
    assert.ok(key! in en && fr[key!] !== key && ar[key!] !== key, key);
  }
});

test("the offline page is complete on its own, in the three languages", () => {
  const html = read("public/offline.html").toString();
  assert.doesNotMatch(html, /(src|href)=|url\(|@import|https?:/);
  for (const lang of LANGS) assert.match(html, new RegExp(`\\b${lang}: \\[`));
});

// Runs the real public/sw.js with a fake browser that records everything put in a cache.
function loadWorker({ online = true } = {}) {
  const listeners: Record<string, (event: unknown) => void> = {};
  const stores = new Map<string, Map<string, unknown>>();
  const open = async (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const store = stores.get(name)!;
    const put = (request: { url: string } | string, response: unknown) => store.set(typeof request === "string" ? request : new URL(request.url).pathname, response);
    return { add: async (request: { url: string }) => void put(request, "offline page"), put: async (r: { url: string }, v: unknown) => void put(r, v) };
  };
  class FakeRequest {
    url: string;
    constructor(path: string) {
      this.url = new URL(path, "https://app.example").href;
    }
  }
  const self = {
    location: { origin: "https://app.example" },
    clients: { claim: async () => {} },
    skipWaiting: async () => {},
    addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
  };
  const caches = {
    open,
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
    match: async (path: string) => [...stores.values()].map((store) => store.get(path)).find(Boolean),
  };
  const fetch = async () => {
    if (!online) throw new TypeError("offline");
    return "network answer";
  };
  vm.runInNewContext(read("public/sw.js").toString(), { self, caches, fetch, URL, Request: FakeRequest, Response: { error: () => "error" }, Promise });
  const lifecycle = async (type: string) => {
    let work: Promise<unknown> = Promise.resolve();
    listeners[type]!({ waitUntil: (promise: Promise<unknown>) => (work = promise) });
    await work;
  };
  // undefined: the worker left the request alone.
  const request = (path: string, init: { method?: string; mode?: string } = {}) => {
    let answer: Promise<unknown> | undefined;
    const url = new URL(path, "https://app.example").href;
    listeners.fetch!({ request: { url, method: "GET", mode: "navigate", ...init }, respondWith: (promise: Promise<unknown>) => (answer = promise) });
    return answer;
  };
  const stored = () => [...stores].flatMap(([name, store]) => [...store.keys()].map((key) => `${name} ${key}`));
  return { lifecycle, request, stored, open };
}

test("service worker: only the offline page is ever stored", async () => {
  const worker = loadWorker();
  await worker.lifecycle("install");
  await worker.lifecycle("activate");
  for (const path of ["/", "/login", "/fr", "/verify-email?token=secret", "/reset-password?token=secret"]) {
    assert.equal(await worker.request(path), "network answer", path);
  }
  assert.deepEqual(worker.stored(), ["notespark-offline-v1 /offline.html"]);
  assert.equal(read("public/sw.js").toString().match(/cache\.(add|addAll|put)\(/g)?.length, 1);
});

test("service worker: API calls, other requests and other sites are never touched", async () => {
  for (const online of [true, false]) {
    const worker = loadWorker({ online });
    await worker.lifecycle("install");
    assert.equal(worker.request("/api/auth/me", { mode: "cors" }), undefined);
    assert.equal(worker.request("/api/users/me"), undefined);
    assert.equal(worker.request("/icon.png", { mode: "no-cors" }), undefined);
    assert.equal(worker.request("/login", { method: "POST" }), undefined);
    assert.equal(worker.request("https://accounts.google.com/"), undefined);
  }
});

test("service worker: offline, opening a page shows the offline page; old caches are removed", async () => {
  const worker = loadWorker({ online: false });
  await worker.open("notespark-offline-v0");
  await (await worker.open("some-old-cache")).put({ url: "https://app.example/old" }, "old");
  await worker.lifecycle("install");
  await worker.lifecycle("activate");
  assert.equal(await worker.request("/login"), "offline page");
  assert.deepEqual(worker.stored(), ["notespark-offline-v1 /offline.html"]);
});
