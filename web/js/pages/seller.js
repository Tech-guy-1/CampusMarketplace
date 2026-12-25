import { setTitle } from "../ui.js";
// Seller dashboard. Everything here needs an active (paid) store, except the overview which explains a pending store.
import { rpc, state, toast, on, busy, formData, nav, confirmDialog, money, date, dateTime, badge, label, html, raw, icon, empty, alertBox, shell, table, card, timeline, orderFacts, conversationPage, inboxPage } from "./shared.js";
import { uploadPicture, imgUrl, loadMe } from "../api.js";
import { CONDITIONS } from "../ui.js";
import { orderTable } from "./buyer.js";
import { thumb, storeMark, verifiedBadge } from "../components.js";

const ITEMS = [["/seller", "Overview", "layout-dashboard"], ["/seller/products", "Products", "package"], ["/seller/orders", "Orders", "clipboard-list"], ["/seller/messages", "Messages", "messages-square"],
  ["/seller/boosts", "Boosts", "rocket"], ["/seller/stats", "Statistics", "chart-column"], ["/seller/store", "Store settings", "settings"]];
const page = (main, title, sub, cur, body) => { setTitle(title); main.innerHTML = shell(title, sub, ITEMS, cur, body, "Seller dashboard"); };

/** Shows a prompt instead of the page when the store is not paid for yet. Returns the store when active. */
export async function activeStore(main) {
  const s = await rpc("api_my_store");
  if (!s) { nav("/sell"); return null; }
  if (s.status === "active") return s;
  const ref = s.registration_payment?.reference;
  page(main, s.name, "", "/seller", s.status === "pending_payment"
    ? html`${alertBox("warning", "clock", html`<strong>Your store is not live yet.</strong> It goes live, with a verified badge, when the ${money(500)} registration fee is confirmed by our payment provider. Clicking a button does not activate it.`)}
      ${ref ? html`<a class="btn" href="#/pay/${ref}">Continue to payment</a>` : html`<button class="btn" data-retry>Start the payment</button>`}`
    : alertBox("error", "circle-alert", html`Your store is ${s.status}. Contact support at the address in our Terms if you think this is a mistake.`));
  on(main, "click", "[data-retry]", async () => { try { const r = await rpc("api_retry_registration_payment"); nav(`/pay/${r.payment}`); } catch (x) { toast(x.message, "error"); } });
  return null;
}

async function overview({ main }) {
  const s = await activeStore(main); if (!s) return;
  const [st, orders, evs] = await Promise.all([rpc("api_seller_stats"), rpc("api_seller_orders"), rpc("api_my_events").catch(() => [])]);
  const open = orders.filter((o) => ["pending", "accepted", "ready"].includes(o.status));
  page(main, s.name, "Your store at a glance.", "/seller", html`
    <div class="stats"><div class="stat"><strong>${st.products.active}</strong><span>Live products</span></div><div class="stat"><strong>${open.length}</strong><span>Open orders</span></div>
      <div class="stat"><strong>${st.views}</strong><span>Views</span></div></div>
    ${card("Orders to deal with", open.length ? orderTable(open.slice(0, 8), "/seller/orders") : empty("clipboard-list", "No open orders", "New orders will appear here."))}
    ${evs.length ? card("Your event tickets", html`<div class="stack">${evs.slice(0, 5).map((e) => html`<a class="inbox-row" href="#/seller/events/${e.id}"><span><strong>${e.title}</strong> ${badge(e.status)}<br><span class="muted">${dateTime(e.starts_at)}</span></span><span>${e.sold} of ${e.capacity} sold</span></a>`)}</div>`) : ""}
    <div class="cluster"><a class="btn" href="#/seller/products/new">${icon("plus", 16)} Add a product</a>${evs.length ? html`<a class="btn btn--secondary" href="#/seller/scan">${icon("scan-line", 16)} Scan tickets</a>` : ""}<a class="btn btn--secondary" href="#/store/${s.slug}">View my public store</a></div>`);
}

