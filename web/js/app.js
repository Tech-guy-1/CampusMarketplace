// Starts the site: session, header and footer, and the hash router.
import { sb, loadMe, state, signOut, SITE_NAME } from "./api.js";
import { header, footer, loading, errorBox, alertBox } from "./components.js";
import { toast, on, nav, html } from "./ui.js";

const $ = (s) => document.querySelector(s);
const ROUTES = []; // [regex, keys, loader, guard]
export function route(pattern, loader, guard = "") {
  const keys = []; const re = new RegExp("^" + pattern.replace(/:([a-z]+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "/?$");
  ROUTES.push({ re, keys, loader, guard });
}
const here = () => { const raw = location.hash.slice(1) || "/"; const [path, qs = ""] = raw.split("?"); return { path: decodeURI(path), query: Object.fromEntries(new URLSearchParams(qs)) }; };

let token = 0, cleanup = null;
async function render() {
  const my = ++token;
  if (cleanup) { cleanup(); cleanup = null; }
  const { path, query } = here();
  $("#header").innerHTML = header(path); $("#footer").innerHTML = footer();
  const main = $("#main");
  let match = null;
  for (const r of ROUTES) { const m = r.re.exec(path); if (m) { match = { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }; break; } }
  if (!match) { main.innerHTML = notFound(); document.title = `Not found | ${SITE_NAME}`; return; }
  const { r, params } = match;
  if (r.guard === "seller" && state.me && state.me.role !== "seller") await loadMe(); // the role changes when a store is created
  const me = state.me;
  if (r.guard && !me) return nav2(`/signin?next=${encodeURIComponent(path)}`);
  if (r.guard === "seller" && me.role !== "seller") return nav2("/sell");
  if (r.guard === "admin" && !me.is_admin) { main.innerHTML = notFound(); return; }
  main.innerHTML = loading();
  const ctx = { path, params, query, main, onLeave: (fn) => { cleanup = fn; }, reload: render };
  try {
    document.title = SITE_NAME;
    await r.loader(ctx);
    if (my !== token) return;
  } catch (e) {
    if (my !== token) return;
    if (e.status === 401) return nav2(`/signin?next=${encodeURIComponent(path)}`);
    main.innerHTML = errorBox(e.message || "Something went wrong.");
  }
  window.scrollTo(0, 0);
}
const nav2 = (p) => { location.replace("#" + p); };
const notFound = () => html`<div class="container page" style="max-width:36rem"><p class="eyebrow">Error 404</p><h1>Page not found</h1><p class="muted">That page does not exist or you do not have access to it.</p><a class="btn" href="#/">Back to home</a></div>`;

// header behaviour (the header is redrawn on every page change, so events are delegated)
on(document, "click", "[data-nav-toggle]", (e, b) => { const n = $("[data-nav]"); const open = n.classList.toggle("is-open"); b.setAttribute("aria-expanded", String(open)); });
on(document, "click", "[data-signout]", async () => { await signOut(); toast("You are signed out.", "success"); nav("/"); render(); });
on(document, "click", "[data-retry]", () => render());
document.addEventListener("submit", (e) => { const f = e.target.closest("[data-search]"); if (f) { e.preventDefault(); nav("/marketplace?q=" + encodeURIComponent(new FormData(f).get("q") || "")); } });
document.addEventListener("click", (e) => { if (!e.target.closest(".account-menu")) document.querySelectorAll(".account-menu[open]").forEach((d) => d.removeAttribute("open")); if (e.target.closest(".nav a")) $("[data-nav]")?.classList.remove("is-open"); });

window.addEventListener("hashchange", render);

const pages = await Promise.all([import("./pages/public.js"), import("./pages/buyer.js"), import("./pages/seller.js"), import("./pages/admin.js")]);
pages.forEach((p) => p.register(route));

// Returning from Google: the session is exchanged automatically (PKCE), then we go where the person was headed.
const url = new URL(location.href);
const oauthError = url.searchParams.get("error_description");
if (url.searchParams.has("code") || oauthError) { history.replaceState(null, "", url.pathname + (location.hash || "")); }
await loadMe();
if (state.me) { let next = "/"; try { next = sessionStorage.getItem("campus.next") || ""; sessionStorage.removeItem("campus.next"); } catch { /* ignore */ } if (next && url.searchParams.has("code")) location.hash = "#" + next; }
sb.auth.onAuthStateChange(async (event) => { if (event === "SIGNED_IN" || event === "SIGNED_OUT") { await loadMe(); render(); } });
await render();
if (oauthError) toast("Google sign-in was cancelled or failed. Please try again.", "error");
// keep the red dot on messages fresh
setInterval(async () => { if (state.me && !document.hidden) { try { const { rpc } = await import("./api.js"); state.me = await rpc("api_me"); $("#header").innerHTML = header(here().path); } catch { /* offline */ } } }, 60000);
