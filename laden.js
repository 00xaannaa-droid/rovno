// Gemeinsam für die Eingabe-Seite und den Offline-Speicher: Schlüssel merken, Dateien holen und entschlüsseln.
// Auf dem Server liegen nur verschlüsselte Dateien. Der Satz selbst wird nirgends gespeichert, nur ein daraus berechneter Schlüssel auf diesem Gerät.
const RUNDEN = 600000, SALZ = "rovno-tor-1";
const glatt = (s) => s.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const db = () => new Promise((ok, no) => { const r = indexedDB.open("rovno-tor", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const lager = async (art, f) => { const d = await db(); try { return await new Promise((ok, no) => { const t = d.transaction("s", art), q = f(t.objectStore("s")); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); }); } finally { d.close(); } };
const holSchluessel = () => lager("readonly", (s) => s.get("k")).catch(() => null);
const merkSchluessel = (k) => lager("readwrite", (s) => s.put(k, "k"));
async function schluesselAus(satz) {
  const roh = await crypto.subtle.importKey("raw", new TextEncoder().encode(glatt(satz)), "PBKDF2", false, ["deriveBits"]);
  const b = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: new TextEncoder().encode(SALZ), iterations: RUNDEN }, roh, 512);
  return crypto.subtle.importKey("raw", b.slice(0, 32), "AES-GCM", false, ["decrypt"]);
}
const auf = async (k, buf) => crypto.subtle.decrypt({ name: "AES-GCM", iv: buf.slice(0, 12) }, k, buf.slice(12));
const hol = async (u) => { const r = await fetch(u, { cache: "no-cache" }); if (!r.ok) throw new Error("Netz " + r.status); return r.arrayBuffer(); };
// Wirft einen OperationError, wenn der Schlüssel nicht passt
const inhalt = async (k, basis) => JSON.parse(new TextDecoder().decode(await auf(k, await hol(new URL("x/inhalt.bin", basis)))));
// Füllt den Speicher der neuen Fassung. Was schon auf dem Gerät liegt und gleich geblieben ist, wird übernommen.
async function fuellen(k, basis, melde) {
  const I = await inhalt(k, basis), c = await caches.open("rovno-" + I.version), url = (p) => new URL(p, basis).href, wege = Object.keys(I.dateien);
  if (await c.match(url("_fertig"))) return I.version;
  const alt = [];
  for (const n of await caches.keys()) if (n.startsWith("rovno-") && !n.startsWith("rovno-tor-")) { const a = await caches.open(n), v = await a.match(url("_inhalt")); alt.push([a, v ? (await v.json()).dateien : null]); }
  await c.put(url("_inhalt"), new Response(JSON.stringify(I)));
  let fertig = 0, i = 0;
  const einer = async () => {
    while (i < wege.length) {
      const p = wege[i++], [x, typ] = I.dateien[p]; let r = null;
      for (const [a, d] of alt) if (!r && (d ? d[p] && d[p][0] === x : p.startsWith("audio/"))) r = await a.match(url(p));
      if (!r) r = new Response(await auf(k, await hol(new URL("x/" + x, basis))), { headers: { "content-type": typ } });
      await c.put(url(p), r); if (melde) melde(++fertig / wege.length);
    }
  };
  await Promise.all(Array.from({ length: 8 }, einer));
  await c.put(url("_fertig"), new Response("1"));
  return I.version;
}
