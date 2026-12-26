// Makes the site open fast: the app files are saved in the browser on the first visit, and pictures are
// kept after they are first seen. Change VERSION whenever you publish an update.
const VERSION = "v27";
const APP = "campus-app-" + VERSION, PICS = "campus-pics";
const FILES = ["./", "index.html", "css/main.css", "css/app.css", "css/polish.css", "img/logo.svg", "js/config.js", "js/vendor/supabase.js", "js/vendor/qrcode.js",
  "js/app.js", "js/api.js", "js/ui.js", "js/icons.js", "js/components.js", "js/ticket.js",
  "js/pages/shared.js", "js/pages/public.js", "js/pages/auth.js", "js/pages/buyer.js", "js/pages/seller.js", "js/pages/admin.js", "js/pages/events.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => Promise.all(FILES.map((f) => c.add(new Request(f, { cache: "reload" })).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("campus-app-") && k !== APP).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
async function trim(cache, max) { const ks = await cache.keys(); if (ks.length > max) await Promise.all(ks.slice(0, ks.length - max).map((k) => cache.delete(k))); }

self.addEventListener("fetch", (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== "GET") return;
  if (u.pathname.includes("/functions/v1/img")) {            // pictures never change for the same id: keep them
    e.respondWith(caches.open(PICS).then(async (c) => {
      const hit = await c.match(r); if (hit) return hit;
      const res = await fetch(r); if (res && (res.ok || res.type === "opaque")) { c.put(r, res.clone()); trim(c, 300); } return res;
    }));
    return;
  }
  if (u.origin !== location.origin) return;
  // App files: show the saved copy straight away and refresh it quietly for next time.
  e.respondWith(caches.open(APP).then(async (c) => {
    const hit = await c.match(r, { ignoreSearch: true }) || (r.mode === "navigate" ? await c.match("index.html") : null);
    const fresh = fetch(r).then((res) => { if (res && res.ok) c.put(r, res.clone()); return res; }).catch(() => null);
    if (hit) { e.waitUntil(fresh); return hit; }
    return (await fresh) || Response.error();
  }));
});
