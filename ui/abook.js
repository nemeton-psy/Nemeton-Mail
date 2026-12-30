// Nemeton Mail – Adressbuch und Vorschläge beim Tippen einer Adresse.
// Gespeichert wird jede Adresse, der du schreibst, mit Anzahl und Datum.
// Beim Start werden außerdem alle Adressen aus „Gesendet“ übernommen,
// damit auch früher (z.B. mit Thunderbird) benutzte Adressen dabei sind.
"use strict";

// Eintrag: { addr, name, count, last }  (last = Sekunden seit 1970)
function abook() {
  let b = null;
  try { b = JSON.parse(load("abook") || "null"); } catch {}
  if (b && typeof b === "object") return b;
  // Einmalig: alte einfache Liste übernehmen
  b = {};
  let old = [];
  try { old = JSON.parse(load("addrbook") || "[]"); } catch {}
  const now = Date.now() / 1000;
  old.forEach((v, i) => {
    const a = splitAddr(v);
    const k = a.addr.toLowerCase();
    if (validAddr(k)) b[k] = { addr: k, name: a.name, count: 1, last: now - i * 60 };
  });
  saveAbook(b);
  return b;
}
function saveAbook(b) { store("abook", JSON.stringify(b)); }

// Nach dem Senden: Adressen zählen.
function rememberAddresses(list) {
  const b = abook(), now = Math.floor(Date.now() / 1000);
  for (const v of list) {
    const a = typeof v === "string" ? splitAddr(v) : v;
    const k = (a.addr || "").toLowerCase();
    if (!validAddr(k) || isMine(k)) continue;
    const e = b[k] || (b[k] = { addr: k, name: "", count: 0, last: 0 });
    e.count += 1; e.last = now;
    if (a.name && !e.fixed) e.name = a.name;
  }
  saveAbook(b);
}

// Adressen aus dem Ordner „Gesendet“ übernehmen (alle 6 Stunden).
async function syncAbookFromServer(force) {
  const t = Number(load("abookSync")) || 0;
  if (!force && Date.now() - t < 6 * 3600e3) return 0;
  let list;
  try { list = await invoke("sent_addresses"); } catch { return -1; }
  const b = abook();
  let added = 0;
  for (const s of list) {
    if (isMine(s.addr) || !validAddr(s.addr)) continue;
    const e = b[s.addr];
    if (!e) { b[s.addr] = { addr: s.addr, name: s.name, count: s.count, last: s.last }; added++; continue; }
    if (e.deleted) continue;
    e.count = Math.max(e.count, s.count);
    if (s.last > e.last) e.last = s.last;
    if (!e.name && s.name) e.name = s.name;
  }
  saveAbook(b);
  store("abookSync", String(Date.now()));
  return added;
}

// Alle bekannten Adressen, die besten zuerst. Absender aus der aktuellen
// Liste kommen dazu (ganz hinten), auch wenn du ihnen noch nie geschrieben hast.
function knownEntries() {
  const b = abook();
  const out = Object.values(b).filter((e) => !e.deleted);
  const have = new Set(out.map((e) => e.addr));
  for (const m of S.list) {
    const k = (m.from_addr || "").toLowerCase();
    if (!k || have.has(k) || isMine(k) || b[k]?.deleted || !validAddr(k) || m.bulk) continue;
    have.add(k);
    out.push({ addr: k, name: m.from && m.from !== m.from_addr ? m.from : "", count: 0, last: m.date || 0 });
  }
  return out;
}
function knownAddresses() { return knownEntries().map((e) => addrString(e)); }

