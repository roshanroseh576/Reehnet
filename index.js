// index.js (CUSTOMER) - Home page: splash -> permissions -> login/sign up/PIN -> home
// NEW: a customer can have several active packages. Home lists them compactly (name, price, status, server, More button)
//      and "All active packages" opens active-packages.html with the details of each package.
//      Every package has two buttons: "Data using details" (opens its link) and "Copy Config Code".
import {
  db, doc, getDoc, setDoc, updateDoc, collection, query, where, getDocs, onSnapshot, serverTimestamp, orderBy, limit,
  streamPages, appendOneByOne, thumb, esc, toDate, money, sleep, normPhone, isValidPhone, providerOf,
  getSession, setSession, clearSession, loadBranding, logoHTML,
  toast, confirmBox, hashPass
} from "./firebase-init.js";
// push.js is optional: if it is missing or blocked, the app still starts (only background notifications / sound are skipped)
const push = import("./push.js").catch((e) => { console.warn("push.js not loaded:", e.message); return null; });

// styles of the active package list (separate file, so index.css stays as it is)
{ const l = document.createElement("link"); l.rel = "stylesheet"; l.href = "active-packages.css"; document.head.appendChild(l); }

const $ = (id) => document.getElementById(id);
const SCREENS = ["splash", "perms", "auth", "home"];
const show = (name) => SCREENS.forEach((s) => ($("screen-" + s).hidden = s !== name));

let brand = {};
let pendingPhone = null; // phone waiting for its PIN
let unsubs = [];
let activityShown = false;
let fyTimer = null;

/* ============ BOOT ============ */

async function boot() {
  const started = Date.now();
  brand = await loadBranding();
  document.title = brand.appName;
  $("splash-logo").innerHTML = logoHTML(brand);
  $("splash-name").textContent = brand.appName;
  await sleep(Math.max(0, 1200 - (Date.now() - started)));

  // First open: ask permissions once (notification, camera). All are optional and can be given later.
  if (!localStorage.getItem("reeh_perms_done")) {
    show("perms");
    await new Promise((resolve) => {
      $("perm-continue").onclick = async () => {
        $("perm-continue").disabled = true;
        await askOptionalPermissions();
        localStorage.setItem("reeh_perms_done", "1");
        resolve();
      };
    });
  }

  const phone = getSession();

  if (phone) {
    const snap = await getDoc(doc(db, "users", phone));
    if (snap.exists() && snap.data().status === "active") return startHome(phone);
    clearSession();
  }
  startAuth();
}

async function askOptionalPermissions() {
  try { if ("Notification" in window) await Notification.requestPermission(); } catch (e) { /* user can allow later */ }
  try {
    if (navigator.mediaDevices?.getUserMedia) {
      const s = await navigator.mediaDevices.getUserMedia({ video: true });
      s.getTracks().forEach((t) => t.stop());
    }
  } catch (e) { /* user can allow later */ }
}

/* ============ AUTH ============ */
// Login = phone number -> passcode.  Sign up = name + phone + own 4-digit passcode -> admin PIN verification.
const MAX_TRIES = 5, LOCK_MS = 5 * 60 * 1000;
const lockKey = (p) => "reeh_fail_" + p;
function lockLeft(phone) {
  try { const s = JSON.parse(localStorage.getItem(lockKey(phone)) || "{}"); return Math.max(0, (s.until || 0) - Date.now()); }
  catch { return 0; }
}
function registerFail(phone) {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(lockKey(phone)) || "{}"); } catch { /* ignore */ }
  s.n = (s.n || 0) + 1;
  if (s.n >= MAX_TRIES) { s.until = Date.now() + LOCK_MS; s.n = 0; }
  localStorage.setItem(lockKey(phone), JSON.stringify(s));
}
const clearFails = (phone) => localStorage.removeItem(lockKey(phone));

function setBusy(btn, on) {
  if (on) { btn.dataset.label = btn.innerHTML; btn.innerHTML = '<span class="spinner"></span>'; btn.disabled = true; }
  else { btn.innerHTML = btn.dataset.label || btn.innerHTML; btn.disabled = false; }
}
const isCode = (v) => /^\d{4}$/.test(v);

