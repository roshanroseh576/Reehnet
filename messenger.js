// messenger.js (CUSTOMER app) - assistant chat: Hi -> language choice -> live agent
// NEW: send photos + documents. Delete / clear all hides messages ONLY in this customer's app
//      (saved as chats/{phone}.customerHidden + customerClearedAt). Nothing is deleted from Firebase.
import {
  db, doc, getDoc, setDoc, addDoc, collection, query, orderBy, limitToLast, onSnapshot, serverTimestamp, arrayUnion,
  esc, toDate, getSession, toast, loadBranding, confirmBox, choiceBox, thumb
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
    si: 'ආරම්භ කිරීමට "Hi" ටයිප් කරන්න.'
  }
};

const MAX_FILE_MB = 10;

let cfg = DEFAULTS;
let chat = {};
let user = {};
let busy = false;
let lastMsgs = [];
let brand = {}, firstChatSnap = true, firstMsgSnap = true;
let typingOn = false, typingTimer = null, lastTypeMark = 0, lastTypedAt = 0;
let selecting = false, allSelected = false;
let pendingFile = null, previewUrl = "";
const selected = new Set();

async function init() {
  try {
    const [c, u, br] = await Promise.all([getDoc(doc(db, "botConfig", "main")), getDoc(doc(db, "users", phone)), loadBranding()]);
    if (c.exists()) cfg = { ...DEFAULTS, ...c.data() };
    user = u.data() || {};
    brand = br || {};
  } catch (e) { console.error(e); }
  drawMe();

  // chat state: status banner + "agent is typing" + this customer's hidden / cleared messages
  onSnapshot(chatRef, (s) => {
    chat = s.data({ serverTimestamps: "estimate" }) || {};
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
    const text = $("text").value.trim();
    if ((!text && !pendingFile) || busy) return;
    playSound("send");
    await handleInput(text);
  };
  // the agent sees "customer is typing" while a person is talking to them
  $("text").addEventListener("input", () => {
    if (!["waiting", "live"].includes(chat.status) || Date.now() - lastTypedAt < 2500) return;
    lastTypedAt = Date.now();
    setDoc(chatRef, { customerTypingAt: serverTimestamp() }, { merge: true }).catch(() => {});
  });
  setupAttach();
  setupSelection();
}

function drawMe() {
  $("me-name").textContent = user.name || "My profile";
  $("me-phone").textContent = phone;
  $("me-av").innerHTML = (user.photoUrl || user.photoBase64) ? `<img src="${esc((user.photoUrl || user.photoBase64))}" alt="">` : esc((user.name || "R").charAt(0).toUpperCase());
}

/* ---------- messages this customer deleted / cleared (only hidden here, still in Firebase) ---------- */
function visibleMsgs() {
  const hid = new Set(chat.customerHidden || []);
  const clr = toDate(chat.customerClearedAt)?.getTime() || 0;
  return lastMsgs.filter((m) => {
    if (hid.has(m.id)) return false;
    const t = toDate(m.createdAt)?.getTime();
    return !(clr && t && t <= clr);
  });
}

/* ---------- typing indicator ---------- */
function showTyping() {
  typingOn = true; renderMsgs();
  clearTimeout(typingTimer);
  typingTimer = setTimeout(hideTyping, 5000);
}
function hideTyping() { clearTimeout(typingTimer); if (typingOn) { typingOn = false; renderMsgs(); } }

/* ---------- sounds (files come from Firebase: settings/app) ---------- */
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

/* ---------- attachments: photo / document ---------- */
const sizeText = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB");
const isImg = (mime) => String(mime || "").startsWith("image/");
const attachLabel = (a) => (a ? (isImg(a.mime) ? "📷 Photo" : "📎 " + (a.name || "File")) : "");

function setupAttach() {
  $("attach").onclick = () => { if (!busy) $("file-input").click(); };
  $("file-input").onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (f.size > MAX_FILE_MB * 1024 * 1024) return toast("File is too large (maximum " + MAX_FILE_MB + " MB)");
    setFile(f);
  };
  $("fp-x").onclick = () => { if (!busy) clearFile(); };
}
function setFile(f) {
  clearFile();
  pendingFile = f;
  const img = isImg(f.type);
  if (img) { previewUrl = URL.createObjectURL(f); $("fp-img").src = previewUrl; }
  $("fp-img").hidden = !img;
  $("fp-icon").hidden = img;
  $("fp-name").textContent = f.name || (img ? "Photo" : "File");
  $("fp-size").textContent = sizeText(f.size);
  $("file-preview").hidden = false;
}
function clearFile() {
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ""; }
  pendingFile = null;
  $("file-preview").hidden = true;
  $("fp-img").removeAttribute("src");
}
async function uploadAttachment(file) {
  const { uploadFile } = await import("./cloudinary.js");     // file goes to Cloudinary; Firebase keeps only the link
  const up = await uploadFile(file, { tag: "chat", maxW: 1600, onProgress: (p) => { $("fp-size").textContent = "Uploading " + p + "%"; } });
  return { url: up.url, kind: up.kind, name: file.name || "file", bytes: up.bytes || file.size, mime: file.type || "" };
}
const FILE_SVG = '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/></svg>';
function attachHTML(a) {
  if (!a || !a.url) return "";
  if (isImg(a.mime)) return `<a class="att-img" href="${esc(a.url)}" target="_blank" rel="noopener"><img src="${esc(thumb(a.url, 600))}" alt="" loading="lazy"></a>`;
  return `<a class="att-file" href="${esc(a.url)}" target="_blank" rel="noopener"><span class="att-ico">${FILE_SVG}</span><span class="att-meta"><b>${esc(a.name || "File")}</b><small>${a.bytes ? sizeText(a.bytes) + " • " : ""}Tap to open</small></span></a>`;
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
  busy = true;
  $("send-btn").disabled = true;
  let sent = false;
  try {
    const file = pendingFile;
    const attachment = file ? await uploadAttachment(file) : null;   // if this fails, nothing is sent and the file stays in the preview
    await addMsg("customer", text, attachment ? { attachment } : {});
    sent = true;
    $("text").value = "";
    clearFile();
    await touchChat({ lastMessage: text || attachLabel(attachment), lastSender: "customer", unreadAdmin: true });
    const st = chat.status || "closed";
    if (st === "waiting" || st === "live") return;           // a human takes over
    if (st === "language") {
      const l = text && matchLang(text);
      if (l) return connect(l);
      return sendLanguageChoice();                            // ask again
    }
    if (text && isGreeting(text)) return sendLanguageChoice();
    await addMsg("bot", joinLangs(cfg.fallback));
  } catch (e) {
    console.error(e);
    toast(!sent && e.message && e.message.length < 90 ? e.message : "Could not send. Try again.");
  } finally { busy = false; $("send-btn").disabled = false; $("fp-size").textContent = pendingFile ? sizeText(pendingFile.size) : ""; }
}

