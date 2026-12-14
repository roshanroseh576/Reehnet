// Cloudflare Worker - for the customer app's "Data using details" page.
// It can reach ONLY the site in TARGET (it is not an open proxy). One Worker = one site.
//
//  /__usage?path=/sub/XXXX   -> small JSON with the data numbers (total / used / expiry) read from the site's
//                               "Subscription-Userinfo" header (the same numbers VPN apps show). The app draws its own page.
//  /__probe?path=/sub/XXXX   -> open it in the phone browser to SEE what the site sends (use it when something does not show).
//  anything else             -> the site itself, without the headers that stop it from opening inside the app.

const TARGET = "https://sg1.200.secure451.win";      // <-- the real site (no "/" at the end)
const ALLOW_ORIGIN = "*";                            // put your customer app address here to allow only it, e.g. "https://yourapp.com"
const VPN_UA = "v2rayNG/1.8.5";                      // many panels send the numbers only to VPN apps

const json = (obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": ALLOW_ORIGIN, "cache-control": "no-store" }
});

// "upload=1; download=2; total=3; expire=1700000000"
function parseUserinfo(v) {
  const o = {};
  String(v || "").split(";").forEach((p) => { const [k, val] = p.split("="); if (k && val !== undefined) o[k.trim().toLowerCase()] = Number(val.trim()); });
  return o;
}
const toSec = (e) => { if (!e) return 0; if (typeof e === "number") return e > 1e12 ? Math.floor(e / 1000) : e; const t = Date.parse(e); return t ? Math.floor(t / 1000) : 0; };

async function readUsage(path) {
  // 1) the standard header
  const r = await fetch(new URL(path, TARGET), { headers: { "user-agent": VPN_UA, accept: "*/*" }, redirect: "follow" });
  const h = r.headers.get("subscription-userinfo");
  if (h) {
    const u = parseUserinfo(h);
    return { ok: true, source: "header", upload: u.upload || 0, download: u.download || 0, total: u.total || 0, expire: toSec(u.expire) };
  }
  // 2) panels that have a JSON info address (Marzban style: <link>/info)
  try {
    const clean = new URL(path, TARGET).pathname.replace(/\/$/, "");
    const r2 = await fetch(new URL(clean + "/info", TARGET), { headers: { accept: "application/json", "user-agent": VPN_UA } });
    if (r2.ok && (r2.headers.get("content-type") || "").includes("json")) {
      const j = await r2.json();
      if (j && (j.used_traffic !== undefined || j.data_limit !== undefined)) {
        return { ok: true, source: "info", upload: 0, download: Number(j.used_traffic || 0), total: Number(j.data_limit || 0), expire: toSec(j.expire), status: j.status };
      }
    }
  } catch (e) { /* not available */ }
  return { ok: false, status: r.status };
}

async function look(path, ua, accept, bodyChars) {
  try {
    const r = await fetch(new URL(path, TARGET), { headers: { "user-agent": ua, accept }, redirect: "manual" });
    const text = await r.text();
    const headers = {};
    ["content-type", "x-frame-options", "content-security-policy", "subscription-userinfo", "profile-title", "location", "server"].forEach((k) => { const v = r.headers.get(k); if (v) headers[k] = v; });
    return { status: r.status, headers, body: text.slice(0, bodyChars) };
  } catch (e) { return { error: String(e) }; }
}

export default {
  async fetch(request) {
    const url = new URL(request.url);

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { "access-control-allow-origin": ALLOW_ORIGIN, "access-control-allow-methods": "GET", "access-control-allow-headers": "*" } });
    }

    if (url.pathname === "/__usage") {
      try { return json(await readUsage(url.searchParams.get("path") || "/")); }
      catch (e) { return json({ ok: false, error: String(e) }); }
    }

    if (url.pathname === "/__probe") {
      const p = url.searchParams.get("path") || "/";
      const clean = p.split("?")[0].replace(/\/$/, "");
      return new Response(JSON.stringify({
        note: "Look at x-frame-options / content-security-policy (they block the app) and at subscription-userinfo (the data numbers).",
        as_browser: await look(p, "Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile", "text/html", 600),
        as_vpn_app: await look(p, VPN_UA, "*/*", 60),
        json_info: await look(clean + "/info", VPN_UA, "application/json", 600)
      }, null, 2), { headers: { "content-type": "application/json; charset=utf-8" } });
    }

    // everything else: the site itself, without the headers that stop it from opening inside the app
    const target = new URL(url.pathname + url.search, TARGET);
    const headers = new Headers(request.headers);
    headers.set("referer", TARGET + "/");
    headers.delete("origin");
    const res = await fetch(target.toString(), {
      method: request.method,
      headers,
      body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body,
      redirect: "manual"
    });
    const out = new Headers(res.headers);
    out.delete("x-frame-options");
    out.delete("content-security-policy");
    out.delete("content-security-policy-report-only");
    const loc = out.get("location");
    if (loc) out.set("location", loc.split(TARGET).join(url.origin));
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  }
};