function startAuth() {
  show("auth");
  $("auth-brand").innerHTML = `${logoHTML(brand)}<b>${esc(brand.appName)}</b>`;
  // links come from Firebase (settings/app): forgotPinLink, privacyLink, termsLink
  const forgot = brand.forgotPinLink || brand.forgotPasscodeLink;
  ["forgot", "forgot-login"].forEach((id) => { if (forgot) { $(id).href = forgot; $(id).hidden = false; } });
  [["link-privacy", brand.privacyLink], ["link-terms", brand.termsLink]].forEach(([id, url]) => { if (url) $(id).href = url; else $(id).removeAttribute("href"); });
  const updateAgree = () => { $("signup-btn").disabled = !($("agree-privacy").checked && $("agree-terms").checked); };
  $("agree-privacy").onchange = updateAgree;
  $("agree-terms").onchange = updateAgree;

  const FORMS = ["login", "signup", "pass", "newpass", "pin"];
  let pendingPhone = null;
  const showForm = (name) => {
    FORMS.forEach((f) => ($("form-" + f).hidden = f !== name));
    $("auth-tabs").hidden = !(name === "login" || name === "signup");
    document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === name));
    const first = $("form-" + name).querySelector("input");
    if (first) first.focus();
  };
  document.querySelectorAll(".tab").forEach((b) => (b.onclick = () => showForm(b.dataset.tab)));
  document.querySelectorAll("[data-back]").forEach((b) => (b.onclick = () => showForm("login")));

  const loginSuccess = (phone) => { setSession(phone); clearFails(phone); startHome(phone); };

  // ---- Login step 1: phone number ----
  $("form-login").onsubmit = async (e) => {
    e.preventDefault();
    const phone = normPhone($("login-phone").value);
    if (!isValidPhone(phone)) return toast("Enter a valid mobile number");
    const btn = e.submitter; setBusy(btn, true);
    try {
      const snap = await getDoc(doc(db, "users", phone));
      if (!snap.exists()) {
        await confirmBox({ title: "No account found", message: "This number is not registered. Check the number or sign up.", okText: "OK" });
        return;
      }
      const u = snap.data();
      pendingPhone = phone;
      if (u.status === "blocked") return confirmBox({ title: "Account blocked", message: "Please contact support.", okText: "OK" });
      if (u.status !== "active") {
        $("pin-note").textContent = "Your account is waiting for its PIN. Enter the PIN you received.";
        $("pin-code").value = "";
        return showForm("pin");
      }
      if (!u.passcodeHash) {          // older account, or admin reset the passcode
        ["newpass-1", "newpass-2"].forEach((i) => ($(i).value = ""));
        return showForm("newpass");
      }
      $("pass-phone").textContent = phone;
      $("pass-code").value = "";
      showForm("pass");
    } catch (err) {
      console.error(err);
      toast("Could not connect. Try again.");
    } finally { setBusy(btn, false); }
  };

  // ---- Login step 2: passcode ----
  $("form-pass").onsubmit = async (e) => {
    e.preventDefault();
    const code = $("pass-code").value.trim();
    if (!isCode(code)) return toast("Enter your 4-digit passcode");
    const left = lockLeft(pendingPhone);
    if (left > 0) {
      return confirmBox({ title: "Too many attempts", message: `Please try again in ${Math.ceil(left / 60000)} minute(s), or use Forgot passcode.`, okText: "OK" });
    }
    const btn = e.submitter; setBusy(btn, true);
    try {
      const u = (await getDoc(doc(db, "users", pendingPhone))).data() || {};
      if (u.status !== "active") return showForm("login");
      if ((await hashPass(pendingPhone, code)) === u.passcodeHash) return loginSuccess(pendingPhone);
      registerFail(pendingPhone);
      $("pass-code").value = "";
      await confirmBox({ title: "Wrong passcode", message: "The passcode is not correct. Try again.", okText: "OK" });
    } catch (err) {
      console.error(err);
      toast("Could not login. Try again.");
    } finally { setBusy(btn, false); }
  };

  // ---- Create passcode for an existing account (no passcode saved yet) ----
  $("form-newpass").onsubmit = async (e) => {
    e.preventDefault();
    const p1 = $("newpass-1").value.trim(), p2 = $("newpass-2").value.trim();
    if (!isCode(p1)) return toast("Passcode must be 4 digits");
    if (p1 !== p2) return toast("Passcodes do not match");
    const btn = e.submitter; setBusy(btn, true);
    try {
      await updateDoc(doc(db, "users", pendingPhone), { passcodeHash: await hashPass(pendingPhone, p1), passcodeSetAt: serverTimestamp() });
      loginSuccess(pendingPhone);
    } catch (err) {
      console.error(err);
      toast("Could not save. Try again.");
    } finally { setBusy(btn, false); }
  };

  // ---- Sign up ----
  $("form-signup").onsubmit = async (e) => {
    e.preventDefault();
    const name = $("signup-name").value.trim();
    const phone = normPhone($("signup-phone").value);
    const p1 = $("signup-pass").value.trim(), p2 = $("signup-pass2").value.trim();
    if (name.length < 2) return toast("Enter your name");
    if (!isValidPhone(phone)) return toast("Enter a valid mobile number");
    if (!isCode(p1)) return toast("Passcode must be 4 digits");
    if (p1 !== p2) return toast("Passcodes do not match");
    if (!($("agree-privacy").checked && $("agree-terms").checked)) return toast("Please tick Policy and privacy and Terms and conditions");
    const btn = e.submitter; setBusy(btn, true);
    try {
      const ref = doc(db, "users", phone);
      if ((await getDoc(ref)).exists()) {
        const goLogin = await confirmBox({
          title: "Already registered", message: "This number is already registered.",
          okText: "Login now", cancelText: "Cancel"
        });
        if (goLogin) { showForm("login"); $("login-phone").value = phone; }
        return;
      }
      await setDoc(ref, {
        name, phone, provider: providerOf(phone) || "unknown",
        status: "pending", pin: "", passcodeHash: await hashPass(phone, p1),
        createdAt: serverTimestamp(), termsAcceptedAt: serverTimestamp()
      });
      // alert to the admin (optional module; never blocks the sign up)
      import("./alerts.js").then((m) => m.sendAlert("signup", "New sign up",
        `${name} (${phone}) registered. Give them their PIN in the admin app > Users. Chat: ${m.waLink(phone)}`)).catch(() => {});
      const ok = await confirmBox({
        title: "Verify your number",
        message: "A PIN will be sent to the number you registered. Enter it to continue.",
        okText: "OK", cancelText: "Cancel"
      });
      if (ok) { pendingPhone = phone; $("pin-note").textContent = "Enter the 4-digit PIN you received."; $("pin-code").value = ""; showForm("pin"); }
      else showForm("login");
    } catch (err) {
      console.error(err);
      toast("Could not sign up. Try again.");
    } finally { setBusy(btn, false); updateAgree(); }
  };

  // ---- PIN verify (PIN is set by admin in Firebase: users/{phone}.pin) ----
  $("form-pin").onsubmit = async (e) => {
    e.preventDefault();
    const code = $("pin-code").value.trim();
    if (!isCode(code)) return toast("Enter the 4-digit PIN");
    const btn = e.submitter; setBusy(btn, true);
    try {
      const ref = doc(db, "users", pendingPhone);
      const u = (await getDoc(ref)).data() || {};
      if (!u.pin) return confirmBox({ title: "PIN not issued yet", message: "Your PIN has not been issued yet. Please wait or contact support.", okText: "OK" });
      if (String(u.pin) !== code) return confirmBox({ title: "Wrong PIN", message: "The PIN does not match. Check it and try again.", okText: "OK" });
      await updateDoc(ref, { status: "active", activatedAt: serverTimestamp() });
      if (!u.passcodeHash) { ["newpass-1", "newpass-2"].forEach((i) => ($(i).value = "")); return showForm("newpass"); }
      loginSuccess(pendingPhone);
    } catch (err) {
      console.error(err);
      toast("Could not verify. Try again.");
    } finally { setBusy(btn, false); }
  };

  showForm("login");
}

