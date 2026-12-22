// Zeigt die App aus dem Gerätespeicher. Ohne den richtigen Satz gibt es nur die Eingabe-Seite.
importScripts("laden.js");
const VERSION = "b4c4c73e0a", TOR = ["index.html", "laden.js", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png"], BASIS = self.registration.scope;
self.addEventListener("install", (e) => e.waitUntil((async () => {
  await (await caches.open("rovno-tor-" + VERSION)).addAll(TOR.map((f) => new Request(f, { cache: "reload" })));
  const k = await holSchluessel();
  if (k) try { await fuellen(k, BASIS); } catch (f) { if (f.name !== "OperationError") throw f; } // neuer Satz: wieder fragen. Netz weg: später nochmal
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const n of await caches.keys()) if (n.startsWith("rovno-") && n !== "rovno-" + VERSION && n !== "rovno-tor-" + VERSION) await caches.delete(n);
  await self.clients.claim();
})()));
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || !u.href.startsWith(BASIS) || u.href.startsWith(BASIS + "x/")) return;
  e.respondWith((async () => {
    u.search = u.hash = ""; if (u.pathname.endsWith("/")) u.pathname += "index.html";
    const app = { cacheName: "rovno-" + VERSION };
    if (await caches.match(BASIS + "_fertig", app)) { const r = await caches.match(u.href, app); if (r) return r; }
    const t = await caches.match(u.href, { cacheName: "rovno-tor-" + VERSION }); if (t) return t;
    if (e.request.mode === "navigate") return Response.redirect(BASIS);
    return fetch(e.request);
  })());
});
