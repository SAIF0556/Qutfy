// IdeaNest service worker: app shell + learned content stay available offline.
const V = "v2";
const SHELL = `shell-${V}`;
const STATIC = `static-${V}`;
const API = `api-${V}`;
const NETWORK_TIMEOUT = 5000; // flaky metro signal: fall back to cache instead of hanging

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.add("/")).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (![SHELL, STATIC, API].includes(k)) await caches.delete(k);
      await self.clients.claim();
    })(),
  );
});

async function networkFirst(req, cacheName, fallbackUrl) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(req);
  try {
    const ctrl = new AbortController();
    const timer = cached || fallbackUrl ? setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT) : null;
    const res = await fetch(req, { signal: ctrl.signal });
    if (timer) clearTimeout(timer);
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch {
    return cached || (fallbackUrl && (await cache.match(fallbackUrl))) || Response.error();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(STATIC);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(req, res.clone());
  return res;
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith("/_next/static/") || /\/(icon-\d+\.png|favicon\.ico)$/.test(url.pathname)) {
    e.respondWith(cacheFirst(req));
  } else if (url.pathname.startsWith("/api/")) {
    e.respondWith(networkFirst(req, API));
  } else if (req.mode === "navigate") {
    e.respondWith(networkFirst(req, SHELL, "/"));
  }
});
