// messenger.js - assistant chat: Hi -> language choice (3 languages) -> live agent
import {
  db, doc, getDoc, getDocs, setDoc, addDoc, collection, query, where, orderBy, limit, limitToLast, onSnapshot, serverTimestamp, writeBatch,
  esc, toDate, getSession, toast, loadBranding, confirmBox, choiceBox
} from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const phone = getSession();
if (!phone) location.replace("index.html");

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "index.html"));

const chatRef = doc(db, "chats", phone || "x");
const msgsCol = collection(db, "chats", phone || "x", "messages");

// Used when botConfig/main is missing in Firebase. Everything here can be changed in Firebase.
const DEFAULTS = {
  greetingWords: ["hi", "hii", "hello", "hey", "hai", "வணக்கம்", "ஹாய்", "ஹலோ", "හායි", "හෙලෝ", "ආයුබෝවන්"],
  greeting: {
    ta: "வணக்கம்! உங்களுக்கு உதவி தேவைப்படும் மொழியை தெரிவு செய்யவும்.",
    en: "Hello! Please choose the language you need help in.",
    si: "ආයුබෝවන්! ඔබට උදව් අවශ්‍ය භාෂාව තෝරන්න."
  },
  languages: [
    { code: "ta", label: "தமிழ்" },
    { code: "en", label: "English" },
    { code: "si", label: "සිංහල" }
  ],
  connecting: {
    ta: "வணக்கம், நான் உதவ தயாராக இருக்கிறேன். தற்போது நேரலை Agent உடன் இணைக்கிறேன்.",
    en: "Hello, I'm ready to help. Connecting you to a live agent now.",
    si: "ආයුබෝවන්, මම උදව් කිරීමට සූදානම්. දැන් ඔබව සජීවී නියෝජිතයෙකු සමඟ සම්බන්ධ කරමි."
  },
  fallback: {
    ta: 'தொடங்க "Hi" என்று தட்டச்சு செய்யவும்.',
    en: 'Type "Hi" to start.',
    si: 'ආරම්භ කිරීමට "Hi" டයිප් කරන්න.'
  }
};

let cfg = DEFAULTS;
let chat = {};
let user = {};
let busy = false;
let lastMsgs = [];
let brand = {}, firstChatSnap = true, firstMsgSnap = true;
let typingOn = false, typingTimer = null, lastTypeMark = 0, lastTypedAt = 0;
let selecting = false, allSelected = false;
const selected = new Set();

// local deletes (hidden only for this device, not from DB)
const DEL_STORE = "reeh_deleted_msgs_" + phone;
let locallyDeleted = new Set(JSON.parse(localStorage.getItem(DEL_STORE) || "[]"));
const saveLocallyDeleted = () => localStorage.setItem(DEL_STORE, JSON.stringify([...locallyDeleted]));

// pending attachment
let pendingFile = null; // { name, type, data (base64), size }

async function init() {
  try {
    const [c, u, br] = await Promise.all([getDoc(doc(db, "botConfig", "main")), getDoc(doc(db, "users", phone)), loadBranding()]);
    if (c.exists()) cfg = { ...DEFAULTS, ...c.data() };
    user = u.data() || {};
    brand = br || {};
  } catch (e) { console.error(e); }
  drawMe();

  // chat state
  onSnapshot(chatRef, (s) => {
    chat = s.data() || {};
    const mark = toDate(chat.adminTypingAt)?.getTime() || 0;
    if (mark && mark !== lastTypeMark) { lastTypeMark = mark; if (!firstChatSnap) showTyping(); }
    firstChatSnap = false;
    renderBanner(); renderMsgs();
  });

  onSnapshot(query(msgsCol, orderBy("createdAt", "asc"), limitToLast(200)), (s) => {
    lastMsgs = s.docs.map((d) => ({ id: d.id, ...d.data() }));
    if (!firstMsgSnap) {
      s.docChanges().forEach((ch) => {
        if (ch.type === "added" && ch.doc.data().sender !== "customer") { hideTyping(); playSound("receive"); }
      });
    }
    firstMsgSnap = false;
    [...selected].forEach((id) => { if (!lastMsgs.some((m) => m.id === id)) selected.delete(id); });
    updateSelCount();
    renderMsgs();
  });

  $("composer").onsubmit = async (e) => {
    e.preventDefault();
    await sendCurrent();
  };

  // Enter key should NOT send (only the button sends)
  $("text").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault(); // do nothing: user must press the Send button
    }
  });

  // auto-resize textarea
  $("text").addEventListener("input", () => {
    const t = $("text");
    t.style.height = "auto";
    t.style.height = Math.min(t.scrollHeight, 120) + "px";
    // typing indicator
    if (!["waiting", "live"].includes(chat.status) || Date.now() - lastTypedAt < 2500) return;
    lastTypedAt = Date.now();
    setDoc(chatRef, { customerTypingAt: serverTimestamp() }, { merge: true }).catch(() => {});
  });

  // attach button
  $("attach").onclick = () => $("file-input").click();
  $("file-input").onchange = onFilePicked;
  $("fp-x").onclick = clearPendingFile;

  setupSelection();
}

