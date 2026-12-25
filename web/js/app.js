// Starts the site: session, header and footer, and the hash router.
import { sb, rpc, loadMe, state, signOut, SITE_NAME } from "./api.js";
import { header, footer, appNav, loading, errorBox, alertBox } from "./components.js";
import { toast, on, nav, html } from "./ui.js";

const $ = (s) => document.querySelector(s);

// Listen before anything else: the session from an email link is read while the page starts.
let ready = false;
// Chrome fires SIGNED_IN again whenever you come back to the tab. That is not a new sign-in, so it must not redraw the page
// (it used to wipe whatever you were typing). Only a change of person redraws.
sb.auth.onAuthStateChange((event, session) => {
  if (event === "PASSWORD_RECOVERY") { try { sessionStorage.removeItem("campus.recovery"); } catch { /* ignore */ } location.hash = "#/reset-password"; }
  if (!ready || state.starting) return;
  const uid = session && session.user ? session.user.id : null, known = state.me ? state.me.id : state.guest ? state.guest.id : null;
  if ((event === "SIGNED_IN" && uid !== known) || (event === "SIGNED_OUT" && known)) setTimeout(async () => { await loadMe(); render(); }, 0);
});
// A link that failed (expired or already used) comes back as #error=... which would break the router.
let linkError = "";
if (/^#error/.test(location.hash)) { linkError = new URLSearchParams(location.hash.slice(1)).get("error_description") || "That link is not valid."; history.replaceState(null, "", location.pathname + "#/signin"); }
const ROUTES = []; // [regex, keys, loader, guard]
export function route(pattern, loader, guard = "") {
  const keys = []; const re = new RegExp("^" + pattern.replace(/:([a-z]+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "/?$");
  ROUTES.push({ re, keys, loader, guard });
}
const here = () => { const raw = location.hash.slice(1) || "/"; const [path, qs = ""] = raw.split("?"); return { path: decodeURI(path), query: Object.fromEntries(new URLSearchParams(qs)) }; };

// Signed in: the site behaves like an app (menu frame, no public header or footer). Signed out: the public header and footer.
function frame(path) {
  const app = !!state.me;
  document.body.classList.toggle("is-app", app);
  $("#header").innerHTML = app ? "" : header(path); $("#footer").innerHTML = app ? "" : footer();
  $("#appnav-host").innerHTML = app ? appNav(path) : "";
}
let token = 0, cleanup = null;
async function render() {
  const my = ++token;
  if (cleanup) { cleanup(); cleanup = null; }
  const { path, query } = here();
  frame(path);
  const main = $("#main");
  let match = null;
  for (const r of ROUTES) { const m = r.re.exec(path); if (m) { match = { r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) }; break; } }
  if (!match) { main.innerHTML = notFound(); document.title = `Not found | ${SITE_NAME}`; return; }
  const { r, params } = match;
  if (r.guard === "seller" && state.me && state.me.role !== "seller") await loadMe(); // the role changes when a store is created
  const me = state.me;
  const guestOk = !me && state.guest && /^\/(pay\/[^/]+|tickets)$/.test(path); // a ticket buyer without an account may pay and see their tickets
  if (r.guard && !me && !guestOk) return nav2(`/signin?next=${encodeURIComponent(path)}`);
  if (r.guard === "seller" && me.role !== "seller") return nav2("/sell");
  if (r.guard === "admin" && !me.is_admin) { main.innerHTML = notFound(); return; }
  // Administrators oversee the site: they have no account area, no store and no "become a seller".
  if (me && !me.is_admin && path === "/") return nav2(me.role === "seller" ? "/seller" : "/account"); // signed in: open the app, not the landing page
  if (me && me.is_admin && (path === "/" || /^\/(account|sell|seller|tickets)(\/|$)/.test(path))) return nav2("/manage");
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
// the phone menu closes when you tap outside it, tap a link in it, or change page
const closeNav = () => { const n = $("[data-nav]"), t = $("[data-nav-toggle]"); if (n && n.classList.contains("is-open")) { n.classList.remove("is-open"); if (t) t.setAttribute("aria-expanded", "false"); } };
document.addEventListener("click", (e) => { const n = $("[data-nav]"); if (!n || !n.classList.contains("is-open")) return; if (e.target.closest("[data-nav-toggle]")) return; if (!n.contains(e.target) || e.target.closest("a")) closeNav(); });
window.addEventListener("hashchange", closeNav);
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeNav(); });
on(document, "click", "[data-nav-toggle]", (e, b) => { const n = $("[data-nav]"); const open = n.classList.toggle("is-open"); b.setAttribute("aria-expanded", String(open)); });
on(document, "click", "[data-signout]", async () => { await signOut(); toast("You are signed out.", "success"); nav("/"); render(); });
try { if (localStorage.getItem("navCollapsed") === "1") document.body.classList.add("nav-collapsed"); } catch (e) {}
on(document, "click", "[data-side-toggle]", () => { const c = document.body.classList.toggle("nav-collapsed"); try { localStorage.setItem("navCollapsed", c ? "1" : "0"); } catch (e) {} });
on(document, "click", "[data-fav]", async (e, b) => {
  if (!state.me) { nav(`/signin?next=${encodeURIComponent(location.hash.slice(1) || "/")}`); return; }
  try { const r = await rpc("api_toggle_saved", { p_product: b.dataset.fav }); b.setAttribute("aria-pressed", String(r.saved)); b.querySelector("span").textContent = r.saved ? "Saved to favourites" : "Add to favourites"; }
  catch (x) { toast(x.message, "error"); } });
on(document, "click", "[data-menu-open]", () => document.body.classList.add("menu-open"));
on(document, "click", "[data-menu-close]", () => document.body.classList.remove("menu-open"));
on(document, "click", "[data-retry]", () => render());
document.addEventListener("submit", (e) => { const f = e.target.closest("[data-search]"); if (f) { e.preventDefault(); nav("/marketplace?q=" + encodeURIComponent(new FormData(f).get("q") || "")); } });
document.addEventListener("click", (e) => { if (!e.target.closest(".account-menu")) document.querySelectorAll(".account-menu[open]").forEach((d) => d.removeAttribute("open")); if (e.target.closest(".nav a")) $("[data-nav]")?.classList.remove("is-open"); if (e.target.closest(".appnav a")) document.body.classList.remove("menu-open"); });
document.addEventListener("campus:me", () => { frame(here().path); });

window.addEventListener("hashchange", () => { if (ready) render(); });

// Keep the menu badges honest: re-check every 30 seconds and whenever the tab comes back into view.
let counting = false;
async function refreshCounts() {
  if (counting || !ready || !state.me || document.hidden) return;
  counting = true;
  try {
    const a = state.me, before = `${a.unread_messages}/${a.unread_notifications}`;
    await loadMe();
    const b = state.me;
    if (b && `${b.unread_messages}/${b.unread_notifications}` !== before) {
      if (here().path === "/account/notifications") render(); else frame(here().path);
    }
  } catch (e) {} finally { counting = false; }
}
setInterval(refreshCounts, 30000);
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshCounts(); });
window.addEventListener("focus", refreshCounts);