/* ============ HOME ============ */
const ICONS = {
  home: '<svg viewBox="0 0 24 24"><path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/></svg>',
  package: '<svg viewBox="0 0 24 24"><path d="M21 8l-9-5-9 5 9 5 9-5z"/><path d="M3 8v8l9 5 9-5V8"/><path d="M12 13v8"/></svg>',
  offers: '<svg viewBox="0 0 24 24"><path d="M20 12l-8 8-9-9V3h8l9 9z"/><circle cx="7.5" cy="7.5" r="1.2"/></svg>',
  profile: '<svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/></svg>'
};
const DEFAULT_NAV = { home: "index.html", package: "package.html", offers: "offers.html", profile: "profile.html" };

async function startHome(phone) {
  show("home");
  unsubs.forEach((u) => u());
  unsubs = [];

  // header (logo, app name, notification link)
  $("home-logo").innerHTML = logoHTML(brand);
  $("home-name").textContent = brand.appName;
  $("bell").href = brand.notificationLink || "notifications.html";

  // unread count on the bell; a sound + message when a new notification arrives while the app is open
  let firstN = true;
  unsubs.push(onSnapshot(query(collection(db, "users", phone, "notifications"), where("read", "==", false), limit(100)), (s) => {
    const b = $("bell-badge");
    b.hidden = !s.size; b.textContent = s.size > 99 ? "99+" : s.size;
    if (!firstN) s.docChanges().forEach((c) => {
      if (c.type !== "added") return;
      toast(c.doc.data().title || "New notification");
      push.then((m) => m && m.playNotifySound(c.doc.data().soundUrl || brand.notificationSoundUrl));
    });
    firstN = false;
  }, (e) => console.error("notifications", e)));
  push.then((m) => m && m.registerPush(phone, brand));   // background (notification bar) notifications
  $("p-phone").textContent = phone;

  // links for the bottom nav come from Firebase: settings/nav
  let nav = DEFAULT_NAV;
  try {
    const n = await getDoc(doc(db, "settings", "nav"));
    if (n.exists()) nav = { ...DEFAULT_NAV, ...n.data() };
  } catch (e) { console.error(e); }
  $("bottom-nav").innerHTML = ["home", "package", "offers", "profile"].map((k) =>
    `<a href="${esc(nav[k])}" class="${k === "home" ? "on" : ""}">${ICONS[k]}<span>${k[0].toUpperCase() + k.slice(1)}</span></a>`
  ).join("");
  const packageLink = nav.package;

  // profile (live)
  unsubs.push(onSnapshot(doc(db, "users", phone), (s) => {
    const u = s.data();
    if (!u || u.status === "blocked") { clearSession(); location.reload(); return; }
    $("p-name").textContent = u.name || "-";
    $("avatar").innerHTML = (u.photoUrl || u.photoBase64)
      ? `<img src="${esc((u.photoUrl || u.photoBase64))}" alt="">`
      : esc((u.name || "R").charAt(0).toUpperCase());
  }));

  // orders (live) - only what Home needs: all active packages + the unpaid / payment pending ones
  $("pkg-card").innerHTML = '<div class="skel" style="height:230px;border-radius:26px"></div>';
  $("activity").innerHTML = '<div class="skel"></div>';
  activityShown = false;
  const live = { active: [], unpaid: [], payment_pending: [] }, got = {};
  const byNew = (x, y) => (toDate(y.createdAt)?.getTime() || 0) - (toDate(x.createdAt)?.getTime() || 0);
  const refresh = () => {
    if (got.active) renderActivePackages([...live.active].sort(byNew), packageLink);
    if (got.unpaid && got.payment_pending) renderActivity([...live.unpaid, ...live.payment_pending].sort(byNew));
  };
  for (const st of ["active", "unpaid", "payment_pending"]) {
    unsubs.push(onSnapshot(query(collection(db, "orders"), where("phone", "==", phone), where("status", "==", st), limit(st === "active" ? 30 : 5)), (snap) => {
      live[st] = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      got[st] = true; refresh();
    }, (e) => { console.error(e); got[st] = true; refresh(); }));
  }

  loadBanners();
  loadQuickLinks();
}

