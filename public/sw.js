const CACHE_NAME = "antigravity-mobile-shell-v13";
const API_PREFIXES = [
  "/chat",
  "/health",
  "/models",
  "/exec",
  "/files",
  "/file",
  "/media",
  "/sessions",
  "/control",
  "/skills",
  "/usage",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(["/", "/index.html", "/manifest.webmanifest", "/icon-192.png"])
    )
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === "/sw.js") return;
  if (API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) return;

  const isNavigation =
    req.mode === "navigate" ||
    url.pathname === "/" ||
    url.pathname === "/index.html";

  // Network-first for navigation & static assets with safe offline cache fallback
  event.respondWith(
    fetch(req, isNavigation ? { cache: "no-store" } : undefined)
      .then((res) => {
        if (res && res.ok && res.type === "basic") {
          const contentType = (res.headers.get("content-type") || "").toLowerCase();
          // Never cache an HTML fallback page under a JS/CSS asset URL
          const isMismatchedAsset =
            url.pathname.startsWith("/assets/") && contentType.includes("text/html");
          if (!isMismatchedAsset) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => {
          if (cached) return cached;
          return isNavigation ? caches.match("/index.html") : Response.error();
        })
      )
  );
});
