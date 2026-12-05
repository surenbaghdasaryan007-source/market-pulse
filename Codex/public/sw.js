/* No market API, HTML terminal, wallet or TradingView response is cached. */
const CACHE = "mp-static-pro-2",
  STATIC = [
    "/offline.html",
    "/favicon.svg",
    "/app-icon-192.png",
    "/app-icon-512.png",
  ];
self.addEventListener("install", (event) =>
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(STATIC))),
);
self.addEventListener("activate", (event) =>
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("mp-static-") && k !== CACHE)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
self.addEventListener("message", (e) => {
  if (e.data?.type === "ACTIVATE") self.skipWaiting();
});
self.addEventListener("fetch", (event) => {
  const r = event.request,
    u = new URL(r.url);
  if (
    r.method !== "GET" ||
    u.origin !== location.origin ||
    u.pathname.startsWith("/api/")
  )
    return;
  if (r.mode === "navigate") {
    event.respondWith(fetch(r).catch(() => caches.match("/offline.html")));
    return;
  }
  if (STATIC.includes(u.pathname))
    event.respondWith(caches.match(r).then((c) => c || fetch(r)));
});
