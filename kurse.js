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
// Schalter „Live / Test“ für Oksana. Er erscheint oben erst, wenn man ihn auf diesem Handy im Profil einschaltet.
// Live: der richtige Lernstand, alles schaltet sich nacheinander frei. Test: eigener Lernstand, alles ist offen (KURSE.offen, das fragt jede app.js ab).
// „Von vorne“ setzt nur die Sprache zurück, in der man gerade ist. In Live wird der alte Lernstand vorher gesichert und lässt sich im Profil zurückholen.
// Im Test bekommen alle Einträge im localStorage einen Vorsatz. Den echten Lernstand kann die App dann weder lesen noch ändern. Das gilt von selbst für jede Sprache.
const VORSATZ = "rovno-probe:", GETEILT = ["rovno-kurs", "rovno-ohr", "rovno-claude", "rovno-schalter", "rovno-test"];
const SICHER = "rovno-sicherung:", STAND = { es: "rovno-es-v1", de: "rovno-mama-v1", ru: "rovno-ru-v1" }[window.KURS_STAND?.sprache];
const lies = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const SCHALTER = lies("rovno-schalter") === "1", TEST = SCHALTER && lies("rovno-test") === "1";
if (TEST) for (const m of ["getItem", "setItem", "removeItem"]) {
  const echt = Storage.prototype[m];
  Storage.prototype[m] = function (k, ...r) { return echt.call(this, this === window.localStorage && !GETEILT.includes(k) ? VORSATZ + k : k, ...r); };
}
const geschafft = (s) => { try { return Object.keys(JSON.parse(s).done).length; } catch (e) { return 0; } };
const testKarte = () => `<div class="card col" lang="de" style="gap:12px"><span class="b">Für Oksana: Live und Test</span><span class="s14 mut">Oben erscheint ein Schalter. In „Test“ sind alle Lektionen offen. In „Live“ geht es der Reihe nach, wie für alle anderen.</span><button class="grey" data-schalter="${SCHALTER ? "aus" : "an"}">${SCHALTER ? "Schalter ausblenden" : "Schalter oben anzeigen"}</button>${SCHALTER && !TEST && lies(SICHER + STAND) ? `<span class="s14 mut">Dein Lernstand von vorher ist gesichert (${geschafft(lies(SICHER + STAND))} geschafft).</span><button class="grey" data-schalter="zurueck">Alten Lernstand zurückholen</button>` : ""}</div>`;
if (SCHALTER) {
  const st = document.createElement("style");
  st.textContent = `:root{--leiste:calc(48px + env(safe-area-inset-top))}
#rand{display:none}
.leiste{position:sticky;top:0;z-index:21;box-sizing:border-box;height:var(--leiste);max-width:480px;margin:0 auto;padding:env(safe-area-inset-top) 12px 0;display:flex;align-items:center;gap:8px;background:#F4F3F0;color:#1C1B1A}
.leiste.test{background:#6D28D9;color:#fff}
.leiste button{font:600 14px/1 Inter,system-ui,sans-serif;min-height:44px;min-width:44px;padding:0 14px;border:0;background:none;color:inherit;border-radius:6px;cursor:pointer}
.leiste button[aria-pressed=true]{background:#fff;color:#1C1B1A;box-shadow:inset 0 0 0 2px currentColor}
.leiste .vorne{margin-left:auto;text-decoration:underline;text-underline-offset:3px}
body.hat-leiste #app{height:calc(100dvh - var(--leiste))}body.hat-leiste #app.gross{height:calc((100dvh - var(--leiste)) / 1.14)}
body.hat-leiste .top{padding-top:10px}body.hat-leiste .menu{top:62px}`;
  document.head.append(st); document.body.classList.add("hat-leiste");
  const l = document.createElement("div"); l.className = "leiste" + (TEST ? " test" : ""); l.lang = "de"; l.setAttribute("role", "group"); l.setAttribute("aria-label", "Live oder Test");
  l.innerHTML = `<button data-schalter="live" aria-pressed="${!TEST}">Live</button><button data-schalter="test" aria-pressed="${TEST}">Test</button><button class="vorne" data-schalter="vorne">Von vorne</button><button data-neu aria-label="Aktualisieren" title="Aktualisieren"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7"/></svg></button>`;
  document.body.prepend(l);
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-schalter]"); if (!b) return; const was = b.dataset.schalter;
  if (was === "vorne") {
    if (!b.dataset.sicher) { b.dataset.sicher = 1; b.textContent = "Wirklich von vorne?"; setTimeout(() => { delete b.dataset.sicher; b.textContent = "Von vorne"; }, 4000); return; }
    const alt = lies(STAND); // im Test ist das schon der Lernstand mit Vorsatz
    if (!TEST && alt && geschafft(alt) && geschafft(alt) >= geschafft(lies(SICHER + STAND))) localStorage.setItem(SICHER + STAND, alt);
    localStorage.removeItem(STAND);
  } else if (was === "zurueck") {
    const alt = lies(SICHER + STAND), jetzt = lies(STAND); if (!alt || TEST) return;
    localStorage.setItem(STAND, alt); if (jetzt && geschafft(jetzt)) localStorage.setItem(SICHER + STAND, jetzt); else localStorage.removeItem(SICHER + STAND);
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
const T = ru ? { laden: "Загрузить", laedt: "Загрузка", mb: "МБ", karte: "С интернетом можно всё посмотреть и сразу заниматься.", danach: "Чтобы заниматься без интернета, загрузите курс.", speicher: "Память телефона", info: "Удалите курс, который сейчас не нужен. Ваши успехи сохранятся.", weg: "Удалить", sicher: "Точно удалить?", netz: "Нет связи. Попробуйте ещё раз.", voll: "На телефоне мало места.", es: "Испанский", de: "Немецкий", ru: "Русский" }
  : { laden: "laden", laedt: "Wird geladen", mb: "MB", karte: "Mit Internet kannst du alles ansehen und gleich üben.", danach: "Zum Lernen ohne Internet lade den Kurs aufs Handy.", speicher: "Speicher auf dem Handy", info: "Entferne einen Kurs, den du gerade nicht brauchst. Dein Lernstand bleibt.", weg: "Entfernen", sicher: "Wirklich entfernen?", netz: "Keine Verbindung. Versuch es nochmal.", voll: "Auf dem Handy ist zu wenig Platz.", es: "Spanisch", de: "Deutsch", ru: "Russisch" };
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
// Kurse, die nicht geladen sind, holen ihre Bilder einzeln. Ohne Internet bleibt die Stelle leer, statt ein kaputtes Bild zu zeigen
addEventListener("error", (e) => { if (e.target.tagName === "IMG" && e.target.closest(".stage, .lade")) e.target.style.visibility = "hidden"; }, true);
window.KURSE = {
  offen: TEST, // Testseite: alle Lektionen sind offen, der Begrüßungsbildschirm fällt weg
  // Inhalt des Menüs unter der Flagge: alle Sprachen, die es in der App gibt
  menue: () => Object.keys(St.sprachen).map((s) => `<button class="row" ${s === St.sprache ? 'data-a="menu" style="background:var(--grey)"' : ""} data-sprache="${s}"><i style="flex:none;width:30px;height:20px;border-radius:4px;box-shadow:0 0 0 1px #E7E2DA;background:linear-gradient(${FLAGGE[s]})"></i><span class="col g1" style="gap:0"><span class="b">${T[s]}</span>${s === St.sprache ? "" : `<span class="s13 mut" lang="${s === "de" ? "ru" : "de"}">${VON[s]}</span>`}</span>${s === St.sprache ? "✓" : ""}</button>`).join(""),
  da: (id) => { const K = finde(St.sprache + "/" + id); return !K || K.da; },
  karte: (id) => { const K = finde(St.sprache + "/" + id); return K && !K.da ? `<div class="card col" style="gap:12px;margin:0 20px 20px"><p style="margin:0">${T.karte} ${T.danach}</p>${knopf(K, "grey")}</div>` : ""; },
  speicher: () => { const L = St.kurse.filter((K) => K.da || K.sprache === St.sprache); return `<div class="card col" style="gap:12px"><span class="b">${T.speicher}</span><span class="s14 mut">${T.info}</span>${L.map((K) => `<div class="row" style="justify-content:space-between;gap:12px"><span class="b">${T[K.sprache]} ${K.id}</span>${K.da ? `<button class="pill" style="min-height:44px" data-kurs-weg="${voll(K)}">${frage === voll(K) ? T.sicher : `${T.weg} · ${mb(K)}`}</button>` : `<span class="col">${knopf(K, "pill")}</span>`}</div>`).join("")}</div>${testKarte()}`; }
};
const offen = sessionStorage.getItem(merk); if (offen) setTimeout(() => laden(offen), 300);
// Neue Fassung holen: von selbst beim Öffnen, beim Zurückkehren und jede Minute, oder von Hand mit ↻ oben oder durch Herunterziehen.
// Die Dateien lädt diese Seite, danach ist der Offline-Speicher (sw.js) in wenigen Augenblicken umgestellt.
const N = ru ? { zieh: "Потяните вниз, чтобы обновить", los: "Отпустите, чтобы обновить", suche: "Проверяю обновления …", laedt: "Загружаю новую версию", gleich: "Почти готово …", da: "У вас новая версия.", spaeter: "Новая версия ещё не готова. Попробуйте через минуту.", nachher: "Новая версия появится после урока." }
  : { zieh: "Zum Aktualisieren ziehen", los: "Loslassen zum Aktualisieren", suche: "Suche nach einer neuen Version …", laedt: "Neue Version wird geladen", gleich: "Gleich fertig …", da: "Du hast die neueste Version.", spaeter: "Die neue Version ist noch nicht ganz da. Versuch es in einer Minute nochmal.", nachher: "Die neue Version erscheint nach der Lektion." };
const schild = document.createElement("div"); schild.setAttribute("role", "status"); schild.hidden = true;
schild.style.cssText = "position:fixed;z-index:30;left:50%;transform:translateX(-50%);top:calc(var(--leiste, env(safe-area-inset-top)) + 8px);box-sizing:border-box;width:max-content;max-width:calc(100% - 32px);padding:10px 16px;border-radius:8px;background:#1C1B1A;color:#fff;font:600 14px/1.35 Inter,system-ui,sans-serif;text-align:center;pointer-events:none";
document.body.append(schild);
let weg = 0; const zeig = (t, ms) => { clearTimeout(weg); schild.textContent = t; schild.hidden = !t; if (ms) weg = setTimeout(() => { schild.hidden = true; }, ms); };
const warte = (ms) => new Promise((ok) => setTimeout(ok, ms)), hauptseite = () => !!document.querySelector("#app .tabs, #app #name");
let dran = false, laut = false;
async function neueste(vonHand) {
  if (vonHand) { laut = true; zeig(N.suche); } if (dran) return; dran = true;
  try {
    // Von selbst wird erst nur die winzige Datei mit der Nummer der Fassung gelesen
    if (!laut) { const r = await fetch(basis + "version.txt?" + Date.now(), { cache: "no-store" }), v = r.ok ? (await r.text()).trim() : ""; if (!laut && (!v || v === St.version)) return; }
    const k = await holSchluessel(), I = await inhalt(k, basis);
    if (I.version === St.version) { if (laut) zeig(N.da, 2500); return; }
    await ladeKurse(k, basis, I, (await holKurse()) || [], (a) => { if (laut) zeig(`${N.laedt} · ${Math.floor(a * 100)} %`); }); if (laut) zeig(N.gleich);
    const r = await navigator.serviceWorker.register(basis + "sw.js", { scope: basis, updateViaCache: "none" });
    for (let i = 0; i < 240; i++) {
      if (!r.installing && !r.waiting) { if (await caches.has("rovno-" + I.version)) { await warte(300); if (laut) { if (hauptseite()) location.reload(); else zeig(N.nachher, 4000); } return; } if (i % 40 === 0) r.update().catch(() => {}); }
      await warte(250);
    }
    if (laut) zeig(N.spaeter, 5000);
  } catch (e) { if (laut) zeig(e.name === "QuotaExceededError" ? T.voll : T.netz, 4000); } finally { dran = laut = false; }
}
if ("serviceWorker" in navigator) {
  const still = () => { if (document.visibilityState === "visible" && navigator.onLine) neueste(false); };
  // Nach dem Aufwecken hat das Handy oft noch kein Netz, darum mehrmals
  const wach = () => [0, 3000, 10000].forEach((ms) => setTimeout(still, ms));
  wach(); setInterval(still, 60000); window.addEventListener("online", still); window.addEventListener("pageshow", (e) => { if (e.persisted) wach(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") wach(); });
  document.addEventListener("click", (e) => { if (e.target.closest("[data-neu]")) neueste(true); });
  let y0 = null, zug = 0;
  document.addEventListener("touchstart", (e) => { const s = e.target.closest?.("#app .scroll"); zug = 0; y0 = e.touches.length === 1 && !dran && s && s.scrollTop <= 0 && document.querySelector("#app .tabs") ? [e.touches[0].clientX, e.touches[0].clientY, s] : null; }, { passive: true });
  document.addEventListener("touchmove", (e) => {
    if (!y0) return; const dx = Math.abs(e.touches[0].clientX - y0[0]), dy = e.touches[0].clientY - y0[1];
    if (y0[2].scrollTop > 0 || (!zug && dx > 12 && dx > dy)) { y0 = null; if (zug) zeig(""); return; } // seitlich wischen oder normal scrollen
    zug = dy; if (dy > 24) zeig(dy > 90 ? N.los : N.zieh); else zeig("");
  }, { passive: true });
  const ende = () => { if (!y0) return; y0 = null; if (zug > 90) neueste(true); else if (zug > 24) zeig(""); };
  document.addEventListener("touchend", ende); document.addEventListener("touchcancel", () => { if (y0) { y0 = null; if (zug > 24) zeig(""); } });
}
// Konto mit Name und PIN, Rangliste der Woche, Sicherung vom Lernstand. Läuft in jeder Sprache, app.js muss nichts davon wissen.
// Anzeige: KURSE.konto() im Profil, Abmelden bei KURSE.speicher() in den Einstellungen.
// Hochgeladen wird nur der Lernstand, vorher auf dem Handy verschlüsselt. Schlüssel (rovno-ohr, rovno-claude) und der Testmodus bleiben hier.
if (St.konto && !TEST) {
  const O = St.konto, KONTO = "rovno-konto", PKT = "rovno-punkte", BILDER = "rovno-bilder", ALLE = { es: "rovno-es-v1", de: "rovno-mama-v1", ru: "rovno-ru-v1" };
  const X = ru ? { titel: "Рейтинг недели", rein: "Войти", name: "Ваше имя", pin: "PIN-код, 4–8 цифр", warum: "Введите имя и PIN-код. Тогда вы увидите, кто сколько занимался, а ваши успехи сохранятся в интернете.", neu: "Создать новый профиль", neuFrage: (n) => `Имени «${n}» ещё нет. Создать новый профиль? Запомните свой PIN-код.`, zurueck: "Исправить имя", moment: "Минутку …", kurz: "Имя — минимум 2 буквы, PIN-код — от 4 до 8 цифр.", falsch: (n) => `PIN-код неверный. Осталось попыток: ${n}.`, sperre: (m) => `Слишком много попыток. Попробуйте через ${m} мин.`, vergeben: "Это имя уже занято.", voll: "Больше профилей создать нельзя.", netz: "Нет связи. Попробуйте ещё раз.", ich: "вы", p: "очков", gut: "Успехи сохранены в интернете.", warten: "Успехи сохранятся, когда будет интернет.", konto: "Профиль в рейтинге", raus: "Выйти", rausSicher: "Точно выйти?", wahl: "В интернете сохранены другие успехи. Какие оставить?", hier: (n) => `Этот телефон (пройдено: ${n})`, dort: (n) => `Интернет (пройдено: ${n})`, weg: "Вы вышли из профиля. Войдите ещё раз.", serie: "Дней подряд", foto: "Добавить фото", fotoNeu: "Изменить фото", fotoWeg: "Удалить фото", fotoInfo: "Видно только вашей группе.", schieb: "Двигайте фото пальцем", gross: "Размер", nimm: "Сохранить", nicht: "Отмена", fotoKaputt: "Это фото не открывается. Выберите другое." }
    : { titel: "Rangliste der Woche", rein: "Anmelden", name: "Dein Name", pin: "PIN, 4 bis 8 Ziffern", warum: "Gib Namen und PIN ein. Dann siehst du, wer wie viel geübt hat, und dein Fortschritt ist online gesichert.", neu: "Neu anlegen", neuFrage: (n) => `„${n}“ gibt es noch nicht. Neu anlegen? Merk dir deine PIN gut.`, zurueck: "Namen ändern", moment: "Einen Moment …", kurz: "Der Name braucht mindestens 2 Buchstaben, die PIN 4 bis 8 Ziffern.", falsch: (n) => `Die PIN stimmt nicht. Noch ${n} ${n === 1 ? "Versuch" : "Versuche"}.`, sperre: (m) => `Zu viele Versuche. Probier es in ${m} Min. wieder.`, vergeben: "Den Namen gibt es schon.", voll: "Mehr Konten gehen nicht.", netz: "Keine Verbindung. Versuch es nochmal.", ich: "du", p: "Punkte", gut: "Dein Fortschritt ist online gesichert.", warten: "Gesichert wird, sobald du Internet hast.", konto: "Angemeldet als", raus: "Abmelden", rausSicher: "Wirklich abmelden?", wahl: "Im Internet liegt ein anderer Lernstand. Welchen möchtest du behalten?", hier: (n) => `Dieses Handy (${n} geschafft)`, dort: (n) => `Internet (${n} geschafft)`, weg: "Du bist abgemeldet. Melde dich bitte neu an.", serie: "Tage hintereinander", foto: "Foto hinzufügen", fotoNeu: "Foto ändern", fotoWeg: "Foto entfernen", fotoInfo: "Sehen nur die Leute in eurer Rangliste.", schieb: "Schieb das Foto mit dem Finger zurecht", gross: "Größe", nimm: "Speichern", nicht: "Abbrechen", fotoKaputt: "Das Foto lässt sich nicht öffnen. Nimm bitte ein anderes." };
  const LANG = ru ? { es: "испанский", de: "немецкий", ru: "русский" } : { es: "Spanisch", de: "Deutsch", ru: "Russisch" };
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const setz = Storage.prototype.setItem, json = (k, sonst) => { try { return JSON.parse(lies(k)) || sonst; } catch (e) { return sonst; } }, merke = (k, v) => { try { setz.call(localStorage, k, JSON.stringify(v)); } catch (e) {} };
  const hexe = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""), ausHex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16)), text8 = (t) => new TextEncoder().encode(t);
  const finger = async (t) => hexe(await crypto.subtle.digest("SHA-256", text8(t)));
  let K = json(KONTO, null), rang = K?.rang || [], meldung = "", stand = "", frageNeu = false, frageWeg = false, wahl = null, arbeitet = false, entwurf = { name: null, pin: "" }, kopf = false;
  const montag = (t = Date.now()) => { const d = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(t) + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); };

  // ---------- Punkte: für alle Sprachen gleich, deshalb hier gezählt und nicht in den Kursen ----------
  let P = json(PKT, null); if (!P?.geraet) P = { geraet: hexe(crypto.getRandomValues(new Uint8Array(8))), wochen: {} };
  const punkt = (n) => { const w = montag(), k = St.sprache; (P.wochen[w] ||= {})[k] = (P.wochen[w][k] || 0) + n; for (const x of Object.keys(P.wochen).sort().slice(0, -2)) delete P.wochen[x]; merke(PKT, P); };
  let fertig = geschafft(lies(STAND)), tat = 0;
  Storage.prototype.setItem = function (k, v) { setz.call(this, k, v); if (this === window.localStorage && k === STAND) { const n = geschafft(v); if (n > fertig) punkt(10); fertig = n; } };
  for (const a of ["pointerdown", "keydown", "input"]) document.addEventListener(a, () => { tat = Date.now(); }, { passive: true, capture: true });
  setInterval(() => { if (document.visibilityState === "visible" && !hauptseite() && Date.now() - tat < 90000) punkt(0.5); }, 15000);

  // ---------- Serie: Tage hintereinander, egal in welcher Sprache ----------
  const tagK = (d) => d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"), vorTagen = (n) => { const d = new Date(); d.setHours(12); d.setDate(d.getDate() - n); return tagK(d); };
  function meineSerie() {
    const act = Object.assign({}, ...Object.values(ALLE).map((k) => json(k, null)?.act || {})), a = act[vorTagen(0)] ? 0 : 1; let n = 0;
    while (act[vorTagen(a + n)]) n++; return n ? { tage: n, bis: vorTagen(a) } : undefined;
  }
  // Wer weder heute noch gestern geübt hat, steht bei 0. Grau heißt: heute noch nicht geübt
  const serie = (r) => { const n = r.bis >= vorTagen(1) ? r.serie : 0, heute = r.bis >= vorTagen(0); return `<span role="img" aria-label="${X.serie}: ${n}" style="white-space:nowrap"><span aria-hidden="true"><span style="${n && heute ? "" : "filter:grayscale(1);opacity:.45"}">🔥</span> ${n}</span></span>`; };

  // ---------- Server ----------
  async function frag(tun, x = {}, bleibt = false) {
    const r = await fetch(O.url, { method: "POST", body: JSON.stringify({ k: O.api, tun, token: K?.token, ...x }), keepalive: bleibt }), j = await r.json();
    if (!r.ok) throw Object.assign(new Error(j.fehler), j); return j;
  }
  // Aus der PIN wird schon auf dem Handy ein langer Wert. Die PIN selbst verlässt das Handy nie.
  async function ausPin(name, pin) {
    const roh = await crypto.subtle.importKey("raw", text8(pin), "PBKDF2", false, ["deriveBits"]);
    return hexe(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text8("rovno-pin:" + O.daten + ":" + name.toLowerCase()), iterations: 300000 }, roh, 256));
  }
  const zuKey = (() => { let k; return () => k ||= crypto.subtle.importKey("raw", ausHex(O.daten), "AES-GCM", false, ["encrypt", "decrypt"]); })();
  const strom = async (b, s) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(s)).arrayBuffer());
  async function packen(t) {
    const klein = !!window.CompressionStream, b = klein ? await strom(text8(t), new CompressionStream("gzip")) : text8(t), iv = crypto.getRandomValues(new Uint8Array(12));
    const c = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await zuKey(), b)); let s = ""; for (const x of [klein ? 1 : 0, ...iv, ...c]) s += String.fromCharCode(x); return btoa(s);
  }
  async function auspacken(t) {
    const b = Uint8Array.from(atob(t), (c) => c.charCodeAt(0)), d = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b.slice(1, 13) }, await zuKey(), b.slice(13)));
    return new TextDecoder().decode(b[0] ? await strom(d, new DecompressionStream("gzip")) : d);
  }

  // ---------- Abgleich ----------
  // K.fass[kurs] = { rev, h }: die Fassung im Netz, die dieses Handy zuletzt gesehen hat, und der Fingerabdruck vom Lernstand dazu
  const leer = (t) => { if (!t) return true; try { const s = JSON.parse(t); return !Object.keys(s.done || {}).length && !Object.keys(s.srs || {}).length && !s.xp; } catch (e) { return true; } };
  const behalte = () => merke(KONTO, { ...K, rang });
  async function hoch(kurs, t, basis, bleibt) { const r = await frag("sichern", { kurs, basis, n: geschafft(t), daten: await packen(t) }, bleibt); K.fass[kurs] = { rev: r.rev, h: await finger(t) }; behalte(); }
  async function runter(kurs) {
    const s = await frag("holen", { kurs }), t = await auspacken(s.daten); JSON.parse(t); const alt = lies(ALLE[kurs]);
    if (!leer(alt)) setz.call(localStorage, "rovno-vorher:" + ALLE[kurs], alt); // der bisherige Stand bleibt auf dem Handy liegen
    setz.call(localStorage, ALLE[kurs], t); K.fass[kurs] = { rev: s.rev, h: await finger(t) }; behalte();
    if (kurs === St.sprache) { fertig = geschafft(t); location.reload(); await new Promise(() => {}); } // die App hat noch den alten Stand im Kopf
  }
  let dranKonto = false, nochmal = false;
  async function abgleich(bleibt = false) {
    if (!K || dialog) return; if (dranKonto) { nochmal = true; return; } dranKonto = true;
    try {
      const w = montag(), vor = montag(Date.parse(w + "T12:00:00Z") - 6048e5), punkte = Object.entries(P.wochen).filter(([x]) => x === w || x === vor).flatMap(([x, m]) => Object.entries(m).map(([kurs, n]) => ({ woche: x, kurs, punkte: Math.floor(n) })));
      const r = await frag("abgleich", { geraet: P.geraet, punkte, serie: meineSerie(), berichte: berichte() }, bleibt); rang = r.rang; wahl = null; behalte(); await holBilder().catch(() => {});
      for (const kurs of [...Object.keys(ALLE).filter((x) => x !== St.sprache), St.sprache]) {
        const t = lies(ALLE[kurs]), da = r.staende.find((x) => x.kurs === kurs), F = K.fass[kurs], h = t && await finger(t);
        const netz = da && da.rev !== F?.rev, hier = t && h !== F?.h && !(leer(t) && !F);
        if (netz && hier) { if (kurs === St.sprache) wahl = { kurs, rev: da.rev, dort: da.n, hier: geschafft(t) }; } // nie still überschreiben
        else if (netz) { if (kurs !== St.sprache || hauptseite()) await runter(kurs); }
        else if (hier) await hoch(kurs, t, da?.rev || 0, bleibt);
      }
      stand = "gut";
    } catch (e) { if (e.message === "abgemeldet") { K = null; localStorage.removeItem(KONTO); meldung = X.weg; } else stand = "warten"; }
    finally { dranKonto = false; }
    if (nochmal) { nochmal = false; return abgleich(); } zeichne();
  }
  // Wochenbericht: nur wer ihn in den Einstellungen einschaltet (S.bericht), schickt je Thema drei Zahlen: geübt, falsch, mit Hilfe. Keine Sätze, keine Antworten
  const berichte = () => Object.entries(ALLE).flatMap(([kurs, k]) => { const s = json(k, null); if (!s?.bericht) return []; const W = {}; for (const [id, m] of Object.entries(s.thema || {})) for (const [w, z] of Object.entries(m || {})) if (/^[a-z]{2,24}$/.test(id) && /^\d{4}-\d\d-\d\d$/.test(w)) (W[w] ||= {})[id] = [0, 1, 2].map((i) => Math.min(20000, Math.max(0, Math.round(+z?.[i] || 0)))); return Object.keys(W).sort().slice(-2).map((woche) => ({ kurs, woche, themen: Object.fromEntries(Object.entries(W[woche]).slice(0, 30)) })); }).slice(0, 6); // ein ungültiger Bericht würde sonst den ganzen Abgleich stoppen
  const zeichne = () => { if (!document.activeElement?.matches?.("input")) neu(); };
  const bald = () => { if (document.visibilityState === "visible" && navigator.onLine) abgleich(); };
  setTimeout(bald, 1500); setInterval(bald, 120000); window.addEventListener("online", bald);
  document.addEventListener("visibilitychange", () => { if (K) abgleich(document.visibilityState === "hidden"); });

  // ---------- Profilbilder: klein und verschlüsselt, auf dem Handy gemerkt (id: { rev, url }) ----------
  let bilder = json(BILDER, {}), dialog = null, fotoFehler = false;
  const istBild = (u) => typeof u === "string" && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(u);
  async function holBilder() {
    for (const id of Object.keys(bilder)) if (!rang.some((r) => String(r.id) === id && r.bild)) delete bilder[id];
    const ids = rang.filter((r) => r.bild && bilder[r.id]?.rev !== r.bild).map((r) => r.id);
    if (ids.length) for (const b of (await frag("bilder", { ids })).bilder) { const url = await auspacken(b.daten).catch(() => ""); bilder[b.id] = { rev: b.rev, url: istBild(url) ? url : "" }; }
    merke(BILDER, bilder);
  }
  const kreis = (r, g) => { const u = r.bild && bilder[r.id]?.url, st = `flex:none;width:${g}px;height:${g}px;border-radius:50%`; return istBild(u) ? `<img src="${u}" alt="" style="${st};object-fit:cover">` : `<span aria-hidden="true" class="b" style="${st};display:flex;align-items:center;justify-content:center;background:#E7E2DA;color:#57534E;font-size:${Math.round(g * 0.42)}px">${esc([...r.name][0].toUpperCase())}</span>`; };
  // Ausschnitt wählen: schieben mit dem Finger, Größe mit dem Regler. Gespeichert werden nur 192 x 192 Punkte, ohne Ort und Aufnahmedaten
  async function zuschneiden(datei) {
    const quelle = URL.createObjectURL(datei), im = new Image(); im.src = quelle;
    try { await im.decode(); } catch (e) { URL.revokeObjectURL(quelle); fotoFehler = true; neu(); return; }
    const G = 288, d = dialog = document.createElement("dialog"), W = im.naturalWidth, H = im.naturalHeight; let z = 1, x = W / 2, y = H / 2, griff = null;
    d.setAttribute("aria-label", X.schieb); d.style.cssText = "box-sizing:border-box;width:min(340px,calc(100vw - 24px));padding:20px;border:0;border-radius:8px;background:#fff;color:#1C1B1A;font-family:Inter,system-ui,sans-serif";
    d.innerHTML = `<div style="display:flex;flex-direction:column;align-items:center;gap:16px"><span class="b" style="text-align:center">${X.schieb}</span><canvas width="${G * 2}" height="${G * 2}" style="width:100%;max-width:${G}px;aspect-ratio:1;border-radius:50%;background:#E7E2DA;touch-action:none;cursor:grab"></canvas><label class="s14" style="width:100%;display:flex;align-items:center;gap:12px">${X.gross}<input type="range" min="1" max="4" step="0.01" value="1" style="flex:1;min-height:44px;accent-color:var(--ac)"></label><p class="s14" role="alert" hidden style="margin:0;color:#B91C1C">${X.netz}</p><button class="btn" data-f="ja" style="width:100%">${X.nimm}</button><button class="grey" data-f="nein" style="width:100%">${X.nicht}</button></div>`;
    document.body.append(d); d.showModal();
    const c = d.querySelector("canvas"), male = (ziel, g) => { const s = Math.min(W, H) / z, r = s / 2; x = Math.min(W - r, Math.max(r, x)); y = Math.min(H - r, Math.max(r, y)); const k = ziel.getContext("2d"); k.fillStyle = "#fff"; k.fillRect(0, 0, g, g); k.imageSmoothingQuality = "high"; k.drawImage(im, x - r, y - r, s, s, 0, 0, g, g); };
    male(c, G * 2); const zu = () => { URL.revokeObjectURL(quelle); d.remove(); dialog = null; };
    c.onpointerdown = (e) => { c.setPointerCapture(e.pointerId); griff = [e.clientX, e.clientY]; }; c.onpointerup = c.onpointercancel = () => { griff = null; };
    c.onpointermove = (e) => { if (!griff) return; const f = Math.min(W, H) / z / c.clientWidth; x -= (e.clientX - griff[0]) * f; y -= (e.clientY - griff[1]) * f; griff = [e.clientX, e.clientY]; male(c, G * 2); };
    d.querySelector("input").oninput = (e) => { z = +e.target.value; male(c, G * 2); };
    d.oncancel = zu; d.querySelector("[data-f=nein]").onclick = zu;
    d.querySelector("[data-f=ja]").onclick = async (e) => {
      const b = e.currentTarget, k = document.createElement("canvas"); k.width = k.height = 192; male(k, 192); b.disabled = true; b.textContent = X.moment; d.querySelector("p").hidden = true;
      try { await frag("bild", { daten: await packen(k.toDataURL("image/jpeg", 0.82)) }); } catch (f) { b.disabled = false; b.textContent = X.nimm; d.querySelector("p").hidden = false; return; }
      zu(); neu(); abgleich();
    };
  }
  // Das Auswahlfeld steht außerhalb der Karte: Wird sie neu gezeichnet, während die Fotos offen sind, geht die Auswahl nicht verloren
  const fotoFeld = Object.assign(document.createElement("input"), { type: "file", accept: "image/*", hidden: true }); fotoFeld.dataset.konto = "foto"; document.body.append(fotoFeld);
  fotoFeld.onchange = () => { const f = fotoFeld.files[0]; fotoFeld.value = ""; fotoFehler = false; if (f && K) zuschneiden(f); };

  // ---------- Anmelden ----------
  const meinName = () => entwurf.name ?? String(json(STAND, null)?.name || "").trim().slice(0, 20); // vorgeschlagen wird der Name aus dem Profil
  async function anmelden(neuAn) {
    const name = meinName().replace(/\s+/g, " ").trim(), pin = entwurf.pin.trim(); if (arbeitet) return;
    if (name.length < 2 || !/^\d{4,8}$/.test(pin)) { meldung = X.kurz; return neu(); }
    arbeitet = true; meldung = ""; neu();
    try {
      const r = await frag("anmelden", { name, pin: await ausPin(name.normalize("NFC"), pin), neu: neuAn });
      K = { token: r.token, name: r.name, fass: {} }; rang = []; behalte(); entwurf = { name: null, pin: "" }; frageNeu = false; arbeitet = false; await abgleich();
    } catch (e) { arbeitet = false; frageNeu = e.message === "unbekannt"; meldung = frageNeu ? "" : e.message === "pin" ? X.falsch(e.noch) : e.message === "gesperrt" ? X.sperre(e.minuten) : X[e.message] && ["vergeben", "voll"].includes(e.message) ? X[e.message] : X.netz; }
    neu();
  }
  document.addEventListener("input", (e) => { const f = e.target.dataset?.konto; if (f === "name" || f === "pin") entwurf[f] = e.target.value; });
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && ["name", "pin"].includes(e.target.dataset?.konto)) anmelden(false); });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-konto]"); if (!b) return; const was = b.dataset.konto;
    if (was === "fotowahl") fotoFeld.click();
    else if (was === "fotoweg") { b.disabled = true; try { await frag("bild", { daten: "" }); await abgleich(); } catch (f) { stand = "warten"; neu(); } }
    else if (was === "rein") anmelden(false); else if (was === "neu") anmelden(true); else if (was === "aendern") { frageNeu = false; neu(); }
    else if (was === "raus") {
      if (!frageWeg) { frageWeg = true; neu(); setTimeout(() => { frageWeg = false; neu(); }, 4000); return; }
      await abgleich(); await frag("abmelden").catch(() => {}); K = null; rang = []; localStorage.removeItem(KONTO); bilder = {}; localStorage.removeItem(BILDER); P = { geraet: hexe(crypto.getRandomValues(new Uint8Array(8))), wochen: {} }; merke(PKT, P); frageWeg = false; neu();
    } else if (wahl && (was === "hier" || was === "dort")) {
      const w = wahl; wahl = null; neu();
      try { if (was === "dort") await runter(w.kurs); else await hoch(w.kurs, lies(ALLE[w.kurs]), w.rev); } catch (f) { stand = "warten"; } abgleich();
    }
  });
  const fehlerText = () => (meldung ? `<p class="s14" role="alert" style="margin:0;color:#B91C1C">${esc(meldung)}</p>` : "");
  const wahlKarte = () => (wahl ? `<div class="card col" style="gap:12px"><span class="b">${X.wahl}</span><button class="grey" data-konto="hier">${X.hier(wahl.hier)}</button><button class="grey" data-konto="dort">${X.dort(wahl.dort)}</button></div>` : "");
  const fotoKnoepfe = (ich) => `<button class="pill" style="min-height:44px" data-konto="fotowahl">${ich.bild ? X.fotoNeu : X.foto}</button>${ich.bild ? `<button class="s14 mut" style="min-height:44px;padding:0;text-align:left;text-decoration:underline;text-underline-offset:3px" data-konto="fotoweg">${X.fotoWeg}</button>` : `<span class="s13 mut">${X.fotoInfo}</span>`}${fotoFehler ? `<p class="s14" role="alert" style="margin:0;color:#B91C1C">${X.fotoKaputt}</p>` : ""}`;
  const karte = () => {
    if (!K) return `<span class="lab">${X.titel}</span><div class="card col" style="gap:12px"><span class="s14 mut">${X.warum}</span>${frageNeu
      ? `<span class="b">${esc(X.neuFrage(meinName().trim()))}</span><button class="btn" data-konto="neu" ${arbeitet ? "disabled" : ""}>${arbeitet ? X.moment : X.neu}</button><button class="grey" data-konto="aendern">${X.zurueck}</button>`
      : `<input class="inp" data-konto="name" placeholder="${X.name}" aria-label="${X.name}" value="${esc(meinName())}" maxlength="20" autocomplete="off" style="font-size:16px"><input class="inp" data-konto="pin" placeholder="${X.pin}" aria-label="${X.pin}" value="${esc(entwurf.pin)}" inputmode="numeric" maxlength="8" autocomplete="off" style="font-size:16px"><button class="btn" data-konto="rein" ${arbeitet ? "disabled" : ""}>${arbeitet ? X.moment : X.rein}</button>`}${fehlerText()}</div>`;
    const ich = rang.find((r) => r.ich), ichKarte = ich && !kopf ? `<div class="card row" style="gap:16px">${kreis(ich, 72)}<div class="col g1" style="gap:8px;align-items:flex-start;min-width:0"><span class="b" style="overflow-wrap:anywhere">${esc(ich.name)}</span>${fotoKnoepfe(ich)}</div></div>` : "";
    return `${ichKarte}<span class="lab">${X.titel}</span>${wahlKarte()}<div class="card col" style="gap:0">${rang.map((r, i) => `<div class="row" style="min-height:52px;gap:12px;padding:6px 10px;margin:0 -10px;border-radius:6px;${r.ich ? "background:var(--grey)" : ""}"><span class="b" style="width:22px;text-align:center">${r.punkte ? 1 + rang.filter((y) => y.punkte > r.punkte).length : "–"}</span>${kreis(r, 40)}<span class="col g1" style="gap:0;min-width:0"><span class="b" style="overflow-wrap:anywhere">${esc(r.name)}${r.ich ? ` <span class="mut s13">(${X.ich})</span>` : ""}</span><span class="s13 mut">${[serie(r), ...(r.kurse.length ? [r.kurse.map((k) => LANG[k]).join(", ")] : [])].join(" · ")}</span></span><span class="b" style="white-space:nowrap">${r.punkte} <span class="s13 mut">${X.p}</span></span></div>`).join("")}</div><span class="s13 mut" role="status">${stand === "gut" ? X.gut : stand ? X.warten : ""}</span>`;
  };
  // Für den Kopf im Profil: bild() füllt den Kreis, foto() liefert die Knöpfe dazu. Ohne Anmeldung sind beide leer. Ruft die app.js foto() nicht auf, steht beides in der eigenen Karte
  window.KURSE.bild = () => { const ich = rang.find((r) => r.ich), u = K && ich?.bild && bilder[ich.id]?.url; return istBild(u) ? `<img src="${u}" alt="" style="display:block;width:100%;height:100%;border-radius:50%;object-fit:cover">` : ""; };
  window.KURSE.foto = () => { kopf = true; const ich = K && rang.find((r) => r.ich); return ich ? fotoKnoepfe(ich) : ""; };
  window.KURSE.konto = karte;
  window.KURSE.punkt = punkt; // Extra-Punkte aus einer Aufgabe, zum Beispiel je Detail bei „Beschreibe das Foto“
  // Abmelden steht hinter dem Zahnrad, über dem Speicher
  const abmeldeKarte = () => (K ? `<div class="card row" style="justify-content:space-between;gap:12px"><span class="col g1" style="gap:2px;min-width:0"><span class="b">${X.konto}</span><span class="s14 mut" style="overflow-wrap:anywhere">${esc(K.name)}</span></span><button class="pill" style="min-height:44px" data-konto="raus">${frageWeg ? X.rausSicher : X.raus}</button></div>` : "");
  const speicher = window.KURSE.speicher; window.KURSE.speicher = () => abmeldeKarte() + speicher();
}
})();