// Wie gut passt ein Eintrag zu dem, was getippt wurde?
function matchRank(e, q) {
  const addr = e.addr, name = (e.name || "").toLowerCase();
  if (addr.startsWith(q)) return 3;
  if (name.startsWith(q)) return 3;
  if (name.split(/[\s,.\-_'"()]+/).some((w) => w && w.startsWith(q))) return 2;
  const [local, domain] = addr.split("@");
  if (local.split(/[.\-_+]/).some((w) => w.startsWith(q)) || (domain || "").startsWith(q)) return 2;
  if (q.length >= 3 && (addr.includes(q) || name.includes(q))) return 1;
  return 0;
}
function useScore(e) {
  const days = Math.max(0, (Date.now() / 1000 - (e.last || 0)) / 86400);
  return Math.log2(1 + (e.count || 0)) * 2 + 3 / (1 + days / 30);
}
function suggest(q, exclude) {
  q = q.trim().toLowerCase().replace(/^"|"$/g, "");
  if (!q) return [];
  const words = q.split(/\s+/).filter(Boolean);
  const res = [];
  for (const e of knownEntries()) {
    if (exclude.has(e.addr)) continue;
    let r = Infinity;
    for (const w of words) { const x = matchRank(e, w); if (!x) { r = 0; break; } r = Math.min(r, x); }
    if (r) res.push({ e, s: r * 10 + useScore(e) });
  }
  return res.sort((a, b) => b.s - a.s).slice(0, 8).map((x) => x.e);
}

/* ---------- Vorschlagsliste unter dem Adressfeld ---------- */
const sugBox = document.createElement("div");
sugBox.className = "sugbox"; sugBox.hidden = true; sugBox.setAttribute("role", "listbox");
document.body.appendChild(sugBox);
let sugFor = null, sugIdx = 0, sugItems = [];

function hideSuggest() { sugBox.hidden = true; sugFor = null; sugItems = []; }
function showSuggest(input) {
  const have = new Set([...document.querySelectorAll("#compose .chip")].map((c) => c.dataset.addr.toLowerCase()));
  sugItems = suggest(input.value, have);
  if (!sugItems.length) return hideSuggest();
  sugFor = input; sugIdx = 0;
  sugBox.innerHTML = "";
  sugItems.forEach((e, i) => {
    const d = document.createElement("div");
    d.className = "sug" + (i === sugIdx ? " on" : ""); d.setAttribute("role", "option");
    const n = document.createElement("b"); n.textContent = e.name || e.addr;
    const a = document.createElement("span"); a.textContent = e.name ? e.addr : "";
    d.append(n, a);
    if (e.count) { const c = document.createElement("small"); c.textContent = e.count === 1 ? "1 Mail" : `${e.count} Mails`; c.title = "So oft hast du dieser Adresse geschrieben"; d.appendChild(c); }
    d.addEventListener("mousedown", (ev) => { ev.preventDefault(); pickSuggest(i); });
    sugBox.appendChild(d);
  });
  const r = input.parentElement.getBoundingClientRect();
  sugBox.style.left = r.left + "px";
  sugBox.style.top = r.bottom + 2 + "px";
  sugBox.style.minWidth = Math.min(r.width, 480) + "px";
  sugBox.hidden = false;
}
function moveSuggest(d) {
  if (!sugItems.length) return;
  sugIdx = (sugIdx + d + sugItems.length) % sugItems.length;
  [...sugBox.children].forEach((c, i) => c.classList.toggle("on", i === sugIdx));
}
function pickSuggest(i) {
  const input = sugFor, e = sugItems[i];
  if (!input || !e) return;
  input.value = "";
  addChips(input.parentElement, [{ name: e.name, addr: e.addr }]);
  markDirty();
  hideSuggest();
  input.focus();
}
// Hängt die Vorschläge an ein Adressfeld (wird von compose.js aufgerufen).
function wireSuggest(input) {
  input.removeAttribute("list");
  input.setAttribute("autocomplete", "off");
  input.addEventListener("input", () => showSuggest(input));
  input.addEventListener("keydown", (e) => {
    if (sugBox.hidden || sugFor !== input) return;
    if (e.key === "ArrowDown") { e.preventDefault(); e.stopImmediatePropagation(); moveSuggest(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); e.stopImmediatePropagation(); moveSuggest(-1); }
    else if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); e.stopImmediatePropagation(); pickSuggest(sugIdx); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopImmediatePropagation(); hideSuggest(); }
  }, true);
  input.addEventListener("blur", () => setTimeout(() => { if (sugFor === input) hideSuggest(); }, 100));
}
addEventListener("resize", hideSuggest);

/* ---------- Adressbuch-Fenster ---------- */
function openAbook() {
  $("settings").hidden = true;
  const back = document.createElement("div");
  back.className = "dlg-back";
  back.innerHTML = `<div class="dlg abook" role="dialog" aria-modal="true" aria-label="Adressbuch">
    <div class="ab-head"><h4>Adressbuch</h4><span class="set-small ab-n"></span><button type="button" class="ab-close" title="Schließen">✕</button></div>
    <input class="ab-q" type="search" placeholder="Name oder Adresse suchen">
    <div class="ab-list"></div>
    <div class="ab-add"><input class="ab-name" placeholder="Name"><input class="ab-addr" type="email" placeholder="adresse@beispiel.de"><button type="button" class="ab-plus">Hinzufügen</button></div>
    <div class="ab-foot"><button type="button" class="ab-sync">Adressen aus „Gesendet“ übernehmen</button>
      <span class="set-small">Jede Adresse, der du schreibst, kommt automatisch hinein. Die Liste gilt für dieses Gerät.</span></div>
  </div>`;
  const q = back.querySelector(".ab-q"), list = back.querySelector(".ab-list");
  const close = () => { back.remove(); document.removeEventListener("keydown", esc, true); };
  const esc = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); close(); } };
  document.addEventListener("keydown", esc, true);
  back.addEventListener("pointerdown", (e) => { if (e.target === back) close(); });
  back.querySelector(".ab-close").onclick = close;
  const draw = () => {
    const b = abook();
    let all = Object.values(b).filter((e) => !e.deleted);
    back.querySelector(".ab-n").textContent = all.length === 1 ? "1 Adresse" : `${all.length} Adressen`;
    const t = q.value.trim().toLowerCase();
    if (t) all = all.filter((e) => t.split(/\s+/).every((w) => matchRank(e, w)));
    all.sort((x, y) => useScore(y) - useScore(x));
    list.innerHTML = "";
    if (!all.length) { list.innerHTML = `<div class="empty">${t ? "Nichts gefunden." : "Noch keine Adressen."}</div>`; return; }
    for (const e of all.slice(0, 400)) {
      const row = document.createElement("div"); row.className = "ab-row";
      const nm = document.createElement("input"); nm.value = e.name || ""; nm.placeholder = "(ohne Name)"; nm.title = "Name ändern";
      nm.onchange = () => { const bb = abook(); if (bb[e.addr]) { bb[e.addr].name = nm.value.trim(); bb[e.addr].fixed = true; saveAbook(bb); } };
      const ad = document.createElement("span"); ad.className = "ab-addr-t"; ad.textContent = e.addr;
      const n = document.createElement("small"); n.textContent = e.count ? (e.count === 1 ? "1 Mail" : `${e.count} Mails`) : "";
      const w = document.createElement("button"); w.type = "button"; w.textContent = "Schreiben"; w.title = "Neue Mail an diese Adresse";
      w.onclick = () => { close(); openCompose("new"); addChips(document.querySelector('#compose .addrs[data-field="to"]'), [{ name: e.name, addr: e.addr }]); focusStart($("c-edit")); };
      const x = document.createElement("button"); x.type = "button"; x.className = "danger-t"; x.textContent = "Entfernen";
      x.onclick = () => { const bb = abook(); if (bb[e.addr]) { bb[e.addr].deleted = true; saveAbook(bb); } draw(); };
      row.append(nm, ad, n, w, x); list.appendChild(row);
    }
  };
  q.oninput = draw;
  back.querySelector(".ab-plus").onclick = () => {
    const a = back.querySelector(".ab-addr").value.trim().toLowerCase(), n = back.querySelector(".ab-name").value.trim();
    if (!validAddr(a)) { toast("Bitte eine vollständige E-Mail-Adresse eingeben.", true); return; }
    const bb = abook(); bb[a] = { addr: a, name: n, count: bb[a]?.count || 0, last: bb[a]?.last || Math.floor(Date.now() / 1000), fixed: !!n }; saveAbook(bb);
    back.querySelector(".ab-addr").value = ""; back.querySelector(".ab-name").value = "";
    draw();
  };
  back.querySelector(".ab-sync").onclick = async (ev) => {
    const btn = ev.target; btn.disabled = true; btn.textContent = "Lese „Gesendet“ …";
    const n = await syncAbookFromServer(true);
    btn.disabled = false; btn.textContent = "Adressen aus „Gesendet“ übernehmen";
    toast(n < 0 ? "„Gesendet“ konnte nicht gelesen werden." : n ? `${n} neue Adressen übernommen.` : "Alle Adressen waren schon da.");
    draw();
  };
  document.body.appendChild(back);
  draw(); q.focus();
}
$("btn-abook").onclick = openAbook;