const SVG = {
  server: '<svg class="i" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="7" rx="2"/><rect x="3" y="14" width="18" height="7" rx="2"/><path d="M7 6.5h.01M7 17.5h.01"/></svg>',
  clock: '<svg class="i" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  out: '<svg class="i" viewBox="0 0 24 24"><path d="M7 17L17 7M8 7h9v9"/></svg>'
};
const SHOW_ON_HOME = 3;      // the rest are on the "All active packages" page

// copies text (works inside WebView / APK too)
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the old way */ }
  try {
    const t = document.createElement("textarea");
    t.value = text; t.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(t);
    t.select(); const ok = document.execCommand("copy"); t.remove(); return ok;
  } catch { return false; }
}
// "Data using details": opens the link the admin saved for THIS customer's package
function openUsage(o) {
  const cfg = o.configLink || "";
  const link = o.moreLink || (/^https?:\/\//i.test(cfg) ? cfg : "");
  if (!link) return toast("The data usage link is not added yet");
  if (!window.open(link, "_blank", "noopener")) location.href = link;   // opens the usage page in the browser
}
// "Copy Config Code": copies the config code / link of this package
async function copyConfig(o) {
  if (!o.configLink) return toast("The config code is not added yet");
  toast((await copyText(o.configLink)) ? "Config code copied" : "Could not copy the config code");
}

function apCard(o) {
  const exp = toDate(o.expiryDate);
  const days = exp ? Math.ceil((exp - Date.now()) / 86400000) : null;
  const expired = days !== null && days <= 0;
  return `<div class="ap-card">
    <div class="ap-top"><b>${esc(o.packageName)}</b><span class="chip ${expired ? "chip-red" : "chip-green"}">${expired ? "Expired" : "Active"}</span></div>
    <div class="ap-meta">
      <span>${money(o.price)}</span>
      ${o.serverName ? `<span>${SVG.server}${esc(o.serverName)}</span>` : ""}
      ${days !== null ? `<span>${SVG.clock}${expired ? "Expired" : days + " day" + (days === 1 ? "" : "s") + " left"}</span>` : ""}
    </div>
    <div class="ap-btns"><button class="btn btn-dark" data-usage="${esc(o.id)}">Data using details ${SVG.out}</button><button class="btn btn-light" data-copy="${esc(o.id)}">Copy Config Code</button></div>
  </div>`;
}

function renderActivePackages(list, packageLink) {
  const box = $("pkg-card");
  if (!list.length) {
    box.innerHTML = `<div class="pkg-empty"><b>No active package</b>
      <span class="muted">Choose a V2RAY package to get connected.</span>
      <a class="btn btn-primary" href="${esc(packageLink)}">View packages</a></div>`;
    return;
  }
  box.innerHTML = `
    <div class="ap-head"><h3>Active packages</h3><a class="ap-all" href="active-packages.html">All active packages${list.length > SHOW_ON_HOME ? " (" + list.length + ")" : ""}</a></div>
    <div class="ap-list">${list.slice(0, SHOW_ON_HOME).map(apCard).join("")}</div>`;
  box.querySelectorAll("[data-usage]").forEach((b) => (b.onclick = () => openUsage(list.find((o) => o.id === b.dataset.usage))));
  box.querySelectorAll("[data-copy]").forEach((b) => (b.onclick = () => copyConfig(list.find((o) => o.id === b.dataset.copy))));
}

function renderActivity(list) {
  const box = $("activity");
  if (!list.length) { box.innerHTML = `<div class="card muted">No recent activity.</div>`; return; }
  box.innerHTML = list.map((o) => {
    const unpaid = o.status === "unpaid";
    return `<div class="card act">
      <div class="act-head"><b>${esc(o.packageName)}</b>
        <span class="chip ${unpaid ? "chip-orange" : "chip-blue"}">${unpaid ? "Payment needed" : "Payment confirmation pending"}</span></div>
      <div class="act-row"><span>${esc(o.dataLabel || "")}</span><b>${money(o.price)}</b></div>
      ${unpaid ? `<div class="act-actions">
          <a class="btn btn-primary" href="payment-process.html?order=${encodeURIComponent(o.id)}">Payment now</a>
          <button class="btn btn-danger" data-cancel="${esc(o.id)}">Cancel order</button></div>` : ""}
    </div>`;
  }).join("");
  if (!activityShown) {                // first draw: cards a