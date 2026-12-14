// data-usage.js (CUSTOMER) - shows the "Data using details" page of ONE package inside the app:
// header "Data using details" + back icon, and no browser address bar (the link is read from Firebase, never shown).
import { db, doc, getDoc, esc, getSession } from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const phone = getSession();
const orderId = new URLSearchParams(location.search).get("order");
if (!phone || !orderId) location.replace("index.html");

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "active-packages.html"));

function fail(msg) {
  $("load").className = "du-load err";
  $("load").innerHTML = `<p>${esc(msg)}</p><a class="btn btn-ghost" href="active-packages.html">Back</a>`;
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

  const frame = $("frame");
  frame.onload = () => { $("load").hidden = true; frame.hidden = false; };
  frame.src = link;
  frame.hidden = false;                        // keep it in layout so it loads; the spinner sits on top until it is ready
  // optional: open the same page in the phone browser (only then the address bar appears)
  $("ext").hidden = false;
  $("ext").onclick = () => { if (!window.open(link, "_blank", "noopener")) location.href = link; };
}

// start the page only after every function and constant above is defined
init();