async function products({ main, reload }) {
  const s = await activeStore(main); if (!s) return;
  const list = await rpc("api_my_products");
  page(main, "Products", "Draft products are only visible to you.", "/seller/products", html`<div><a class="btn" href="#/seller/products/new">${icon("plus", 16)} Add a product</a></div>
    ${list.length ? table(["", "Product", "Price", "Stock", "Status", "Views", ""], list.map((p) => html`<tr><td><span class="thumb" style="width:3rem;height:3rem;display:block">${thumb({ ...p, category: null })}</span></td>
      <td><a href="#/product/${p.slug}">${p.title}</a>${p.boost ? html` <span class="badge badge--brand">Boosted</span>` : ""}</td><td>${money(p.price)}</td><td>${p.stock}</td><td>${badge(p.status)}</td><td>${p.views}</td>
      <td><div class="cluster"><a class="btn btn--secondary btn--sm" href="#/seller/products/${p.id}/edit">Edit</a>
      ${p.status === "active" ? html`<button class="btn btn--ghost btn--sm" data-status="unavailable" data-id="${p.id}">Unpublish</button>` : p.status !== "suspended" ? html`<button class="btn btn--ghost btn--sm" data-status="active" data-id="${p.id}">Publish</button>` : ""}
      <button class="btn btn--ghost btn--sm" data-delete="${p.id}" data-title="${p.title}">Delete</button></div></td></tr>`))
    : empty("package", "No products yet", "Add your first product to start selling.", html`<a class="btn" href="#/seller/products/new">Add a product</a>`)}`);
  on(main, "click", "[data-status]", async (e, b) => { try { await rpc("api_set_product_status", { p_id: b.dataset.id, p_status: b.dataset.status }); toast("Updated.", "success"); reload(); } catch (x) { toast(x.message, "error"); } });
  on(main, "click", "[data-delete]", async (e, b) => { if (!(await confirmDialog({ title: `Delete "${b.dataset.title}"?`, body: "It will disappear from the marketplace. Past orders keep their details.", confirm: "Delete", danger: true }))) return;
    try { await rpc("api_delete_product", { p_id: b.dataset.delete }); toast("Deleted.", "success"); reload(); } catch (x) { toast(x.message, "error"); } });
}