async function sendLanguageChoice() {
  await addMsg("bot", joinLangs(cfg.greeting), { options: cfg.languages });
  await touchChat({ status: "language" });
}

async function pickLanguage(l) {          // tapped a language button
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
  // "call" for the admin: a ringing entry the admin side listens to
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

// while still waiting for an agent: go back to the beginning (language choice)
async function restartFromMenu() {
  const ok = await confirmBox({ title: "Main menu", message: "Go back to the start of the chat? Your request to the agent will be cancelled.", okText: "Main menu", cancelText: "Stay" });
  if (!ok || busy) return;
  busy = true;
  try { await touchChat({ adminCall: false }); await sendLanguageChoice(); }
  catch (e) { console.error(e); toast("Could not restart. Try again."); }
  finally { busy = false; }
}

function renderMsgs() {
  const box = $("msgs");
  const list = visibleMsgs();
  if (!list.length) { box.innerHTML = `<div class="empty">Type <b>Hi</b> to start chatting.</div>` + (typingOn ? '<div class="msg admin typing"><span class="who">Agent</span><div class="bubble"><i></i><i></i><i></i></div></div>' : ""); return; }
  const lastIdx = list.length - 1;
  box.classList.toggle("selecting", selecting);
  box.innerHTML = list.map((m, i) => {
    const t = toDate(m.createdAt);
    const time = t ? t.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    const who = m.sender === "bot" ? "Assistant" : m.sender === "admin" ? "Agent" : "";
    const opts = i === lastIdx && m.options && chat.status === "language"
      ? `<div class="opts">${m.options.map((o, k) => `<button class="btn btn-ghost" data-lang="${k}">${esc(o.label)}</button>`).join("")}</div>` : "";
    const att = attachHTML(m.attachment);
    return `<div class="msg ${esc(m.sender)} ${selected.has(m.id) ? "picked" : ""}" data-id="${esc(m.id)}">
      ${who ? `<span class="who">${who}</span>` : ""}
      <div class="bubble ${att ? "has-att" : ""}">${att}${m.text ? `<div class="txt">${esc(m.text)}</div>` : ""}</div>${opts}
      <span class="time">${time}</span></div>`;
  }).join("") + (typingOn ? '<div class="msg admin typing"><span class="who">Agent</span><div class="bubble"><i></i><i></i><i></i></div></div>' : "");
  const opts = list[lastIdx]?.options;
  box.querySelectorAll("[data-lang]").forEach((b) => (b.onclick = () => pickLanguage(opts[Number(b.dataset.lang)])));
  box.querySelectorAll(".att-img img").forEach((im) => im.addEventListener("load", () => { box.scrollTop = box.scrollHeight; }, { once: true }));
  box.scrollTop = box.scrollHeight;
}

/* ---------- press and hold ANY message -> Select / Delete (only from this app) ---------- */
const byId = (id) => lastMsgs.find((m) => m.id === id);

function setupSelection() {
  const box = $("msgs");
  let timer = null, fired = false, sx = 0, sy = 0;
  box.addEventListener("pointerdown", (e) => {
    const el = e.target.closest(".msg[data-id]");
    if (!el || selecting || e.target.closest(".opts")) return;
    sx = e.clientX; sy = e.clientY; fired = false;
    timer = setTimeout(() => { fired = true; openMenu(el.dataset.id); }, 550);
  });
  box.addEventListener("pointermove", (e) => { if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) { clearTimeout(timer); timer = null; } });
  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) => box.addEventListener(ev, () => { clearTimeout(timer); timer = null; }));
  box.addEventListener("contextmenu", (e) => { if (e.target.closest(".msg[data-id]")) e.preventDefault(); });
  box.addEventListener("click", (e) => {
    if (fired) { fired = false; e.preventDefault(); return; }
    if (!selecting || e.target.closest("[data-lang]")) return;
    e.preventDefault();                                   // do not open the photo / file while selecting
    const el = e.target.closest(".msg[data-id]");
    if (el) toggle(el.dataset.id);
  });

  $("sel-cancel").onclick = () => setSelecting(false);
  $("sel-all").onclick = () => {
    allSelected = true;
    visibleMsgs().forEach((m) => selected.add(m.id));
    updateSelCount(); renderMsgs();
  };
  $("sel-copy").onclick = async () => {
    const text = [...selected].map((id) => { const m = byId(id); return m ? (m.text || (m.attachment && m.attachment.url) || "") : ""; }).filter(Boolean).join("\n");
    if (!text) return toast("Select a message first");
    try { await navigator.clipboard.writeText(text); toast("Copied"); } catch (e) { toast("Could not copy"); }
  };
  $("sel-del").onclick = () => removeMessages([...selected], allSelected);
}

