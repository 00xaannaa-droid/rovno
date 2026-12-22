(() => {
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
// Testseite für Oksana: gleiche App, eigener Lernstand. Der Schalter erscheint oben erst, wenn man ihn auf diesem Handy im Profil einschaltet.
// Im Test bekommen alle Einträge im localStorage einen Vorsatz. Den echten Lernstand kann die App dann weder lesen noch ändern. Das gilt von selbst für jede Sprache.
const VORSATZ = "rovno-probe:", GETEILT = ["rovno-kurs", "rovno-ohr", "rovno-claude", "rovno-schalter", "rovno-test"];
const lies = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const SCHALTER = lies("rovno-schalter") === "1", TEST = SCHALTER && lies("rovno-test") === "1";
if (TEST) for (const m of ["getItem", "setItem", "removeItem"]) {
  const echt = Storage.prototype[m];
  Storage.prototype[m] = function (k, ...r) { return echt.call(this, this === window.localStorage && !GETEILT.includes(k) ? VORSATZ + k : k, ...r); };
}
const testKarte = () => `<div class="card col" lang="de" style="gap:12px"><span class="b">Für Oksana: Testseite</span><span class="s14 mut">Oben erscheint ein Schalter. Im Test beginnst du bei null, dein echter Lernstand bleibt unberührt.</span><button class="grey" data-schalter="${SCHALTER ? "aus" : "an"}">${SCHALTER ? "Schalter ausblenden" : "Schalter oben anzeigen"}</button></div>`;
if (SCHALTER) {
  const st = document.createElement("style");
  st.textContent = `:root{--leiste:calc(48px + env(safe-area-inset-top))}
.leiste{box-sizing:border-box;height:var(--leiste);max-width:480px;margin:0 auto;padding:env(safe-area-inset-top) 12px 0;display:flex;align-items:center;gap:8px;background:#F4F3F0;color:#1C1B1A}
.leiste.test{background:#6D28D9;color:#fff}
.leiste button{font:600 14px/1 Inter,system-ui,sans-serif;min-height:44px;min-width:44px;padding:0 14px;border:0;background:none;color:inherit;border-radius:10px;cursor:pointer}
.leiste button[aria-pressed=true]{background:#fff;color:#1C1B1A;box-shadow:inset 0 0 0 2px currentColor}
.leiste .vorne{margin-left:auto;text-decoration:underline;text-underline-offset:3px}
body.hat-leiste #app{height:calc(100dvh - var(--leiste))}body.hat-leiste #app.gross{height:calc((100dvh - var(--leiste)) / 1.14)}
body.hat-leiste .top{padding-top:10px}body.hat-leiste .menu{top:62px}`;
  document.head.append(st); document.body.classList.add("hat-leiste");
  const l = document.createElement("div"); l.className = "leiste" + (TEST ? " test" : ""); l.lang = "de"; l.setAttribute("role", "group"); l.setAttribute("aria-label", "Echte Seite oder Testseite");
  l.innerHTML = `<button data-schalter="echt" aria-pressed="${!TEST}">Echt</button><button data-schalter="test" aria-pressed="${TEST}">Test</button>${TEST ? '<button class="vorne" data-schalter="vorne">Von vorne</button>' : ""}`;
  document.body.prepend(l);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-schalter]"); if (!b) return; const was = b.dataset.schalter;
  if (was === "vorne") {
    if (!b.dataset.sicher) { b.dataset.sicher = 1; b.textContent = "Wirklich von vorne?"; setTimeout(() => { delete b.dataset.sicher; b.textContent = "Von vorne"; }, 4000); return; }
    // Alles aus dem Test löschen, in allen Sprachen. Nur Einträge mit Vorsatz, nie der echte Lernstand
    for (const k of Object.keys(localStorage)) if (k.startsWith(VORSATZ)) delete localStorage[k];
  } else if (was === "an") localStorage.setItem("rovno-schalter", "1");
  else if (was === "aus") { localStorage.removeItem("rovno-schalter"); localStorage.removeItem("rovno-test"); }
  else if ((was === "test") === TEST) return;
  else localStorage.setItem("rovno-test", was === "test" ? "1" : "0");
  location.reload();
});
// Läuft in jeder Sprache vor der App: window.KURSE zeigt, welche Kurse auf dem Handy sind, lädt und entfernt sie.
// geheim.js setzt laden.js und test.js (Testseite) davor und packt beides in eine Funktion. In der App braucht es vier Stellen:
//   Kursübersicht: KURSE.karte(id) || Lektionen    Menü: KURSE.menue()    Profil: KURSE.speicher()    window.addEventListener("kurse", neu zeichnen)
const St = window.KURS_STAND; if (!St || !St.kurse.length) return;
const basis = new URL("./", document.currentScript.src).href, ru = document.documentElement.lang === "ru", merk = "rovno-laden";
const T = ru ? { laden: "Загрузить", laedt: "Загрузка", mb: "МБ", karte: "Картинки и записи этого курса ещё не на телефоне.", danach: "Потом он работает и без интернета.", speicher: "Память телефона", info: "Удалите курс, который сейчас не нужен. Ваши успехи сохранятся.", weg: "Удалить", sicher: "Точно удалить?", netz: "Нет связи. Попробуйте ещё раз.", voll: "На телефоне мало места.", es: "Испанский", de: "Немецкий", ru: "Русский" }
  : { laden: "laden", laedt: "Wird geladen", mb: "MB", karte: "Bilder und Aufnahmen dieses Kurses sind noch nicht auf dem Handy.", danach: "Danach läuft er auch ohne Internet.", speicher: "Speicher auf dem Handy", info: "Entferne einen Kurs, den du gerade nicht brauchst. Dein Lernstand bleibt.", weg: "Entfernen", sicher: "Wirklich entfernen?", netz: "Keine Verbindung. Versuch es nochmal.", voll: "Auf dem Handy ist zu wenig Platz.", es: "Spanisch", de: "Deutsch", ru: "Russisch" };