async function sendCurrent() {
  const text = $("text").value.trim();
  if ((!text && !pendingFile) || busy) return;
  busy = true;
  $("text").value = "";
  $("text").style.height = "auto";
  playSound("send");
  try {
    if (pendingFile) {
      const extra = {
        attachment: {
          name: pendingFile.name,
          type: pendingFile.type,
          data: pendingFile.data,
          size: pendingFile.size
        }
      };
      await addMsg("customer", text || pendingFile.name, extra);
      await touchChat({ lastMessage: text || pendingFile.name, lastSender: "customer", unreadAdmin: true });
      clearPendingFile();
      // after a file the flow continues as a normal customer message
      await afterCustomerMessage(text || pendingFile.name);
    } else {
      await handleInput(text);
    }
  } catch (e) {
    console.error(e);
    toast("Could not send. Try again.");
  } finally {
    busy = false;
  }
}

// same bot logic as before, but separated so file sends also trigger it
async function afterCustomerMessage(text) {
  const st = chat.status || "closed";
  if (st === "waiting" || st === "live") return;
  if (st === "language") {
    const l = matchLang(text);
    if (l) return connect(l);
    return sendLanguageChoice();
  }
  if (isGreeting(text)) return sendLanguageChoice();
  await addMsg("bot", joinLangs(cfg.fallback));
}

/* ---------- file picker ---------- */
function onFilePicked(e) {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (file.size > 900000) { // ~900KB limit for Firestore base64
    toast("File is too large (max ~900KB)");
    return;
  }
  if (!file.type.startsWith("image/") && file.type !== "application/pdf") {
    toast("Only images and PDFs are allowed");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    let data = reader.result;
    // if image, downscale to keep it small
    if (file.type.startsWith("image/")) {
      shrinkImage(data, file.type).then((small) => {
        pendingFile = { name: file.name, type: "image/jpeg", data: small, size: Math.round(small.length * 0.75) };
        showFilePreview();
      }).catch(() => {
        pendingFile = { name: file.name, type: file.type, data, size: file.size };
        showFilePreview();
      });
    } else {
      pendingFile = { name: file.name, type: file.type, data, size: file.size };
      showFilePreview();
    }
  };
  reader.onerror = () => toast("Could not read the file");
  reader.readAsDataURL(file);
}

function shrinkImage(dataUrl, type) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const max = 900;
      let w = img.width, h = img.height;
      if (Math.max(w, h) > max) {
        const s = max / Math.max(w, h);
        w = Math.round(w * s); h = Math.round(h * s);
      }
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      c.getContext("2d").drawImage(img, 0, 0, w, h);
      resolve(c.toDataURL("image/jpeg", 0.75));
    };
    img.onerror = reject;
    img.src = dataUrl;
  });
}

function showFilePreview() {
  const fp = $("file-preview"), img = $("fp-img"), icon = $("fp-icon");
  fp.hidden = false;
  $("fp-name").textContent = pendingFile.name;
  $("fp-size").textContent = (pendingFile.size / 1024).toFixed(0) + " KB";
  if (pendingFile.type.startsWith("image/")) {
    img.src = pendingFile.data; img.hidden = false; icon.hidden = true;
  } else {
    img.hidden = true; icon.hidden = false;
  }
  $("text").focus();
}
function clearPendingFile() {
  pendingFile = null;
  $("file-preview").hidden = true;
  $("fp-img").hidden = true;
  $("fp-icon").hidden = true;
}

function drawMe() {
  $("me-name").textContent = user.name || "My profile";
  $("me-phone").textContent = phone;
  $("me-av").innerHTML = (user.photoUrl || user.photoBase64) ? `<img src="${esc((user.photoUrl || user.photoBase64))}" alt="">` : esc((user.name || "R").charAt(0).toUpperCase());
}

/* ---------- typing indicator ---------- */
function showTyping() {
  typingOn = true; renderMsgs();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(hideTyping, 5000);
}
function hideTyping() { clearTimeout(typingTimer); if (typingOn) { typingOn = false; renderMsgs(); } }