async function openMenu(id) {
  const act = await choiceBox({ title: "Message", options: [{ label: "Select", value: "select", kind: "primary" }, { label: "Delete", value: "delete", kind: "danger" }] });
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

// Delete / clean all = hide in THIS customer's app only. The messages stay in Firebase (the admin still sees them).
async function removeMessages(ids, everything) {
  if (!ids.length) return toast("Select a message first");
  const text = everything ? "Clear this whole chat?" : ids.length === 1 ? "Delete this message?" : `Delete ${ids.length} messages?`;
  if (!(await confirmBox({ title: "Delete", message: text + " It is removed from your app only.", okText: "Delete", cancelText: "Cancel" }))) return;
  try {
    if (everything) {
      await setDoc(chatRef, { phone, customerClearedAt: serverTimestamp(), customerHidden: [] }, { merge: true });
    } else {
      for (let i = 0; i < ids.length; i += 400) {
        await setDoc(chatRef, { phone, customerHidden: arrayUnion(...ids.slice(i, i + 400)) }, { merge: true });
      }
    }
    setSelecting(false);
    toast(everything ? "Chat cleared" : "Deleted");
  } catch (e) { console.error(e); toast("Could not delete (" + (e.code || e.message) + ")"); }
}

// start the page only after every function and constant above is defined
init();
