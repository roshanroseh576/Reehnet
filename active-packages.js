// active-packages.js (CUSTOMER) - every active package of this customer:
// package name, valid days, days left, expiry date, "Data using details" (opens its link) and "Copy Config Code"
import { db, doc, getDoc, collection, query, where, limit, onSnapshot, esc, toDate, getSession, toast } from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const phone = getSession();
if (!phone) location.replace("index.html");

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "index.html"));

const SVG = {
  bolt: '<svg class="i" viewBox="0 0 24 24" style="stroke:#5C6FFF"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  server: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/></svg>',
  globe: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/></svg>',
  cal: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  clock: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  ok: '<svg class="i" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  bad: '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  out: '<svg class="i" viewBox="0 0 24 24"><path d="M7 17L17 7M8 7h9v9"/></svg>'
};
let packageLink = "package.html", orders = [];

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the old way */ }
  try {
    const t = document.createElement("textarea");
    t.value = text; t.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(t);
    t.select(); const ok = document.execCommand("copy"); t.remove(); return ok;
  } catch { return false; }
}

function cardHTML(o) {
  const exp = toDate(o.expiryDate);
  const days = exp ? Math.ceil((exp - Date.now()) / 86400000) : null;
  const expired = days !== null && days <= 0;
  return `
    <div class="pkg">
      <div class="pkg-top">
        <div class="pkg-title"><b>${esc(o.packageName)}</b><span class="pkg-badge">${esc(o.packageType || "GB PACKAGE")}</span></div>
        <span class="pkg-bolt">${SVG.bolt}</span>
      </div>
      <div class="pkg-meta">
        ${o.serverName ? `<span>${SVG.server}${esc(o.serverName)}</span>` : ""}
        <span>${SVG.globe}${esc(o.protocol || "V2RAY")}</span>
      </div>
      <div class="pkg-info">
        <div class="info"><span class="ico cal">${SVG.cal}</span><div><small>VALID</small><b>${esc(o.validityDays || "-")} Days</b></div></div>
        <div class="info"><span class="ico ${expired ? "bad" : "clock"}">${SVG.clock}</span><div><small>DAYS LEFT</small><b class="${expired ? "bad" : ""}">${days === null ? "-" : expired ? "Expired" : days + " Days"}</b></div></div>
        <div class="info"><span class="ico ${expired ? "bad" : "ok"}">${expired ? SVG.bad : SVG.ok}</span><div><small>EXPIRY</small><b>${exp ? exp.toLocaleDateString("en-CA") : "-"}</b></div></div>
      </div>
      <div class="ap-btns">
        <button class="btn btn-dark" data-usage="${esc(o.id)}">Data using details ${SVG.out}</button>
        <button class="btn btn-light" data-copy="${esc(o.id)}">Copy Config Code</button>
        <a class="btn btn-ghost" href="${esc(packageLink)}">Renew</a>
      </div>
    </div>`;
}

function render() {
  const box = $("list");
  if (!orders.length) {
    box.innerHTML = `<div class="aps-empty"><b>No active package</b><span class="muted">Choose a V2RAY package to get connected.</span>
      <a class="btn btn-primary" href="${esc(packageLink)}">View packages</a></div>`;
    return;
  }
  box.innerHTML = orders.map(cardHTML).join("");
  box.querySelectorAll(".pkg").forEach((el, i) => { el.classList.add("reveal"); el.style.animationDelay = i * 110 + "ms"; });
  const find = (id) => orders.find((x) => x.id === id);
  // "Data using details": the link the admin saved for this customer's package
  box.querySelectorAll("[data-usage]").forEach((b) => (b.onclick = () => {
    const o = find(b.dataset.usage), cfg = o.configLink || "";
    const link = o.moreLink || (/^https?:\/\//i.test(cfg) ? cfg : "");
    if (!link) return toast("The data usage link is not added yet");
    location.href = "data-usage.html?order=" + encodeURIComponent(o.id);   // opens inside the app (no browser address bar)
  }));
  // "Copy Config Code": vless:// vmess:// trojan:// code (or link)
  box.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = async () => {
    const o = find(b.dataset.copy);
    if (!o.configLink) return toast("The config code is not added yet");
    toast((await copyText(o.configLink)) ? "Config code copied" : "Could not copy the config code");
  }));
}

async function init() {
  try {
    const n = await getDoc(doc(db, "settings", "nav"));
    if (n.exists() && n.data().package) packageLink = n.data().package;
  } catch (e) { console.error(e); }
  onSnapshot(query(collection(db, "orders"), where("phone", "==", phone), where("status", "==", "active"), limit(50)), (snap) => {
    orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (toDate(b.createdAt)?.getTime() || 0) - (toDate(a.createdAt)?.getTime() || 0));
    render();
  }, (e) => { console.error(e); $("list").innerHTML = `<div class="empty">Could not load (${esc(e.code || e.message)}).</div>`; });
}

// start the page only after every function and constant above is defined
init();
