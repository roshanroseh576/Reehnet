// data-usage.js (CUSTOMER) - "Data using details" of ONE package, inside the app (header + back icon, no address bar).
// 1) it asks the Cloudflare Worker (the link saved by the admin) for the numbers and draws its own page
// 2) if that is not possible it shows the site itself inside the page
import { db, doc, getDoc, esc, getSession } from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const phone = getSession();
const orderId = new URLSearchParams(location.search).get("order");
if (!phone || !orderId) location.replace("index.html");

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "active-packages.html"));

const SVG = {
  cal: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  clock: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  ok: '<svg class="i" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  bad: '<svg class="i" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>'
};
const GB = 1024 ** 3;
const gb = (b) => (b / GB).toFixed(2) + " GB";

function fail(msg) {
  $("load").hidden = false;
  $("load").className = "du-load err";
  $("load").innerHTML = `<p>${esc(msg)}</p><a class="btn btn-ghost" href="active-packages.html">Back</a>`;
}

// ask the Worker for the numbers; null = not available
async function tryNumbers(u) {
  try {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
    const r = await fetch(u.origin + "/__usage?path=" + encodeURIComponent(u.pathname + u.search), { signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return j && j.ok ? j : null;
  } catch (e) { return null; }
}

function renderNumbers(d, name) {
  const used = (d.upload || 0) + (d.download || 0);
  const total = d.total || 0;                              // 0 = unlimited
  const left = Math.max(0, total - used);
  const pct = total ? Math.min(100, Math.round((used / total) * 100)) : 0;
  const exp = d.expire ? new Date(d.expire * 1000) : null;
  const days = exp ? Math.ceil((exp - Date.now()) / 86400000) : null;
  const expired = days !== null && days <= 0;
  const C = 2 * Math.PI * 42;
  $("native").innerHTML = `
    <div class="pkg">
      <div class="pkg-top"><div class="pkg-title"><b>${esc(name || "Data usage")}</b></div>
        <span class="du-status ${expired ? "bad" : ""}">${expired ? "Expired" : "Active"}</span></div>
      <div class="pkg-mid">
        <div class="donut">
          <svg viewBox="0 0 100 100">
            <defs><linearGradient id="dg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5C6FFF"/><stop offset="1" stop-color="#9B6BFF"/></linearGradient></defs>
            <circle class="bg" cx="50" cy="50" r="42"/>
            <circle class="fg" style="stroke:url(#dg)" cx="50" cy="50" r="42" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - pct / 100)}"/>
          </svg>
          <div class="donut-text"><b>${total ? pct + "%" : "∞"}</b><small>USAGE</small></div>
        </div>
        <div class="pkg-right">
          <div class="tiles">
            <div class="tile"><small>TOTAL</small><b>${total ? gb(total) : "Unlimited"}</b></div>
            <div class="tile used"><small>USED</small><b>${gb(used)}</b></div>
            <div class="tile left"><small>LEFT</small><b>${total ? gb(left) : "-"}</b></div>
          </div>
          <div class="bar"><i style="width:${pct}%"></i></div>
        </div>
      </div>
      <div class="du-pair">
        <div class="tile"><small>DOWNLOADED</small><b>${gb(d.download || 0)}</b></div>
        <div class="tile"><small>UPLOADED</small><b>${gb(d.upload || 0)}</b></div>
      </div>
      <div class="pkg-info" style="grid-template-columns:1fr 1fr">
        <div class="info"><span class="ico ${expired ? "bad" : "clock"}">${SVG.clock}</span><div><small>DAYS LEFT</small><b class="${expired ? "bad" : ""}">${days === null ? "-" : expired ? "Expired" : days + " Days"}</b></div></div>
        <div class="info"><span class="ico ${expired ? "bad" : "ok"}">${expired ? SVG.bad : SVG.ok}</span><div><small>EXPIRY</small><b>${exp ? exp.toLocaleDateString("en-CA") : "-"}</b></div></div>
      </div>
    </div>
    <p class="du-note">Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</p>`;
  $("load").hidden = true;
  $("native").hidden = false;
}

async function init() {
  let o;
  try {
    const s = await getDoc(doc(db, "orders", orderId));
    o = s.exists() ? s.data() : null;
  } catch (e) { console.error(e); return fail("Could not load (" + (e.code || e.message) + ")"); }
  if (!o || o.phone !== phone) return fail("This package was not found.");

  const cfg = o.configLink || "";
  const link = o.moreLink || (/^https?:\/\//i.test(cfg) ? cfg : "");
  if (!link) return fail("The data usage link is not added yet.");

  let u;
  try { u = new URL(link); } catch (e) { return fail("The data usage link is not valid."); }

  const numbers = await tryNumbers(u);
  if (numbers) return renderNumbers(numbers, o.packageName);

  // fallback: the site itself inside the page
  const frame = $("frame");
  frame.onload = () => { $("load").hidden = true; };
  frame.src = link;
  frame.hidden = false;
}

// start the page only after every function and constant above is defined
init();
