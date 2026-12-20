// info-page.js (CUSTOMER) - Policy and privacy / Terms and conditions / About us
// The text is written in the Admin app (Pages) and read from Firebase: pages/{policy | terms | about}.
// body[data-page] says which one this page is.
import { db, doc, getDoc, esc, toDate, loadBranding, logoHTML } from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const key = document.body.dataset.page;

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "index.html"));

const ICON = {
  phone: '<svg viewBox="0 0 24 24"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/></svg>',
  whatsapp: '<svg viewBox="0 0 24 24"><path d="M4 20l1.3-4.2A8 8 0 1 1 8.4 18.8z"/><path d="M9 9.5c.3 2 2.5 4.2 4.5 4.5l1.5-1.2-2-1-.8.7c-.8-.3-1.6-1.1-1.9-1.9l.7-.8-1-2z"/></svg>',
  email: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/></svg>',
  address: '<svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  website: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18a14 14 0 0 1 0-18"/></svg>'
};

// the admin's simple text -> safe HTML:   "# Heading"   "- bullet"   blank line = new paragraph   **bold**   links become clickable
function format(src) {
  const inline = (s) => s
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
  const out = [];
  let ul = [], p = [];
  const flushUl = () => { if (ul.length) { out.push("<ul>" + ul.map((i) => "<li>" + i + "</li>").join("") + "</ul>"); ul = []; } };
  const flushP = () => { if (p.length) { out.push("<p>" + p.join("<br>") + "</p>"); p = []; } };
  for (const raw of String(src || "").split("\n")) {
    const line = raw.trim();
    if (!line) { flushUl(); flushP(); continue; }
    if (line.startsWith("# ")) { flushUl(); flushP(); out.push("<h3>" + inline(esc(line.slice(2))) + "</h3>"); continue; }
    if (/^[-•] /.test(line)) { flushP(); ul.push(inline(esc(line.slice(2)))); continue; }
    flushUl(); p.push(inline(esc(line)));
  }
  flushUl(); flushP();
  return out.join("");
}

function contactRows(d) {
  const waNum = (v) => { const n = String(v).replace(/\D/g, ""); return n.startsWith("0") ? "94" + n.slice(1) : n; };
  const rows = [
    ["phone", "Phone", d.phone, d.phone && "tel:" + String(d.phone).replace(/\s/g, "")],
    ["whatsapp", "WhatsApp", d.whatsapp, d.whatsapp && "https://wa.me/" + waNum(d.whatsapp)],
    ["email", "Email", d.email, d.email && "mailto:" + d.email],
    ["website", "Website", d.website, d.website && (/^https?:/i.test(d.website) ? d.website : "https://" + d.website)],
    ["address", "Address", d.address, ""]
  ].filter((r) => r[2]);
  if (!rows.length) return "";
  return "<h3>Contact us</h3>" + rows.map(([k, label, value, href]) => {
    const inner = `<span class="ci">${ICON[k]}</span><div><small>${label}</small>${esc(value)}</div>`;
    return href ? `<a class="c-row" href="${esc(href)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="c-row">${inner}</div>`;
  }).join("");
}

async function init() {
  const brand = await loadBranding();
  let d = null;
  try {
    const s = await getDoc(doc(db, "pages", key));
    d = s.exists() ? s.data() : null;
  } catch (e) {
    console.error(e);
    $("content").innerHTML = `<div class="empty-doc">Could not load this page (${esc(e.code || e.message)}).</div>`;
    return;
  }
  if (!d || d.active === false || (!d.content && !d.intro)) {
    $("content").innerHTML = '<div class="empty-doc">This page has not been added yet.</div>';
    return;
  }
  if (d.title) { $("title").textContent = d.title; document.title = d.title; }
  $("hero").innerHTML = `<div class="hero">${logoHTML(brand)}<h2>${esc(d.title || "")}</h2>${d.intro ? `<p>${esc(d.intro)}</p>` : ""}</div>`;
  const when = toDate(d.updatedAt);
  if (when) { $("meta").hidden = false; $("meta").textContent = "Last updated: " + when.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }); }
  $("content").innerHTML = format(d.content) || "";
  $("contacts").innerHTML = contactRows(d);
}

// start the page only after every function and constant above is defined
init();
