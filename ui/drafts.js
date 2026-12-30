// Nemeton Mail – mehrere Mails gleichzeitig schreiben.
// Wechselst du beim Schreiben zu einer anderen Mail oder zum Posteingang,
// wird die angefangene Mail beiseitegelegt. Sie steht dann links unter
// „In Arbeit“ und lässt sich mit einem Klick weiterschreiben. Der Text wird
// auch auf diesem Gerät gesichert, damit er einen Neustart übersteht.
"use strict";

let draftSeq = 0;
function newDraftId() { return "d" + Date.now().toString(36) + (++draftSeq); }

// Liest den aktuellen Stand aus dem (gerade sichtbaren) Schreibbereich.
function snapshotLive(c) {
  if (!c || c !== S.compose || !$("compose")) return c?.data || null;
  const chips = (f) => chipsOf(f).map(addrString);
  c.data = {
    id: c.id, kind: c.kind, msg: c.msg, quote: c.quote, fwdAtts: c.fwdAtts, started: c.started,
    to: chips("to"), cc: chips("cc"), bcc: chips("bcc"),
    subject: $("c-subj").value, html: $("c-edit").innerHTML, from: $("c-from").value,
    nfiles: c.files.length,
    serverDraft: c.serverDraft || null, draftAtts: c.draftAtts || null, inReplyTo: c.inReplyTo || "", refs: c.refs || "",
  };
  return c.data;
}

function parkCompose() {
  const c = S.compose;
  if (!c) return;
  const el = $("compose");
  if (el) document.querySelectorAll("#compose .addrs input").forEach((i) => { if (i.value.trim()) commitInput(i); });
  if (typeof hideSuggest === "function") hideSuggest();
  if (!c.dirty || c.sending) {
    if (!c.sending) dropDraft(c);
  } else {
    snapshotLive(c);
    c.el = el || null;
  }
  el?.remove();
  S.compose = null;
  if (S.opened === "compose") S.opened = null;
  saveDrafts();
  renderDrafts();
}

function dropDraft(c) {
  S.drafts = S.drafts.filter((d) => d !== c && d.id !== c.id);
  if (S.compose === c) S.compose = null;
  saveDrafts();
  renderDrafts();
}

function resumeDraft(id) {
  const d = S.drafts.find((x) => x.id === id);
  if (!d || d === S.compose) return;
  parkCompose();
  ++openToken;
  if (!d.el) return restoreSaved(d);
  S.compose = d;
  S.opened = "compose";
  render();
  const r = $("read");
  r.innerHTML = "";
  r.appendChild(d.el);
  d.el = null;
  renderDrafts();
  const ed = $("c-edit");
  if (ed) ed.focus();
}

// Eine nach einem Neustart gespeicherte Mail wieder aufbauen.
function restoreSaved(d) {
  const data = d.data || {};
  S.drafts = S.drafts.filter((x) => x !== d);
  openCompose(data.kind || "new", data.msg || null);
  const c = S.compose;
  c.id = d.id; c.started = data.started || c.started; c.dirty = true;
  c.fwdAtts = data.fwdAtts || c.fwdAtts;
  if (data.serverDraft) { c.serverDraft = data.serverDraft; c.draftAtts = data.draftAtts || []; }
  if (data.inReplyTo) c.inReplyTo = data.inReplyTo;
  if (data.refs) c.refs = data.refs;
  const field = (f) => document.querySelector(`#compose .addrs[data-field="${f}"]`);
  field("to").querySelectorAll(".chip").forEach((x) => x.remove());
  field("cc").querySelectorAll(".chip").forEach((x) => x.remove());
  field("bcc").querySelectorAll(".chip").forEach((x) => x.remove());
  addChips(field("to"), data.to || []);
  addChips(field("cc"), data.cc || []);
  addChips(field("bcc"), data.bcc || []);
  $("c-subj").value = data.subject || "";
  if (data.html != null) $("c-edit").innerHTML = data.html;
  if (data.from && [...$("c-from").options].some((o) => o.value === data.from)) $("c-from").value = data.from;
  if (data.quote === false && c.msg) { c.quote = false; $("c-quote").hidden = true; }
  renderAtts();
  if (data.nfiles) toast("Selbst hinzugefügte Anhänge werden nicht mitgesichert. Bitte füge sie noch einmal hinzu.", true);
  saveDrafts();
  renderDrafts();
  focusStart($("c-edit"));
}

