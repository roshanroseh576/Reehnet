// invite-friends.js (CUSTOMER) - shows the APK + invite text the admin set in Firebase (settings/invite) and lets the customer share it
import { db, doc, getDoc, esc, getSession, toast } from "./firebase-init.js";

const $ = (id) => document.getElementById(id);
const phone = getSession();
if (!phone) location.replace("index.html");

$("back").onclick = () => (history.length > 1 ? history.back() : (location.href = "profile.html"));

const APK_SVG = '<svg viewBox="0 0 24 24"><path d="M12 3v12"/><path d="M7 11l5 5 5-5"/><path d="M4 20h16"/></svg>';
let d = {};

// the message that is shared: admin text + the APK link
const fullText = () => [d.text, d.apkUrl].filter(Boolean).join("\n\n");

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch (e) { return false; }
}

async function shareLink() {
  const text = fullText();
  if (navigator.share) {
    try { await navigator.share({ title: d.title || "Invite friends", text }); return; }
    catch (e) { if (e && e.name === "AbortError") return; }
  }
  toast((await copyText(text)) ? "Message copied. Paste it in any chat." : "Could not share");
}

// tries to hand the real .apk file to the phone's share sheet; many browsers refuse .apk files, so it falls back to the link
async function shareFile() {
  if (!d.apkUrl) return shareLink();
  const btn = $("share-file");
  const label = btn.textContent;
  btn.disabled = true; btn.textContent = "Preparing the file…";
  try {
    const r = await fetch(d.apkUrl);
    if (!r.ok) throw new Error("fetch");
    const blob = await r.blob();
    const file = new File([blob], d.apkName || "Reehnet.apk", { type: "application/vnd.android.package-archive" });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], text: d.text || "", title: d.title || "Invite friends" });
      return;
    }
  } catch (e) { if (e && e.name === "AbortError") { btn.disabled = false; btn.textContent = label; return; } }
  btn.disabled = false; btn.textContent = label;
  toast("This phone cannot share the file itself. Sharing the link instead.");
  return shareLink();
}

function render() {
  const body = $("body");
  if (!d || d.active === false || (!d.text && !d.apkUrl)) {
    body.innerHTML = '<div class="empty">Nothing to share right now.</div>';
    return;
  }
  $("title").textContent = d.title || "Invite friends";
  const enc = encodeURIComponent;
  body.innerHTML = `
    <section class="inv-hero">
      <span class="inv-emoji">🎁</span>
      <h2>${esc(d.title || "Invite friends")}</h2>
      ${d.text ? `<p>${esc(d.text)}</p>` : ""}
    </section>
    ${d.apkUrl ? `<div class="apk-card"><span class="apk-ico">${APK_SVG}</span>
      <div class="apk-meta"><b>${esc(d.apkName || "Reehnet.apk")}</b><small>Android app (APK)${d.apkBytes ? " • " + (d.apkBytes >= 1048576 ? (d.apkBytes / 1048576).toFixed(1) + " MB" : Math.round(d.apkBytes / 1024) + " KB") : ""}</small></div>
      <a class="btn btn-ghost btn-sm" href="${esc(d.apkUrl)}" target="_blank" rel="noopener" download>Download</a></div>` : ""}
    <div class="inv-actions">
      <button class="btn btn-primary btn-block" id="share">Share with friends</button>
      ${d.apkUrl ? '<button class="btn btn-dark btn-block" id="share-file">Share the APK file</button>' : ""}
      <div class="inv-row">
        <a class="btn btn-wa" target="_blank" rel="noopener" href="https://wa.me/?text=${enc(fullText())}">WhatsApp</a>
        <a class="btn btn-tg" target="_blank" rel="noopener" href="https://t.me/share/url?url=${enc(d.apkUrl || "https://t.me")}&text=${enc(d.text || "")}">Telegram</a>
      </div>
      <button class="btn btn-light btn-block" id="copy">Copy message</button>
    </div>
    <p class="inv-note">Your friends can install the app from the link and get the same package benefits.</p>`;
  $("share").onclick = shareLink;
  const sf = $("share-file"); if (sf) sf.onclick = shareFile;
  $("copy").onclick = async () => toast((await copyText(fullText())) ? "Copied" : "Could not copy");
}

async function init() {
  try {
    const s = await getDoc(doc(db, "settings", "invite"));
    d = s.exists() ? s.data() : {};
  } catch (e) {
    console.error(e);
    $("body").innerHTML = `<div class="empty">Could not load (${esc(e.code || e.message)}).</div>`;
    return;
  }
  render();
}

// start the page only after every function and constant above is defined
init();