/* ---------- sounds ---------- */
function beep(kind) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    (kind === "send" ? [660] : [880, 1175]).forEach((f, i) => {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.frequency.value = f; o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.16, ctx.currentTime + i * 0.15);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.15 + 0.13);
      o.start(ctx.currentTime + i * 0.15); o.stop(ctx.currentTime + i * 0.15 + 0.14);
    });
  } catch (e) { /* no audio */ }
}
function playSound(kind) {
  const url = kind === "send" ? brand.messageSendSoundUrl : brand.messageReceiveSoundUrl;
  if (url) { try { new Audio(url).play().catch(() => beep(kind)); return; } catch (e) { /* fall back */ } }
  beep(kind);
}

/* ---------- writing ---------- */
const addMsg = (sender, text, extra = {}) =>
  addDoc(msgsCol, { sender, text, createdAt: serverTimestamp(), ...extra });

const touchChat = (data) =>
  setDoc(chatRef, { phone, customerName: user.name || "", updatedAt: serverTimestamp(), ...data }, { merge: true });

const joinLangs = (obj) => ["ta", "en", "si"].map((k) => obj?.[k]).filter(Boolean).join("\n\n");

/* ---------- bot logic ---------- */
const isGreeting = (t) => {
  const x = t.toLowerCase().replace(/[!.?\s]+/g, " ").trim();
  return (cfg.greetingWords || []).some((w) => x === String(w).toLowerCase() || x.startsWith(String(w).toLowerCase() + " "));
};
const matchLang = (t) => {
  const x = t.trim().toLowerCase();
  return (cfg.languages || []).find((l) => l.code.toLowerCase() === x || l.label.toLowerCase() === x);
};

async function handleInput(text) {
  await addMsg("customer", text);
  await touchChat({ lastMessage: text, lastSender: "customer", unreadAdmin: true });
  await afterCustomerMessage(text);
}

async function sendLanguageChoice() {
  await addMsg("bot", joinLangs(cfg.greeting), { options: cfg.languages });
  await touchChat({ status: "language" });
}

async function pickLanguage(l) {
  if (busy) return;
  busy = true;
  playSound("send");
  try {
    await addMsg("customer", l.label);
    await touchChat({ lastMessage: l.label, lastSender: "customer", unreadAdmin: true });
    await connect(l);
  } catch (e) { console.error(e); toast("Could not send. Try again."); }
  finally { busy = false; }
}

async function connect(l) {
  await addMsg("bot", cfg.connecting?.[l.code] || cfg.connecting?.en || "");
  await touchChat({ status: "waiting", language: l.code, adminCall: true, callRequestedAt: serverTimestamp() });
  await addDoc(collection(db, "adminCalls"), {
    phone, customerName: user.name || "", language: l.code, status: "ringing", createdAt: serverTimestamp()
  });
}

/* ---------- rendering ---------- */
function renderBanner() {
  const b = $("banner"), st = chat.status;
  const map = {
    waiting: ["Waiting for a live agent…", ""],
    live: ["Live agent connected", "live"],
    closed: ['Chat ended. Type "Hi" to start again.', "ended"]
  };
  const m = map[st];
  b.hidden = !m;
  if (m) {
    b.className = "banner-state " + m[1];
    b.innerHTML = esc(m[0]) + (st === "waiting" ? ' <button class="btn btn-sm" id="to-menu" type="button">Main menu</button>' : "");
    const tm = $("to-menu"); if (tm) tm.onclick = restartFromMenu;
  }
  $("status-line").textContent = st === "live" ? "Live agent" : st === "waiting" ? "Connecting…" : "Assistant";
}

async function restartFromMenu() {
  const ok = await confirmBox({ title: "Main menu", message: "Go back to the start of the chat? Your request to the agent will be cancelled.", okText: "Main menu", cancelText: "Stay" });
  if (!ok || busy) return;
  busy = true;
  try { await touchChat({ adminCall: false }); await sendLanguageChoice(); }
  catch (e) { console.error(e); toast("Could not restart. Try again."); }
  finally { busy = false; }
}

function attachHTML(m) {
  const a = m.attachment;
  if (!a || !a.data) return "";
  if (a.type && a.type.startsWith("image/")) {
    return `<div class="msg-attach"><img src="${esc(a.data)}" alt="${esc(a.name || "")}"></div>`;
  }
  return `<div class="msg-attach"><a href="${esc(a.data)}" download="${esc(a.name || "file")}" target="_blank" rel="noopener">
    <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>
    <span>${esc(a.name || "file")}</span></a></div>`;
}

