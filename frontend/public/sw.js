// NoteSpark's service worker. Its only job: show offline.html when a page can't be opened
// because there is no connection. Privacy rule (checked by src/pwa/pwa.test.ts): offline.html is
// the only thing ever stored. Never cache API answers, pages, addresses or anything about a user.
// After changing offline.html, raise the version so browsers fetch it again.
const CACHE = "notespark-offline-v1";
const OFFLINE_PAGE = "/offline.html";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.add(new Request(OFFLINE_PAGE, { cache: "reload" })))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  // Everything but opening a page of this site goes straight to the network, untouched.
  if (request.method !== "GET" || request.mode !== "navigate") return;
  if (url.origin !== self.location.origin || /^\/api(\/|$)/.test(url.pathname)) return;
  event.respondWith(
    fetch(request).catch(async () => (await caches.match(OFFLINE_PAGE)) || Response.error()),
  );
});