async function productForm({ main, params }) {
  const s = await activeStore(main); if (!s) return;
  const id = params.id, [cats, p] = await Promise.all([rpc("api_categories"), id ? rpc("api_my_product", { p_id: id }) : null]);
  if (id && !p) { page(main, "Product not found", "", "/seller/products", html`<a class="btn" href="#/seller/products">Back</a>`); return; }
  const v = p || { title: "", description: "", price: "", category_id: "", condition: "good", stock: 1, status: "active", images: [] };
  const sel = (a, b) => raw(String(a) === String(b) ? "selected" : "");
  page(main, p ? "Edit product" : "Add a product", p?.status === "suspended" ? "Suspended by the platform: it cannot be edited." : "", "/seller/products", html`<form class="card stack" id="product-form" novalidate>
    <div class="field"><label class="label" for="title">Title</label><input class="input" id="title" name="title" value="${v.title}" maxlength="120" required></div>
    ${p ? "" : html`<div class="field"><span class="label">Pictures <span class="optional">up to 6, first is the cover</span></span>
      <p class="muted" style="margin:0 0 .5rem">Pictures are kept at their original size and shape. Please do not upload pictures of people.</p>
      <div class="image-row" id="new-images"></div>
      <label class="btn btn--secondary btn--sm" for="new-pic" style="width:fit-content">${icon("image-plus", 14)} Choose pictures</label><input id="new-pic" type="file" accept="image/png,image/jpeg,image/webp" multiple class="visually-hidden"></div>`}
    <div class="field"><label class="label" for="description">Description</label><textarea class="textarea" id="description" name="description" rows="5" maxlength="4000">${v.description}</textarea></div>
    <div class="grid-2"><div class="field"><label class="label" for="category">Category</label><select class="input" id="category" name="category" required><option value="">Choose...</option>${cats.map((c) => html`<option value="${c.id}" ${sel(v.category_id, c.id)}>${c.name}</option>`)}</select></div><div class="field"><label class="label" for="condition">Condition</label><select class="input" id="condition" name="condition">${Object.entries(CONDITIONS).map(([k, l]) => html`<option value="${k}" ${sel(v.condition, k)}>${l}</option>`)}</select></div></div>
    <div class="grid-2"><div class="field"><label class="label" for="price">Price (MK)</label><input class="input" id="price" name="price" type="number" min="1" step="1" inputmode="numeric" value="${v.price}" required></div><div class="field"><label class="label" for="stock">Stock</label><input class="input" id="stock" name="stock" type="number" min="0" step="1" value="${v.stock}" required></div></div>
    <div class="field"><label class="label" for="status">Visibility</label><select class="input" id="status" name="status"><option value="active" ${sel(v.status, "active")}>Published</option><option value="draft" ${sel(v.status, "draft")}>Draft (only you)</option><option value="unavailable" ${sel(v.status, "unavailable")}>Unavailable</option></select></div>
    <fieldset class="field"><legend class="label">Delivery</legend><div class="opt-row"><label class="opt"><input type="radio" name="delivery" value="pickup" ${raw((v.delivery || "pickup") === "pickup" ? "checked" : "")}><span>${icon("map-pin", 16)} Self pickup</span></label><label class="opt"><input type="radio" name="delivery" value="free" ${raw(v.delivery === "free" ? "checked" : "")}><span>${icon("truck", 16)} Free delivery</span></label></div><span class="help">Buyers see this on your product card.</span></fieldset>
    <div id="form-error"></div><div class="cluster"><button class="btn" type="submit">${p ? "Save changes" : "Save"}</button><a class="btn btn--secondary" href="#/seller/products">Cancel</a></div></form>
  ${p ? card("Pictures", html`<p class="muted" style="margin:0">Up to 6. The first picture is the cover. Pictures are kept at their original size and shape.</p>
    <div class="image-row" id="images">${p.images.map((im, i) => html`<div class="image-tile"><img src="${imgUrl(im.image, true)}" alt="Picture ${i + 1}" width="96" height="96">
      <div class="cluster">${i > 0 ? html`<button class="btn btn--ghost btn--sm" data-cover="${im.id}">Make cover</button>` : html`<span class="badge">Cover</span>`}<button class="btn btn--ghost btn--sm" data-remove="${im.id}">Remove</button></div></div>`)}</div>
    ${p.images.length < 6 ? html`<div class="field"><label class="btn btn--secondary btn--sm" for="pic" style="width:fit-content">${icon("image-plus", 14)} Add pictures</label><input id="pic" type="file" accept="image/png,image/jpeg,image/webp" multiple class="visually-hidden"></div>` : ""}<div id="pic-error"></div>`) : ""}`);
  const form = main.querySelector("#product-form");
  // New product: choose pictures right here and see them before saving.
  let chosen = [];
  const newPic = main.querySelector("#new-pic"), tiles = main.querySelector("#new-images");
  const drawChosen = () => { if (!tiles) return;
    tiles.innerHTML = chosen.map((c, i) => `<div class="image-tile"><img src="${c.url}" alt="Picture ${i + 1}" width="96" height="96"><div class="cluster">${i === 0 ? '<span class="badge">Cover</span>' : `<button type="button" class="btn btn--ghost btn--sm" data-first="${i}">Make cover</button>`}<button type="button" class="btn btn--ghost btn--sm" data-drop="${i}">Remove</button></div></div>`).join(""); };
  if (newPic) {
    newPic.addEventListener("change", () => { for (const f of [...newPic.files]) if (chosen.length < 6) chosen.push({ file: f, url: URL.createObjectURL(f) }); newPic.value = ""; drawChosen(); });
    on(main, "click", "[data-drop]", (e, b) => { const [c] = chosen.splice(Number(b.dataset.drop), 1); URL.revokeObjectURL(c.url); drawChosen(); });
    on(main, "click", "[data-first]", (e, b) => { const [c] = chosen.splice(Number(b.dataset.first), 1); chosen.unshift(c); drawChosen(); });
  }
  form.addEventListener("submit", async (e) => { e.preventDefault(); const d = formData(form);
    try { const r = await busy(form.querySelector("button[type=submit]"), () => rpc("api_save_product", { p_id: id || null, p_title: d.title, p_description: d.description, p_price: Number(d.price), p_category: Number(d.category), p_condition: d.condition, p_stock: Number(d.stock), p_status: d.status }));
      try { await rpc("api_set_delivery", { p_id: r.id || id, p_delivery: d.delivery || "pickup" }); } catch (x) { toast("Saved, but the delivery choice was not: " + x.message, "error"); }
      if (!id && chosen.length) {
        try { for (const c of chosen) { const im = await busy(form.querySelector("button[type=submit]"), () => uploadPicture(c.file)); await rpc("api_add_product_image", { p_product: r.id, p_image: im }); } }
        catch (x) { toast("Saved, but a picture did not upload: " + x.message, "error"); nav(`/seller/products/${r.id}/edit`); return; }
      }
      toast("Saved.", "success"); nav("/seller/products"); } catch (x) { main.querySelector("#form-error").innerHTML = alertBox("error", "circle-alert", x.message); } });
  const again = () => nav(`/seller/products/${id}/edit?t=${Date.now()}`);
  const pic = main.querySelector("#pic");
  if (pic) pic.addEventListener("change", async () => { const files = [...pic.files].slice(0, 6 - p.images.length); const err = main.querySelector("#pic-error"); err.innerHTML = alertBox("info", "upload", "Uploading...").toString();
    try { for (const f of files) { const im = await uploadPicture(f); await rpc("api_add_product_image", { p_product: id, p_image: im }); } again(); } catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); if (files.length) setTimeout(again, 2500); } });
  on(main, "click", "[data-cover]", async (e, b) => { try { await rpc("api_set_cover", { p_row: Number(b.dataset.cover) }); again(); } catch (x) { toast(x.message, "error"); } });
  on(main, "click", "[data-remove]", async (e, b) => { try { await rpc("api_remove_product_image", { p_row: Number(b.dataset.remove) }); again(); } catch (x) { toast(x.message, "error"); } });
}