// Eine Mail aus „Entwürfe“ zum Weiterschreiben öffnen. Ist sie schon
// in Arbeit, geht es dort weiter.
async function openServerDraft(m) {
  const same = (r) => r && r.folder === m.folder && r.uid === m.uid;
  const have = S.drafts.find((d) => same(d.serverDraft) || same(d.data?.serverDraft));
  if (have) return resumeDraft(have.id);
  const token = ++openToken;
  try {
    const msg = await invoke("get_message", { folder: m.folder, uid: m.uid });
    if (token !== openToken) return;
    openCompose("draft", msg);
  } catch (err) { toast("Der Entwurf konnte nicht geladen werden: " + err, true); }
}

/* ---------- Liste „In Arbeit“ links ---------- */
function draftLabel(d) {
  const data = d === S.compose ? snapshotLive(d) : d.data || {};
  const subj = (data.subject || "").trim();
  const to = (data.to || [])[0];
  const who = to ? splitAddr(to).name || splitAddr(to).addr : "";
  const kind = { reply: "Antwort", all: "Antwort", forward: "Weiterleitung", draft: "Entwurf" }[d.kind || data.kind] || "Neue Nachricht";
  return { title: subj || kind, sub: who ? "An " + who : "noch ohne Empfänger" };
}
function renderDrafts() {
  const box = $("drafts");
  if (!box) return;
  const list = S.drafts.filter((d) => d === S.compose ? d.dirty : true);
  box.hidden = !list.length;
  box.innerHTML = "";
  if (!list.length) return;
  const h = document.createElement("h2"); h.textContent = `In Arbeit (${list.length})`;
  h.title = "Angefangene Mails. Klick zum Weiterschreiben.";
  box.appendChild(h);
  for (const d of list) {
    const { title, sub } = draftLabel(d);
    const b = document.createElement("button");
    b.type = "button"; b.className = "draft" + (d === S.compose ? " on" : "");
    b.title = `${title}\n${sub}\nKlick zum Weiterschreiben`;
    b.innerHTML = `<span class="ini">✎</span><span class="dl"><b></b><small></small></span>`;
    b.querySelector("b").textContent = title;
    b.querySelector("small").textContent = sub;
    b.onclick = () => resumeDraft(d.id);
    box.appendChild(b);
  }
}

/* ---------- Sichern auf diesem Gerät ---------- */
let draftsT;
function saveDraftsSoon() { clearTimeout(draftsT); draftsT = setTimeout(() => { saveDrafts(); renderDrafts(); }, 800); }
function saveDrafts() {
  const list = S.drafts.map((d) => (d === S.compose ? (d.dirty ? snapshotLive(d) : null) : d.data)).filter(Boolean);
  try { localStorage.setItem("drafts", JSON.stringify(list)); }
  catch {
    // Zu groß (z.B. lange zitierte Mails): ohne Zitat sichern
    try { localStorage.setItem("drafts", JSON.stringify(list.map((x) => ({ ...x, msg: null, quote: false })))); } catch {}
  }
}
function loadDrafts() {
  let list = [];
  try { list = JSON.parse(localStorage.getItem("drafts") || "[]"); } catch {}
  S.drafts = list.filter((x) => x && x.id).map((data) => ({ id: data.id, kind: data.kind, data, dirty: true, el: null }));
  renderDrafts();
}
addEventListener("beforeunload", saveDrafts);
loadDrafts();
