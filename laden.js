// Gemeinsam für die Eingabe-Seite, den Offline-Speicher und kurse.js in den Apps: Schlüssel merken, Dateien holen und entschlüsseln.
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

// Geladen wird nach Sprache und Kurs. "de" steht für Programm und Texte einer Sprache, "de/A1.1" für Bilder und Aufnahmen eines Kurses.
// Alle Dateien liegen einmal im Speicher DATEN, benannt nach ihrem Inhalt. Dasselbe Bild in zwei Sprachen braucht so nur einmal Platz.
const DATEN = "rovno-daten", ort = (x, basis) => new URL("d/" + x, basis).href;
const holKurse = () => lager("readonly", (s) => s.get("p")).then((p) => p || null).catch(() => null);
const merkKurse = (p) => lager("readwrite", (s) => s.put([...new Set(p)], "p"));
const mitSprache = (kurs) => [kurs.split("/")[0], kurs];
const dateien = (I, kurse) => { const m = new Map(); for (const d of Object.values(I.dateien)) if (kurse.includes(d[2])) m.set(d[0], d); return [...m.values()]; };
const groesse = (I, kurse) => dateien(I, kurse).reduce((a, d) => a + d[3], 0);
const gemerkt = async (version, basis) => { const r = await caches.match(new URL("_inhalt", basis).href, { cacheName: "rovno-" + version }); return r ? r.json() : null; };
const merkInhalt = async (I, basis) => (await caches.open("rovno-" + I.version)).put(new URL("_inhalt", basis).href, new Response(JSON.stringify(I)));
const datei = async (k, basis, [x, typ]) => new Response(await auf(k, await hol(new URL("x/" + x, basis))), { headers: { "content-type": typ } });
// Bis Dezember 2026 lag alles nach Pfad in einem Speicher je Fassung. Was davon noch passt, wird übernommen statt neu geladen.
async function alteSpeicher(basis) {
  const alt = new Map();
  for (const n of await caches.keys()) if (/^rovno-[0-9a-f]{10}$/.test(n)) {
    const c = await caches.open(n); if (!(await c.match(new URL("_fertig", basis).href))) continue;
    const I = await (await c.match(new URL("_inhalt", basis).href))?.json(); for (const p in I?.dateien) alt.set(I.dateien[p][0], [c, new URL(p, basis).href]);
  }
  return alt;
}
// Holt alles, was für diese Kurse noch fehlt. Bricht es ab, geht es beim nächsten Mal an derselben Stelle weiter.
async function ladeKurse(k, basis, I, kurse, melde) {
  const c = await caches.open(DATEN), da = new Set((await c.keys()).map((r) => r.url)), alt = await alteSpeicher(basis);
  const alle = dateien(I, kurse), fehlt = alle.filter((d) => !da.has(ort(d[0], basis))), ganz = alle.reduce((a, d) => a + d[3], 0) || 1;
  let fertig = ganz - fehlt.reduce((a, d) => a + d[3], 0), i = 0; if (melde) melde(fertig / ganz);
  const einer = async () => {
    while (i < fehlt.length) {
      const d = fehlt[i++], a = alt.get(d[0]);
      await c.put(ort(d[0], basis), (a && await a[0].match(a[1])) || await datei(k, basis, d));
      fertig += d[3]; if (melde) melde(fertig / ganz);
    }
  };
  await Promise.all(Array.from({ length: 8 }, einer));
}
// Löscht alles, was zu keinem geladenen Kurs mehr gehört. Der Lernstand liegt woanders und bleibt immer.
async function aufraeumen(I, kurse, basis) {
  const c = await caches.open(DATEN), soll = new Set(dateien(I, kurse).map((d) => ort(d[0], basis)));
  for (const r of await c.keys()) if (!soll.has(r.url)) await c.delete(r);
}