const FLAGGE = { es: "#C60B1E 25%,#FFC400 25% 75%,#C60B1E 75%", de: "#111 33.4%,#D00 33.4% 66.7%,#FFCE00 66.7%", ru: "#fff 33.4%,#0039A6 33.4% 66.7%,#D52B1E 66.7%" }, VON = { es: "von Deutsch aus", de: "с русского языка", ru: "von Deutsch aus" };
let laeuft = "", anteil = 0, fehler = "", frage = "";
const voll = (K) => K.sprache + "/" + K.id, mb = (K) => Math.max(1, Math.round(K.bytes / 1e6)) + " " + T.mb, finde = (v) => St.kurse.find((K) => voll(K) === v), neu = () => window.dispatchEvent(new Event("kurse"));
const text = (K) => laeuft === voll(K) ? `${T.laedt} ${Math.floor(anteil * 100)} %` : ru ? `${T.laden} ${K.id} · ${mb(K)}` : `${K.id} ${T.laden} · ${mb(K)}`;
const knopf = (K, c = "btn") => `<button class="${c}" data-kurs-laden="${voll(K)}" ${laeuft ? "disabled" : ""}>${text(K)}</button>${fehler && fehler[0] === voll(K) ? `<p class="s14" role="alert" style="margin:0;color:#B91C1C">${fehler[1]}</p>` : ""}`;
async function laden(v) {
  const K = finde(v); if (!K || K.da || laeuft) return;
  laeuft = v; anteil = 0; fehler = ""; sessionStorage.setItem(merk, v); neu();
  try {
    const k = await holSchluessel(), I = await inhalt(k, basis);
    if (I.version !== St.version) { // Es gibt eine neuere Fassung: erst die holen. Danach startet die Seite neu und lädt den Kurs weiter.
      const r = await navigator.serviceWorker.getRegistration(basis); await r.update();
      for (let i = 0; i < 1200 && (r.installing || r.waiting); i++) await new Promise((ok) => setTimeout(ok, 100));
      const n = +(sessionStorage.getItem(merk + "-n") || 0); if (n > 1) throw new Error("Fassung"); sessionStorage.setItem(merk + "-n", n + 1); location.reload(); return;
    }
    const p = [...((await holKurse()) || []), ...mitSprache(v)];
    await ladeKurse(k, basis, I, mitSprache(v), (a) => { anteil = a; document.querySelectorAll(`[data-kurs-laden="${v}"]`).forEach((b) => { b.textContent = text(K); }); });
    await merkKurse(p); K.da = true;
  } catch (e) { fehler = [v, e.name === "QuotaExceededError" ? T.voll : T.netz]; }
  laeuft = ""; sessionStorage.removeItem(merk); sessionStorage.removeItem(merk + "-n"); neu();
}
async function entfernen(v) {
  const K = finde(v); if (!K || laeuft) return; frage = "";
  let p = ((await holKurse()) || []).filter((x) => x !== v); if (K.sprache !== St.sprache && !p.some((x) => x.startsWith(K.sprache + "/"))) p = p.filter((x) => x !== K.sprache);
  await merkKurse(p); K.da = false; neu(); const I = await gemerkt(St.version, basis); if (I) await aufraeumen(I, p, basis);
}
document.addEventListener("click", (e) => {
  const s = e.target.closest("[data-sprache]"); if (s && s.dataset.sprache !== St.sprache) { try { localStorage.setItem("rovno-kurs", s.dataset.sprache); } catch (f) {} location.href = basis + St.sprachen[s.dataset.sprache]; return; }
  const l = e.target.closest("[data-kurs-laden]"), w = e.target.closest("[data-kurs-weg]"); if (l) laden(l.dataset.kursLaden);
  if (w) { if (frage === w.dataset.kursWeg) entfernen(frage); else { frage = w.dataset.kursWeg; neu(); } }
});
window.KURSE = {
  // Inhalt des Menüs unter der Flagge: alle Sprachen, die es in der App gibt
  menue: () => Object.keys(St.sprachen).map((s) => `<button class="row" ${s === St.sprache ? 'data-a="menu" style="background:var(--grey)"' : ""} data-sprache="${s}"><i style="flex:none;width:30px;height:20px;border-radius:4px;box-shadow:0 0 0 1px #E7E2DA;background:linear-gradient(${FLAGGE[s]})"></i><span class="col g1" style="gap:0"><span class="b">${T[s]}</span>${s === St.sprache ? "" : `<span class="s13 mut" lang="${s === "de" ? "ru" : "de"}">${VON[s]}</span>`}</span>${s === St.sprache ? "✓" : ""}</button>`).join(""),
  da: (id) => { const K = finde(St.sprache + "/" + id); return !K || K.da; },
  karte: (id) => { const K = finde(St.sprache + "/" + id); return K && !K.da ? `<div class="card col" style="gap:12px"><p style="margin:0">${T.karte} ${T.danach}</p>${knopf(K)}</div>` : ""; },
  speicher: () => { const L = St.kurse.filter((K) => K.da || K.sprache === St.sprache); return `<div class="card col" style="gap:12px"><span class="b">${T.speicher}</span><span class="s14 mut">${T.info}</span>${L.map((K) => `<div class="row" style="justify-content:space-between;gap:12px"><span class="b">${T[K.sprache]} ${K.id}</span>${K.da ? `<button class="pill" style="min-height:44px" data-kurs-weg="${voll(K)}">${frage === voll(K) ? T.sicher : `${T.weg} · ${mb(K)}`}</button>` : `<span class="col">${knopf(K, "pill")}</span>`}</div>`).join("")}</div>${testKarte()}`; }
};
const offen = sessionStorage.getItem(merk); if (offen) setTimeout(() => laden(offen), 300);
})();