const pages = await Promise.all([import("./pages/public.js"), import("./pages/auth.js"), import("./pages/buyer.js"), import("./pages/seller.js"), import("./pages/admin.js"), import("./pages/events.js")]);
pages.forEach((p) => p.register(route));

// Returning from an email link (verify email, reset password) or from a failed sign-in: tidy the address bar first.
const url = new URL(location.href);
const hadCode = url.searchParams.has("code"), urlError = url.searchParams.get("error_description");
if (hadCode || urlError) { history.replaceState(null, "", url.pathname + (location.hash || "")); }
// Start fetching the public lists now, while the rest of the app is still loading.
if (["", "/", "/marketplace"].includes(here().path)) { rpc("api_categories").catch(() => {}); rpc(here().path === "/marketplace" ? "api_trending" : "api_home").catch(() => {}); }
await loadMe();
if (state.me && hadCode) {
  let recovering = false, next = "";
  try { recovering = !!sessionStorage.getItem("campus.recovery"); sessionStorage.removeItem("campus.recovery"); next = sessionStorage.getItem("campus.next") || ""; sessionStorage.removeItem("campus.next"); } catch { /* ignore */ }
  if (recovering) location.hash = "#/reset-password"; else if (next) location.hash = "#" + next;
}
ready = true;
await render();
if (linkError || urlError) toast(/expired|invalid|used/i.test(linkError || urlError) ? "That link has expired or was already used. Request a new one." : "Sign-in did not finish. Please try again.", "error");
// keep the red dot on messages fresh
setInterval(async () => { if (state.me && !document.hidden) { try { const { rpc } = await import("./api.js"); state.me = await rpc("api_me"); frame(here().path); } catch { /* offline */ } } }, 60000);