function renderMsgs() {
  const box = $("msgs");
  const visible = lastMsgs.filter((m) => !locallyDeleted.has(m.id));
  if (!visible.length) { box.innerHTML = `<div class="empty">Type <b>Hi</b> to start chatting.</div>`; return; }
  const lastIdx = visible.length - 1;
  box.classList.toggle("selecting", selecting);
  box.innerHTML = visible.map((m, i) => {
    const t = toDate(m.createdAt);
    const time = t ? t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    const who = m.sender === "bot" ? "Assistant" : m.sender === "admin" ? "Agent" : "";
    const opts = i === lastIdx && m.options && chat.status === "language"
      ? `<div class="opts">${m.options.map((o, k) => `<button class="btn btn-ghost" data-lang="${k}">${esc(o.label)}</button>`).join("")}</div>` : "";
    return `<div class="msg ${esc(m.sender)} ${selected.has(m.id) ? "picked" : ""}" data-id="${esc(m.id)}">
      ${who ? `<span class="who">${who}</span>` : ""}
      <div class="bubble">${esc(m.text)}${attachHTML(m)}</div>${opts}
      <span class="time">${time}</span></div>`;
  }).join("") + (typingOn ? '<div class="msg admin typing"><span class="who">Agent</span><div class="bubble"><i></i><i></i><i></i></div></div>' : "");
  const visibleOpts = visible[lastIdx]?.options;
  box.querySelectorAll("[data-lang]").forEach((b) => (b.onclick = () => pickLanguage(visibleOpts[Number(b.dataset.lang)])));
  box.scrollTop = box.scrollHeight;
}

/* ---------- press and hold ANY message -> Select / Delete (local only) ---------- */
const findMsg = (id) => lastMsgs.find((m) => m.id === id);

function setupSelection() {
  const box = $("msgs");
  let timer = null, fired = false, sx = 0, sy = 0;
  box.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".msg");
    if (!el || selecting) return;
    sx = e.clientX; sy = e.clientY; fired = false;
    timer = setTimeout(() => { fired = true; openMenu(el.dataset.id); }, 550);
  });
  box.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) { clearTimeout(timer); timer = null; } });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => box.addEventListener(ev, () => { clearTimeout(timer); timer = null; }));
  box.addEventListener("contextmenu", (e) => { if (e.target.closest(".msg")) e.preventDefault(); });
  box.addEventListener("click", (e) => {
    if (fired) { fired = false; return; }
    if (!selecting || e.target.closest("[data-lang]")) return;
    const el = e.target.closest(".msg");
    if (el) toggle(el.dataset.id);
  });

  $("sel-cancel").onclick = () => setSelecting(false);
  $("sel-all").onclick = () => {
    allSelected = true;
    lastMsgs.filter((m) => !locallyDeleted.has(m.id)).forEach((m) => selected.add(m.id));
    updateSelCount(); renderMsgs();
  };
  $("sel-copy").onclick = async () => {
    const text = [...selected].map((id) => findMsg(id)?.text).filter(Boolean).join("\n");
    if (!text) return toast("Select a message first");
    try { await navigator.clipboard.writeText(text); toast("Copied"); } catch (e) { toast("Could not copy"); }
  };
  $("sel-del").onclick = () => removeMessages([...selected], allSelected);
}

async function openMenu(id) {
  const act = await choiceBox({ title: "Message", options: [{ label: "Select", value: "select", kind: "primary" }, { label: "Delete for me", value: "delete", kind: "danger" }] });
  if (act === "delete") return removeMessages([id], false);
  if (act === "select") { setSelecting(true); toggle(id); }
}
function setSelecting(on) {
  selecting = on; allSelected = false; selected.clear();
  $("top-bar").hidden = on; $("sel-bar").hidden = !on;
  updateSelCount(); renderMsgs();
}
function toggle(id) {
  allSelected = false;
  selected.has(id) ? selected.delete(id) : selected.add(id);
  updateSelCount(); renderMsgs();
}
function updateSelCount() { $("sel-count").textContent = (allSelected ? "All" : selected.size) + " selected"; }

// Customer can delete ANY message but only on this device (hidden via localStorage)
async function removeMessages(ids, everything) {
  if (!ids.length) return toast("Select a message first");
  const text = everything
    ? "Delete ALL messages on this device? (They stay in the server.)"
    : ids.length === 1
      ? "Delete this message on this device? (It stays in the server.)"
      : `Delete ${ids.length} messages on this device? (They stay in the server.)`;
  if (!(await confirmBox({ title: "Delete for me", message: text, okText: "Delete", cancelText: "Cancel" }))) return;
  try {
    if (everything) {
      lastMsgs.forEach((m) => locallyDeleted.add(m.id));
    } else {
      ids.forEach((id) => locallyDeleted.add(id));
    }
    saveLocallyDeleted();
    setSelecting(false);
    renderMsgs();
    toast("Deleted for you");
  } catch (e) {
    console.error(e);
    toast("Could not delete (" + (e.code || e.message) + ")");
  }
}

init();