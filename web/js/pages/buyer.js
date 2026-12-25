import { setTitle } from "../ui.js";
// Signed-in buyer pages: account, orders, messages, saved, recent, notifications, profile.
import { rpc, state, toast, on, busy, formData, nav, confirmDialog, money, dateTime, badge, html, icon, empty, alertBox, shell, table, card, timeline, orderFacts, conversationPage, inboxPage } from "./shared.js";
import { loadMe, imgUrl, uploadPicture } from "../api.js";
import { productCard, thumb } from "../components.js";
import { initials } from "../ui.js";
import { recentIds } from "./public.js";

const ITEMS = [["/account", "Overview", "layout-dashboard"], ["/account/orders", "My orders", "package"], ["/account/messages", "Messages", "messages-square"],
  ["/account/saved", "Saved", "heart"], ["/account/recent", "Recently viewed", "clock"], ["/account/notifications", "Notifications", "bell"], ["/account/profile", "Profile", "user"]];
const page = (main, title, sub, cur, body) => { setTitle(title); main.innerHTML = shell(title, sub, ITEMS, cur, body, "My account"); };

const orderRows = (orders, base) => orders.map((o) => html`<tr><td><a href="#${base}/${o.number}">${o.number}</a></td><td>${o.product_title}</td><td>${o.role === "seller" ? o.buyer.name : o.store.name}</td><td>${o.quantity}</td><td>${money(o.total)}</td><td>${badge(o.status)}</td><td>${dateTime(o.created_at)}</td></tr>`);
export const orderTable = (orders, base) => table(["Order", "Item", orders[0]?.role === "seller" ? "Buyer" : "Store", "Qty", "Total", "Status", "Placed"], orderRows(orders, base));

async function overview({ main }) {
  const me = state.me, [orders, saved] = await Promise.all([rpc("api_my_orders"), rpc("api_saved")]);
  page(main, `Hello, ${(me.full_name || "there").split(" ")[0]}`, "Your orders, messages and saved items in one place.", "/account", html`
    <div class="stats"><div class="stat"><strong>${orders.length}</strong><span>Orders</span></div><div class="stat"><strong>${orders.filter((o) => ["pending", "accepted", "ready"].includes(o.status)).length}</strong><span>In progress</span></div>
    <div class="stat"><strong>${saved.length}</strong><span>Saved</span></div><div class="stat"><strong>${me.unread_messages}</strong><span>Unread messages</span></div></div>
    ${card("Recent orders", orders.length ? html`${orderTable(orders.slice(0, 5), "/account/orders")}<a href="#/account/orders">All orders</a>` : empty("package", "No orders yet", "When you order something it will show up here.", html`<a class="btn" href="#/marketplace">Browse the marketplace</a>`))}
    ${me.role !== "seller" ? html`<div class="cta-card"><div><h2>Want to sell?</h2><p>Open a store for ${money(500)} and list your products.</p></div><a class="btn" href="#/sell">Become a seller</a></div>` : ""}`);
}

async function orders({ main }) {
  const list = await rpc("api_my_orders");
  page(main, "My orders", "Placing an order sends a request to the seller. You pay the seller directly at handover.", "/account/orders",
    list.length ? orderTable(list, "/account/orders") : empty("package", "No orders yet", "Find something you like and place an order.", html`<a class="btn" href="#/marketplace">Browse the marketplace</a>`));
}

async function order({ main, params, reload }) {
  const o = await rpc("api_order", { p_number: params.number });
  if (!o) { main.innerHTML = html`<div class="container page"><h1>Order not found</h1><a class="btn" href="#/account/orders">My orders</a></div>`; return; }
  page(main, `Order ${o.number}`, `From ${o.store.name}`, "/account/orders", html`${card("Details", orderFacts(o))}${card("Progress", timeline(o))}
    <div class="cluster"><a class="btn" href="#/account/messages/${o.number}">${icon("messages-square", 16)} Message the seller</a>
    ${["pending", "accepted"].includes(o.status) ? html`<button class="btn btn--secondary" data-cancel>Cancel order</button>` : ""}</div>`);
  on(main, "click", "[data-cancel]", async () => {
    if (!(await confirmDialog({ title: "Cancel this order?", body: "The seller will be told and the item goes back into stock.", confirm: "Cancel order", danger: true }))) return;
    try { await rpc("api_cancel_order", { p_number: o.number }); toast("Order cancelled.", "success"); reload(); } catch (x) { toast(x.message, "error"); }
  });
}

async function saved({ main }) {
  const list = await rpc("api_saved");
  page(main, "Saved", "Listings you saved for later.", "/account/saved", list.length ? html`<div class="product-grid">${list.map((p) => productCard(p))}</div>` : empty("heart", "Nothing saved yet", "Tap Save on a listing to keep it here."));
}
async function recent({ main }) {
  const ids = recentIds(), list = ids.length ? await rpc("api_products_by_ids", { p_ids: ids }) : [];
  list.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  page(main, "Recently viewed", "Kept on this device only.", "/account/recent", list.length ? html`<div class="product-grid">${list.map((p) => productCard(p))}</div>` : empty("clock", "Nothing viewed yet", "Listings you open will appear here."));
}