async function orders({ main }) {
  const s = await activeStore(main); if (!s) return;
  const list = await rpc("api_seller_orders");
  page(main, "Orders", "Accept, prepare and hand over what buyers request. Buyers pay you directly at handover.", "/seller/orders", list.length ? orderTable(list, "/seller/orders") : empty("clipboard-list", "No orders yet", "Orders from buyers will appear here."));
}

async function order({ main, params, reload }) {
  const s = await activeStore(main); if (!s) return;
  const o = await rpc("api_order", { p_number: params.number });
  if (!o || o.role !== "seller") { page(main, "Order not found", "", "/seller/orders", html`<a class="btn" href="#/seller/orders">Back</a>`); return; }
  const next = { pending: [["accepted", "Accept order"]], accepted: [["ready", "Mark ready for handover"]], ready: [["completed", "Mark completed"]] }[o.status] || [];
  page(main, `Order ${o.number}`, `Buyer: ${o.buyer.name}`, "/seller/orders", html`${card("Details", orderFacts(o))}${card("Progress", timeline(o))}
    <div class="cluster">${next.map(([to, l]) => html`<button class="btn" data-to="${to}">${l}</button>`)}${o.status === "pending" ? html`<button class="btn btn--secondary" data-to="rejected">Reject</button>` : ""}<a class="btn btn--secondary" href="#/seller/messages/${o.number}">${icon("messages-square", 16)} Message the buyer</a></div>`);
  on(main, "click", "[data-to]", async (e, b) => { const to = b.dataset.to; let reason = "";
    if (to === "rejected") { reason = await confirmDialog({ title: "Reject this order?", body: "Tell the buyer why. The item goes back into stock.", confirm: "Reject order", danger: true, reason: true }); if (!reason) return; }
    try { await rpc("api_order_status", { p_number: o.number, p_to: to, p_reason: reason }); toast("Order updated.", "success"); reload(); } catch (x) { toast(x.message, "error"); } });
}

async function boosts({ main, reload }) {
  const s = await activeStore(main); if (!s) return;
  const b = await rpc("api_boosts");
  page(main, "Boosts", `A boost puts one product in Trending now at the top of the marketplace for ${b.days} days. Only 20 products can be trending at once; extra boosts wait for a free slot and start by themselves. It costs ${money(b.fee)}, and starts only after the payment is confirmed.`, "/seller/boosts", html`
    ${card("Boost a product", b.eligible.length ? html`<form id="boost-form" class="cluster"><label class="visually-hidden" for="bp">Product</label><select class="input" id="bp" name="p" style="max-width:22rem">${b.eligible.map((p) => html`<option value="${p.id}">${p.title}</option>`)}</select><button class="btn" type="submit">Continue to payment</button></form>` : html`<p class="muted" style="margin:0">No eligible products. Publish a product that does not already have a boost.</p>`)}
    ${card("Your boosts", b.boosts.length ? table(["Product", "Status", "Ends", "Payment", ""], b.boosts.map((x) => html`<tr><td>${x.product_title}</td><td>${badge(x.status)}</td><td>${x.status === "active" ? date(x.expires_at) : x.status === "queued" ? "Waiting for a free slot" : ""}</td><td>${x.payment ? badge(x.payment.status) : ""}</td>
      <td>${x.status === "pending" ? html`<a class="btn btn--secondary btn--sm" href="#/pay/${x.payment.reference}">Pay</a> <button class="btn btn--ghost btn--sm" data-cancel="${x.id}">Cancel</button>` : ""}</td></tr>`)) : html`<p class="muted" style="margin:0">No boosts yet.</p>`)}`);
  const f = main.querySelector("#boost-form");
  if (f) f.addEventListener("submit", async (e) => { e.preventDefault(); try { const r = await busy(f.querySelector("button"), () => rpc("api_request_boost", { p_product: f.p.value })); nav(`/pay/${r.payment}`); } catch (x) { toast(x.message, "error"); } });
  on(main, "click", "[data-cancel]", async (e, btn) => { try { await rpc("api_cancel_boost", { p_id: btn.dataset.cancel }); toast("Cancelled.", "success"); reload(); } catch (x) { toast(x.message, "error"); } });
}

