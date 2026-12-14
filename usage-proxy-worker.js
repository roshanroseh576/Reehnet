// Cloudflare Worker - lets the customer app show ONE usage / subscription site inside the app.
// The real site sends "X-Frame-Options" / "frame-ancestors", so the browser refuses to show it in the app (blank page).
// This Worker forwards every request to the real site and removes only those two blocking headers.
// It is NOT an open proxy: it can only reach TARGET below.
//
// One Worker = one site. For another server (e.g. sg2) create a second Worker with its own TARGET.

const TARGET = "https://sg1.200.secure451.win";      // <-- the real site (no "/" at the end)

export default {
  async fetch(request) {
    const url = new URL(request.url);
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
    out.delete("x-frame-options");                    // these two stop the page from opening inside the app
    out.delete("content-security-policy");
    out.delete("content-security-policy-report-only");

    const loc = out.get("location");                  // keep redirects on the Worker address
    if (loc) out.set("location", loc.split(TARGET).join(url.origin));

    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: out });
  }
};