async function notifications({ main }) {
  const list = await rpc("api_notifications");
  page(main, "Notifications", "", "/account/notifications", list.length ? html`<div class="stack">${list.map((n) => html`<a class="inbox-row ${n.read_at ? "" : "inbox-row--unread"}" href="${n.link || "#/account"}"><span><strong>${n.title}</strong><br><span class="muted">${n.body}</span></span><span class="muted">${dateTime(n.created_at)}</span></a>`)}</div>`
    : empty("bell", "No notifications", "Order updates and messages show up here."));
  // Mark everything read (retry once), then refresh the numbers on the menu. Done whenever the badge shows a number, even if the list looks read.
  if (list.some((n) => !n.read_at) || Number(state.me?.unread_notifications) > 0) {
    let done = false;
    for (let i = 0; i < 2 && !done; i++) { try { await rpc("api_read_notifications"); done = true; } catch (e) { await new Promise((r) => setTimeout(r, 500)); } }
    try { await loadMe(); document.dispatchEvent(new Event("campus:me")); } catch (e) {}
  }
}

async function profile({ main }) {
  const me = state.me; let avatar = me.avatar_id || null, cleared = false;
  const frame = () => (avatar ? html`<img class="avatar avatar--xl" src="${imgUrl(avatar, true)}" alt="Your profile picture">` : cleared || !me.avatar_url ? html`<span class="avatar avatar--xl avatar--initials">${initials(me.full_name || me.email)}</span>` : html`<img class="avatar avatar--xl" src="${me.avatar_url}" alt="" referrerpolicy="no-referrer">`);
  setTitle("Profile");
  main.innerHTML = shell("Profile", "Your name, phone number and picture.", [], "", html`
    ${card("", html`<form id="profile-form" class="stack" novalidate>
      <div class="cluster" style="gap:1rem"><span id="avatar-box">${frame()}</span><div class="stack" style="gap:.35rem"><label class="btn btn--secondary btn--sm" for="avatar-file">${icon("upload", 16)} Choose a picture</label>
        <input id="avatar-file" type="file" accept="image/*" class="visually-hidden"><button class="btn btn--ghost btn--sm" type="button" data-avatar-clear>Remove picture</button><span class="help" id="avatar-help"></span></div></div>
      <div class="field"><label class="label" for="name">Username</label><input class="input" id="name" name="name" value="${me.full_name}" maxlength="80" required autocomplete="name"></div>
      <div class="field"><label class="label" for="email">Email</label><input class="input" id="email" value="${me.email}" disabled></div>
      <div class="field"><label class="label" for="whatsapp">Phone number</label><input class="input" id="whatsapp" name="whatsapp" type="tel" inputmode="tel" value="${me.whatsapp ? "0" + me.whatsapp.slice(3) : ""}" placeholder="0990063000" maxlength="20" autocomplete="tel"><p class="help" style="margin:0">Only our team can see this number.</p></div>
      <div id="p-error"></div><button class="btn" type="submit">Save changes</button></form>`)}
    ${card("About Campus Marketplace", html`<nav class="stack" style="gap:.25rem" aria-label="Legal"><a class="legal-link" href="#/terms">${icon("file-text", 16)} Terms of Use</a><a class="legal-link" href="#/privacy">${icon("lock", 16)} Privacy Policy</a><a class="legal-link" href="#/refunds">${icon("receipt", 16)} Refund Policy</a></nav>`)}
    ${card("", html`<button class="btn btn--secondary" type="button" data-signout>${icon("log-out", 16)} Sign out</button>`)}`, "Settings");
  const f = main.querySelector("#profile-form"), box = main.querySelector("#avatar-box"), help = main.querySelector("#avatar-help");
  main.querySelector("#avatar-file").addEventListener("change", async (e) => { const file = e.target.files[0]; if (!file) return; help.textContent = "Uploading...";
    try { avatar = await uploadPicture(file); cleared = false; box.innerHTML = frame().toString(); help.textContent = "Picture ready. Choose Save changes."; } catch (x) { help.textContent = x.message; } });
  on(main, "click", "[data-avatar-clear]", () => { avatar = null; cleared = true; box.innerHTML = frame().toString(); help.textContent = "Picture removed. Choose Save changes."; });
  f.addEventListener("submit", async (e) => { e.preventDefault(); const d = formData(f);
    try { await busy(f.querySelector("button[type=submit]"), () => rpc("api_update_profile", { p_name: d.name, p_whatsapp: d.whatsapp ? d.whatsapp : null, p_avatar: avatar && avatar !== me.avatar_id ? avatar : null, p_clear_avatar: cleared })); await loadMe(); document.dispatchEvent(new Event("campus:me")); toast("Profile saved.", "success"); }
    catch (x) { main.querySelector("#p-error").innerHTML = alertBox("error", "circle-alert", x.message); } });
}

export function register(route) {
  route("/account", overview, "auth"); route("/account/orders", orders, "auth"); route("/account/orders/:number", order, "auth");
  route("/messages", inboxPage, "auth"); route("/messages/:ref", conversationPage, "auth");
  route("/account/messages", inboxPage, "auth"); route("/account/messages/:number", conversationPage, "auth");
  route("/profile", profile, "auth");
  route("/account/saved", saved, "auth"); route("/account/recent", recent, "auth"); route("/account/notifications", notifications, "auth"); route("/account/profile", profile, "auth");
}