async function stats({ main }) {
  const s = await activeStore(main); if (!s) return;
  const st = await rpc("api_seller_stats");
  page(main, "Statistics", "", "/seller/stats", html`<div class="stats"><div class="stat"><strong>${st.products.total}</strong><span>Products</span></div><div class="stat"><strong>${st.views}</strong><span>Total views</span></div></div>
    ${card("Orders by status", Object.keys(st.orders).length ? table(["Status", "Orders"], Object.entries(st.orders).map(([k, n]) => html`<tr><td>${badge(k)}</td><td>${n}</td></tr>`)) : html`<p class="muted" style="margin:0">No orders yet.</p>`)}
    ${card("Most viewed products", st.top.length ? table(["Product", "Views"], st.top.map((t) => html`<tr><td>${t.title}</td><td>${t.views}</td></tr>`)) : html`<p class="muted" style="margin:0">No products yet.</p>`)}`);
}

async function storeSettings({ main }) {
  const s = await activeStore(main); if (!s) return;
  let logo = null, removeLogo = false;
  page(main, "Store settings", "Your store name is fixed. Contact support to change it.", "/seller/store", card("", html`<form id="store-form" class="stack">
    <div class="field"><span class="label">Store name</span><div class="cluster">${storeMark(s.name, s.logo)}<strong>${s.name}${verifiedBadge(s.verified)}</strong></div></div>
    <div class="field"><label class="label" for="description">Description</label><textarea class="textarea" id="description" name="description" rows="3" maxlength="300" required>${s.description}</textarea></div>
    <div class="field"><label class="label" for="location">Where on campus</label><input class="input" id="location" name="location" value="${s.location}" maxlength="80" placeholder="e.g. Main campus H1R20 / City campus"></div>
    <div class="field"><span class="label">Logo</span><input id="logo" type="file" accept="image/png,image/jpeg,image/webp">${s.logo ? html`<label style="display:flex;gap:.5rem"><input type="checkbox" id="rm"> Remove current logo</label>` : ""}</div>
    <div id="s-error"></div><button class="btn" type="submit">Save</button></form>`));
  const f = main.querySelector("#store-form");
  f.addEventListener("submit", async (e) => { e.preventDefault(); const d = formData(f);
    try { await busy(f.querySelector("button"), async () => { const file = f.querySelector("#logo").files[0]; logo = file ? await uploadPicture(file, { side: 400, thumb: 128 }) : null; removeLogo = !!f.querySelector("#rm")?.checked;
      await rpc("api_update_store", { p_description: d.description, p_location: d.location || "", p_logo: logo, p_remove_logo: removeLogo }); });
      await loadMe(); toast("Store updated.", "success"); nav("/seller/store?t=" + Date.now()); } catch (x) { main.querySelector("#s-error").innerHTML = alertBox("error", "circle-alert", x.message); } });
}

export function register(route) {
  route("/seller", overview, "seller"); route("/seller/products", products, "seller"); route("/seller/products/new", productForm, "seller"); route("/seller/products/:id/edit", productForm, "seller");
  route("/seller/orders", orders, "seller"); route("/seller/orders/:number", order, "seller");
  route("/seller/messages", (c) => inboxPage(c, "/seller/messages", ITEMS), "seller"); route("/seller/messages/:number", (c) => conversationPage(c, "/seller/messages", ITEMS), "seller");
  route("/seller/boosts", boosts, "seller"); route("/seller/stats", stats, "seller"); route("/seller/store", storeSettings, "seller");
}
