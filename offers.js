// offers.js (CUSTOMER) - offers shown like Packages: picture tile -> details sheet (Cancel / Get offer) -> payment
// An offer disappears by itself when its end date passes (admin sets "Offer runs for N days").
import {
  db, doc, getDoc, addDoc, collection, query, where, getDocs, orderBy, getCountFromServer, serverTimestamp,
  streamPages, thumb, esc, money, toDate, sleep, getSession, providerOf, toast, confirmBox
} from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const phone = getSession();
if (!phone) location.replace("index.html");

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "index.html"));

const GRADS = [["#FF8A3D", "#FF5A5F"], ["#22B8CF", "#5C6FFF"], ["#8B5CF6", "#5C6FFF"], ["#0FC16E", "#22B8CF"]];

/* ---------------- who may see an offer ---------------- */
let doneOrders = null;
// number of completed (active) orders: counted on the server, only when an offer needs it
async function completed() {
  if (doneOrders === null) {
    try {
      const c = await getCountFromServer(query(collection(db, "orders"), where("phone", "==", phone), where("status", "==", "active")));
      doneOrders = c.data().count;
    } catch (e) { console.error(e); doneOrders = 0; }
  }
  return doneOrders;
}
async function allowed(o, provider) {
  const p = Array.isArray(o.providers) ? o.providers : [];
  if (p.length && !p.includes("all") && !(provider && p.includes(provider))) return false;
  const t = o.audienceType || (Number(o.minOrders || 0) > 0 ? "orders" : "all");   // old offers only had "minimum orders"
  if (t === "phones") return Array.isArray(o.phones) && o.phones.includes(phone);
  if (t === "orders") return (await completed()) >= Number(o.minOrders || 0);
  return true;
}
// started and not yet ended -> still shown (this is what removes an offer automatically)
function inTime(o) {
  const now = Date.now(), st = toDate(o.startDate), en = toDate(o.endDate);
  return !((st && st.getTime() > now) || (en && en.getTime() < now));
}

const tileHTML = (o, i) => {
  const [a, b] = GRADS[i % GRADS.length];
  return `<button class="otile" data-id="${esc(o.id)}" style="background:linear-gradient(135deg,${a},${b})" aria-label="${esc(o.title)}">
    ${o.imageUrl ? `<img src="${esc(thumb(o.imageUrl, 500))}" alt="${esc(o.title)}" loading="lazy">` : ""}<span class="o-name">${esc(o.title)}</span></button>`;
};

async function init() {
  loadNav();
  const box = $("list");
  const provider = providerOf(phone);
  const byId = {};
  let shown = 0;
  box.onclick = (e) => { const t = e.target.closest(".otile[data-id]"); if (t && byId[t.dataset.id]) openSheet(byId[t.dataset.id], provider); };
  try {
    // offers arrive 3 at a time; each offer that fits this customer appears one by one
    await streamPages(query(collection(db, "offers"), orderBy("sortOrder")), 3, async (page) => {
      for (const o of page) {
        if (o.active === false || !inTime(o)) continue;
        if (!(await allowed(o, provider))) continue;
        if (!shown) box.innerHTML = "";
        byId[o.id] = o;
        box.insertAdjacentHTML("beforeend", tileHTML(o, shown));
        box.lastElementChild.classList.add("reveal");
        shown++;
        await sleep(120);
      }
    });
    if (!shown) box.innerHTML = `<div class="empty">No offers for you right now.</div>`;
  } catch (e) {
    console.error(e);
    box.innerHTML = `<div class="empty">Could not load offers. Check your connection and try again.</div>`;
  }
}

/* ---------------- details sheet: Cancel / Get offer ---------------- */
function detailRows(o) {
  const rows = [];
  if (Number(o.price)) rows.push(["Price", money(o.price)]);
  const data = o.dataLabel || (Number(o.dataGB) ? o.dataGB + " GB" : "");
  if (data) rows.push(["Data", data]);
  if (o.validityDays) rows.push(["Validity", o.validityDays + " days"]);
  const en = toDate(o.endDate);
  if (en) {
    const left = Math.max(1, Math.ceil((en.getTime() - Date.now()) / 86400000));
    rows.push(["Offer ends", `${en.toLocaleDateString("en-CA")} (${left} day${left > 1 ? "s" : ""} left)`]);
  }
  String(o.extraDetails || "").split("\n").map((l) => l.trim()).filter(Boolean).forEach((line) => {
    const i = line.indexOf(":");
    rows.push(i > 0 && i < 40 ? [line.slice(0, i).trim(), line.slice(i + 1).trim()] : [null, line]);
  });
  return rows;
}

