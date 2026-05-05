// Cache-Version: erhöhen, wenn neue Version ausgespielt werden soll
const CACHE = "gym-v3";
const DATEIEN = [
  "./",
  "./index.html",
  "./style.css",
  "./app.js",
  "./manifest.json",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(DATEIEN)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Network-first für eigene Dateien (HTML/JS/CSS): immer aktuelle Version vom Server holen,
// bei Offline aus dem Cache. Andere Requests (z.B. Bilder) cache-first.
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  // Nur eigene Domain
  if (url.origin !== self.location.origin) return;

  const istCode = /\.(html|js|css|json)$/i.test(url.pathname) || url.pathname.endsWith("/");

  if (istCode) {
    // Network-first
    e.respondWith(
      fetch(e.request).then(antw => {
        const klon = antw.clone();
        caches.open(CACHE).then(c => c.put(e.request, klon)).catch(() => {});
        return antw;
      }).catch(() => caches.match(e.request).then(t => t || caches.match("./index.html")))
    );
  } else {
    // Cache-first für statische Assets (Icons, etc.)
    e.respondWith(
      caches.match(e.request).then(treffer => treffer || fetch(e.request).then(antw => {
        const klon = antw.clone();
        caches.open(CACHE).then(c => c.put(e.request, klon)).catch(() => {});
        return antw;
      }))
    );
  }
});
