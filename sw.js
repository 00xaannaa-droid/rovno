// Zeigt die App aus dem Gerätespeicher. Ohne den richtigen Satz gibt es nur die Eingabe-Seite.
importScripts("laden.js");
const VERSION = "aec5d24410", TOR = ["index.html", "laden.js", "kurse.js", "manifest.webmanifest", "icons/icon-180.png", "icons/icon-192.png"], BASIS = self.registration.scope;
self.addEventListener("install", (e) => e.waitUntil((async () => {
  await (await caches.open("rovno-tor-" + VERSION)).addAll(TOR.map((f) => new Request(f, { cache: "reload" })));
  const k = await holSchluessel();
  if (k) {
    let I = null; try { I = await inhalt(k, BASIS); } catch (f) { if (f.name !== "OperationError") throw f; } // neuer Satz: wieder fragen. Netz weg: später nochmal
    if (I) {
      if (I.version !== VERSION) throw new Error("Fassung wird gerade ausgetauscht");
      // Wer vor der Aufteilung schon alles geladen hatte, behält Spanisch und Deutsch
      let p = await holKurse(); const neu = !p && (await alteSpeicher(BASIS)).size; if (neu) p = ["es", "es/A1.1", "de", "de/A1.1"];
      await ladeKurse(k, BASIS, I, p || []); if (neu) await merkKurse(p);
      await merkInhalt(I, BASIS);
    }
  }
  await self.skipWaiting();
})()));
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  const I = await gemerkt(VERSION, BASIS);
  for (const n of await caches.keys()) if (n.startsWith("rovno-") && n !== "rovno-" + VERSION && n !== "rovno-tor-" + VERSION && !(n === DATEN && I)) await caches.delete(n);
  await self.clients.claim();
  if (I) await aufraeumen(I, (await holKurse()) || [], BASIS);
})()));
let merke = null; const plan = async () => merke ||= await gemerkt(VERSION, BASIS);
async function ausDaten(I, d) {
  const o = ort(d[0], BASIS), r = await caches.match(o, { cacheName: DATEN }); if (r) return r;
  // Kurs nicht geladen oder Speicher vom Handy geleert: mit Internet geht es trotzdem. Bilder bleiben bis zur nächsten Fassung auf dem Handy, sie sind klein
  const n = await datei(await holSchluessel(), BASIS, d); if (d[1].startsWith("image/") || ((await holKurse()) || []).includes(d[2])) await (await caches.open(DATEN)).put(o, n.clone()).catch(() => {}); return n;
}
async function stand(sprache) {
  const I = await plan(), p = (await holKurse()) || [], kurse = [];
  for (const s in I?.sprachen) I.sprachen[s].kurse.forEach((id, i) => kurse.push({ sprache: s, id, da: p.includes(s + "/" + id), bytes: groesse(I, i ? [s + "/" + id] : [s, s + "/" + id]) }));
  return new Response("window.KURS_STAND = " + JSON.stringify({ version: VERSION, sprache, kurse, konto: I?.konto || null, sprachen: Object.fromEntries(Object.entries(I?.sprachen || {}).map(([s, x]) => [s, x.pfad])) }) + ";", { headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-store" } });
}
self.addEventListener("fetch", (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || !u.href.startsWith(BASIS) || u.href.startsWith(BASIS + "x/")) return;
  e.respondWith((async () => {
    let p = decodeURIComponent((u.origin + u.pathname).slice(BASIS.length)); if (!p || p.endsWith("/")) p += "index.html";
    if (p === "stand.js") return stand(u.searchParams.get("s"));
    const ausTor = (f) => caches.match(BASIS + f, { cacheName: "rovno-tor-" + VERSION }), I = await plan();
    if (e.request.mode === "navigate") {
      const s = I && !u.searchParams.has("sprache") && Object.keys(I.sprachen).find((s) => I.sprachen[s].pfad + "index.html" === p);
      if (s && ((await holKurse()) || []).includes(s)) try { return await ausDaten(I, I.dateien[p]); } catch (f) {}
      return p === "index.html" ? ausTor(p) : Response.redirect(BASIS + (s ? "?sprache=" + s : ""));
    }
    const t = p !== "index.html" && await ausTor(p); if (t) return t;
    return I?.dateien[p] ? ausDaten(I, I.dateien[p]).catch(() => Response.error()) : fetch(e.request);
  })());
});