function openSheet(o, provider) {
  const wrap = document.createElement("div");
  wrap.className = "sheet-bg";
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">
    <div class="sheet-head">${o.imageUrl ? `<img src="${esc(thumb(o.imageUrl, 160))}" alt="">` : ""}<h3>${esc(o.title)}</h3></div>
    <div class="sheet-rows">${detailRows(o).map(([k, v]) => k === null ? `<div class="drow note">${esc(v)}</div>` : `<div class="drow"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("") || '<div class="drow note">Tap Get offer to continue.</div>'}</div>
    <div class="sheet-foot"><button class="btn btn-cancel" data-c>Cancel</button><button class="btn btn-activate" data-a>${esc(o.buttonText || "Get offer")}</button></div></div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener("click", (e) => { if (e.target === wrap || e.target.closest("[data-c]")) close(); });
  wrap.querySelector("[data-a]").onclick = (e) => getOffer(o, provider, e.currentTarget);
}

async function getOffer(o, provider, btn) {
  // old-style offer without a price: just open its link
  if (!Number(o.price)) { if (o.link) location.href = o.link; return; }
  btn.disabled = true;
  try {
    // One open order at a time: reuse it instead of creating duplicates.
    const open = await getDocs(query(collection(db, "orders"), where("phone", "==", phone)));
    const pending = open.docs.find((d) => ["unpaid", "payment_pending"].includes(d.data().status));
    if (pending) {
      const p = pending.data();
      if (p.status === "payment_pending") {
        await confirmBox({ title: "Order in progress", message: "Your payment is being verified. You can order again once it is confirmed.", okText: "OK" });
      } else {
        const go = await confirmBox({ title: "You have an unpaid order", message: `${p.packageName} is waiting for payment. Continue to payment?`, okText: "Payment now", cancelText: "Cancel" });
        if (go) location.href = "payment-process.html?order=" + encodeURIComponent(pending.id);
      }
      return;
    }
    const user = (await getDoc(doc(db, "users", phone))).data() || {};
    const ref = await addDoc(collection(db, "orders"), {
      phone,
      userName: user.name || "",
      provider,
      source: "offer",
      offerId: o.id,
      packageId: o.id,
      packageName: o.title,
      dataLabel: o.dataLabel || (Number(o.dataGB) ? o.dataGB + " GB" : "Unlimited"),
      dataTotalGB: Number(o.dataGB || 0),
      dataUsedGB: 0,
      validityDays: Number(o.validityDays || 0),
      price: Number(o.price || 0),
      reference: phone,          // bank transfer reference = login phone number
      status: "unpaid",          // unpaid -> payment_pending -> active  (or cancelled)
      createdAt: serverTimestamp()
    });
    location.href = "payment-process.html?order=" + encodeURIComponent(ref.id);
  } catch (e) {
    console.error(e);
    toast("Could not start the order. Try again.");
  } finally { btn.disabled = false; }
}

/* bottom nav (links from Firebase: settings/nav) */
const ICONS = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
  package: '<svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
  offers: '<svg viewBox="0 0 24 24"><path d="M20 12l-8 8-9-9V3h8l9 9z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg>',
  profile: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>'
};
async function loadNav() {
  let nav = { home: "index.html", package: "package.html", offers: "offers.html", profile: "profile.html" };
  try {
    const n = await getDoc(doc(db, "settings", "nav"));
    if (n.exists()) nav = { ...nav, ...n.data() };
  } catch (e) { console.error(e); }
  $("bottom-nav").innerHTML = Object.keys(ICONS).map((k) =>
    `<a href="${esc(nav[k])}" class="${k === "offers" ? "on" : ""}">${ICONS[k]}<span>${k[0].toUpperCase() + k.slice(1)}</span></a>`).join("");
}

// start the page only after every function and constant above is defined
init();
