import { setTitle } from "../ui.js";
// Events and tickets: browse and buy (everyone signed in), create and scan (store owners with an active store).
import { rpc, state, toast, on, busy, formData, nav, confirmDialog, money, dateTime, badge, html, raw, icon, empty, alertBox, shell, table, card, pager } from "./shared.js";
import { imgUrl, uploadPicture } from "../api.js";
import { storeMark, verifiedBadge } from "../components.js";
import { activeStore } from "./seller.js";

export const DESIGNS = { classic: ["Classic teal", "#0f766e"], midnight: ["Midnight", "#1e293b"], forest: ["Forest", "#166534"], sunrise: ["Sunrise", "#b45309"], berry: ["Berry", "#9d174d"] };
const colour = (d) => (DESIGNS[d] || DESIGNS.classic)[1];
const TZ_OFFSET = "+02:00"; // Malawi has no daylight saving
const toIso = (v) => (v ? new Date(v + ":00" + TZ_OFFSET).toISOString() : null);
const toLocal = (iso) => (iso ? new Date(new Date(iso).getTime() + 2 * 3600e3).toISOString().slice(0, 16) : "");
const dashed = (c) => String(c).match(/.{1,4}/g).join("-");

function qrSvg(text, cell = 4) {
  if (typeof qrcode !== "function") return "";
  const q = qrcode(0, "M"); q.addData(text); q.make(); return raw(q.createSvgTag({ cellSize: cell, margin: 0, scalable: true }));
}
export const ticketCard = (t) => html`<article class="ticket" style="--tk:${colour(t.event.design)}">
  <div class="ticket__main"><p class="ticket__store">${t.store}</p><h3 class="ticket__title">${t.event.title}</h3>
    <p class="ticket__line">${icon("calendar", 14)} ${dateTime(t.event.starts_at)}</p><p class="ticket__line">${icon("map-pin", 14)} ${t.event.venue}</p>
    <p class="ticket__type">${t.type}${t.admits > 1 ? ` (admits ${t.admits})` : ""}</p></div>
  <div class="ticket__side">${t.status === "used" ? html`<span class="ticket__used">Used ${dateTime(t.used_at)}</span>` : html`<div class="ticket__qr" role="img" aria-label="QR code for ticket ${dashed(t.code)}">${qrSvg(t.code)}</div>`}
    <p class="ticket__code">${dashed(t.code)}</p></div></article>`;

const eventCard = (e) => html`<a class="event-card" href="#/events/${e.slug}"><div class="event-card__art" style="background:${colour(e.design)}">${e.cover ? html`<img src="${imgUrl(e.cover, true)}" alt="" loading="lazy" decoding="async">` : icon("ticket", 40)}</div>
  <div class="event-card__body"><h3>${e.title}</h3><p class="muted" style="margin:0">${dateTime(e.starts_at)}</p><p class="muted" style="margin:0">${icon("map-pin", 12)} ${e.venue}</p>
  <span class="product-card__store">${e.store.name}${verifiedBadge(e.store.verified)}</span>
  <div class="product-card__foot"><span class="price">${e.from_price != null ? "From " + money(e.from_price) : ""}</span>${Number(e.available) === 0 ? html`<span class="badge badge--danger">Sold out</span>` : ""}</div></div></a>`;

async function list({ main, query }) {
  setTitle("Events");
  const pgn = Math.max(Number(query.page) || 1, 1), r = await rpc("api_events", { p_q: query.q || "", p_page: pgn });
  main.innerHTML = html`<section class="page"><div class="container"><div class="page-header"><p class="eyebrow">Tickets</p><h1>Events</h1><p>Parties, shows and meetups from campus stores. Pay on the spot with mobile money.</p></div>
    <form class="cluster" id="ev-search" role="search"><label class="visually-hidden" for="evq">Search events</label><input class="input" id="evq" name="q" value="${query.q || ""}" placeholder="Search events" style="max-width:18rem"><button class="btn btn--secondary" type="submit">Search</button></form>
    ${r.items.length ? html`<div class="event-grid">${r.items.map(eventCard)}</div>` : empty("calendar", "No upcoming events", query.q ? "Nothing matches your search." : "When a store publishes an event it appears here.")}
    ${pager(pgn, Math.max(Math.ceil(r.total / 12), 1), r.total, "event")}</div></section>`;
  main.querySelector("#ev-search").addEventListener("submit", (e) => { e.preventDefault(); nav("/events?q=" + encodeURIComponent(new FormData(e.target).get("q") || "")); });
  on(main, "click", "[data-page]", (e, b) => nav(`/events?q=${encodeURIComponent(query.q || "")}&page=${b.dataset.page}`));
}

async function detail({ main, params }) {
  const e = await rpc("api_event", { p_slug: params.slug });
  if (!e) { main.innerHTML = html`<div class="container page"><h1>Event not found</h1><p class="muted">It may have been removed or is no longer on sale.</p><a class="btn" href="#/events">All events</a></div>`; return; }
  setTitle(e.title); const me = state.me, onSale = e.status === "published" && !e.ended;
  const buyable = onSale && !e.is_owner && !(me && me.is_admin);
  main.innerHTML = html`<section class="page"><div class="container"><nav class="breadcrumbs" aria-label="Breadcrumb"><a href="#/events">Events</a>${icon("chevron-right", 14)}<span aria-current="page">${e.title}</span></nav>
  <div class="detail"><div class="stack"><div class="event-hero" style="background:${colour(e.design)}">${e.cover ? html`<img src="${imgUrl(e.cover)}" alt="${e.title}" fetchpriority="high" decoding="async">` : icon("ticket", 56)}</div>
      <div><h1 style="margin:0 0 .5rem">${e.title}</h1><div class="cluster"><span class="badge">${icon("calendar", 12)} ${dateTime(e.starts_at)}${e.ends_at ? " to " + dateTime(e.ends_at) : ""}</span><span class="badge">${icon("map-pin", 12)} ${e.venue}</span>${e.status !== "published" ? badge(e.status) : ""}${e.ended ? html`<span class="badge">Ended</span>` : ""}</div></div>
      ${e.description ? html`<p style="white-space:pre-line">${e.description}</p>` : ""}
      <a class="cluster store-chip" href="#/store/${e.store.slug}">${storeMark(e.store.name, e.store.logo)}<strong>${e.store.name}</strong>${verifiedBadge(e.store.verified)}</a></div>
    <div class="detail__info"><h2 class="card__title" style="margin:0">Tickets</h2>
      ${e.types.map((t) => html`<form class="card stack ticket-type" data-type="${t.id}"><div style="display:flex;justify-content:space-between;gap:1rem"><div><strong>${t.name}</strong>${t.admits > 1 ? html`<br><span class="muted">Admits ${t.admits} people</span>` : ""}</div><span class="price">${money(t.price)}</span></div>
        ${!buyable ? "" : Number(t.available) === 0 ? html`<span class="badge badge--danger" style="width:fit-content">Sold out</span>`
          : html`<div class="cluster"><label class="visually-hidden" for="q-${t.id}">Quantity</label><select class="input" id="q-${t.id}" name="qty" style="max-width:6rem">${Array.from({ length: Math.min(10, Number(t.available)) }, (_, i) => html`<option>${i + 1}</option>`)}</select>
            <button class="btn" type="submit">${icon("ticket", 16)} Buy</button>${Number(t.available) <= 10 ? html`<span class="muted">${t.available} left</span>` : ""}</div>`}</form>`)}
      ${e.is_owner ? html`<p class="help" style="margin:0">This is your event. <a href="#/seller/events/${e.id}">Manage it</a>.</p>` : me && me.is_admin ? html`<p class="help" style="margin:0">Administrator accounts cannot buy tickets.</p>` : !onSale ? html`<p class="help" style="margin:0">Tickets are not on sale.</p>`
        : !me ? html`<a class="btn btn--secondary btn--block" href="#/signin?next=${encodeURIComponent("/events/" + e.slug)}">Sign in to buy tickets</a>` : ""}
      <p class="help" style="margin:0">You pay with Airtel Money or TNM Mpamba. Your tickets, each with its own code, appear in My tickets as soon as the payment is confirmed. Tickets are non-refundable to the extent the law allows.</p></div></div></div></section>`;
  on(main, "submit", ".ticket-type", async (ev, f) => { ev.preventDefault(); if (!me) return nav(`/signin?next=${encodeURIComponent("/events/" + e.slug)}`);
    try { const r = await busy(f.querySelector("button[type=submit]"), () => rpc("api_buy_tickets", { p_type: f.dataset.type, p_qty: Number(new FormData(f).get("qty")) })); nav(`/pay/${r.payment}`); } catch (x) { toast(x.message, "error"); } });
}

async function myTickets({ main }) {
  setTitle("My tickets");
  const r = await rpc("api_my_tickets");
  main.innerHTML = shell("My tickets", "Show the QR code at the door. Each ticket works once.", [], "", html`
    ${r.pending.length ? card("Waiting for payment", html`<div class="stack">${r.pending.map((p) => html`<a class="inbox-row" href="#/pay/${p.reference}"><span><strong>${p.event}</strong> <span class="muted">${p.quantity} x ${p.type}, ${money(p.amount)}</span><br><span class="muted">Held until ${dateTime(p.expires_at)}</span></span>${icon("chevron-right", 16)}</a>`)}</div>`) : ""}
    ${r.tickets.length ? html`<div class="ticket-list">${r.tickets.map(ticketCard)}</div>` : empty("ticket", "No tickets yet", "Find something on in Events.", html`<a class="btn" href="#/events">Browse events</a>`)}`, "Tickets");
}

// ------------------------------------------------------------------ store owner
async function myEvents({ main }) {
  const s = await activeStore(main); if (!s) return; setTitle("My events");
  const list = await rpc("api_my_events");
  main.innerHTML = shell("My events", "Create events, sell tickets and see how many were sold.", [], "", html`
    <div class="cluster"><a class="btn" href="#/seller/events/new">${icon("plus", 16)} Create an event</a><a class="btn btn--secondary" href="#/seller/scan">${icon("scan-line", 16)} Scan tickets</a></div>
    ${list.length ? table(["Event", "Starts", "Status", "Sold", "Checked in", "Collected", ""], list.map((e) => html`<tr><td><a href="#/seller/events/${e.id}">${e.title}</a></td><td>${dateTime(e.starts_at)}</td><td>${badge(e.status)}</td><td>${e.sold} of ${e.capacity}</td><td>${e.checked_in}</td><td>${money(e.revenue)}</td><td><a href="#/seller/events/${e.id}">Open</a></td></tr>`))
      : empty("calendar", "No events yet", "Create your first event to start selling tickets.")}`, "Store owner");
}

const typeRow = (t = {}) => html`<div class="type-row card stack" data-row ${raw(t.id ? `data-id="${t.id}"` : "")}>
  <div class="field"><label class="label">Ticket name</label><input class="input" name="t_name" value="${t.name || ""}" maxlength="40" placeholder="Single" required></div>
  <div class="grid-3"><div class="field"><label class="label">Price (MK)</label><input class="input" name="t_price" type="number" min="100" max="5000000" step="1" inputmode="numeric" value="${t.price ?? ""}" required></div>
    <div class="field"><label class="label">How many to sell</label><input class="input" name="t_qty" type="number" min="${t.sold || 1}" max="100000" step="1" inputmode="numeric" value="${t.quantity ?? ""}" required></div>
    <div class="field"><label class="label">People admitted</label><input class="input" name="t_admits" type="number" min="1" max="10" step="1" value="${t.admits ?? 1}" ${raw(t.sold ? "readonly" : "")}></div></div>
  ${t.sold ? html`<p class="help" style="margin:0">${t.sold} sold. Price can change; ticket types with sales cannot be removed.</p>` : html`<button class="btn btn--ghost btn--sm" type="button" data-del-row style="width:fit-content">${icon("trash-2", 14)} Remove this ticket type</button>`}</div>`;

async function eventForm({ main, params }) {
  const s = await activeStore(main); if (!s) return;
  const id = params.id, e = id ? await rpc("api_my_event", { p_id: id }) : null;
  if (id && !e) { main.innerHTML = html`<div class="container page"><h1>Event not found</h1><a class="btn" href="#/seller/events">Back</a></div>`; return; }
  if (e && ["cancelled", "suspended"].includes(e.status)) { main.innerHTML = shell("Event locked", "", [], "", alertBox("error", "circle-alert", `This event is ${e.status} and cannot be edited.`), "Store owner"); return; }
  const v = e || { title: "", description: "", venue: "", starts_at: "", ends_at: "", design: "classic", cover: null, types: [{ name: "Single", price: "", quantity: "", admits: 1 }] };
  let cover = v.cover || null; setTitle(e ? "Edit event" : "Create an event");
  main.innerHTML = shell(e ? "Edit event" : "Create an event", "Pick a ticket design, set your prices and publish. Buyers pay on the spot and get a unique code per ticket.", [], "", html`<form class="stack" id="event-form" novalidate>
    ${card("Event", html`<div class="field"><label class="label" for="title">Event name</label><input class="input" id="title" name="title" value="${v.title}" maxlength="120" required></div>
      <div class="field"><label class="label" for="venue">Venue</label><input class="input" id="venue" name="venue" value="${v.venue}" maxlength="160" required></div>
      <div class="grid-2"><div class="field"><label class="label" for="starts">Starts</label><input class="input" id="starts" name="starts" type="datetime-local" value="${toLocal(v.starts_at)}" required></div>
        <div class="field"><label class="label" for="ends">Ends <span class="optional">optional</span></label><input class="input" id="ends" name="ends" type="datetime-local" value="${toLocal(v.ends_at)}"></div></div>
      <div class="field"><label class="label" for="description">Description</label><textarea class="textarea" id="description" name="description" rows="4" maxlength="4000">${v.description || ""}</textarea></div>
      <div class="field"><span class="label">Cover picture <span class="optional">optional</span></span><div class="cluster"><span id="cover-box"></span><label class="btn btn--secondary btn--sm" for="cover-file">${icon("upload", 14)} Choose a picture</label><input id="cover-file" type="file" accept="image/*" class="visually-hidden"><button class="btn btn--ghost btn--sm" type="button" data-cover-clear>Remove</button></div><span class="help" id="cover-help"></span></div>`)}
    ${card("Ticket design", html`<fieldset class="design-pick" style="border:0;padding:0;margin:0"><legend class="visually-hidden">Ticket design</legend>${Object.entries(DESIGNS).map(([k, [name, c]]) => html`<label class="design-opt"><input type="radio" name="design" value="${k}" ${raw(v.design === k ? "checked" : "")}><span class="design-opt__swatch" style="background:${c}">${icon("ticket", 20)}</span><span>${name}</span></label>`)}</fieldset>`)}
    ${card("Tickets", html`<p class="muted" style="margin:0">Add up to 6 ticket types, for example Single at MK2,000 admitting 1 and Couple at MK4,500 admitting 2.</p><div class="stack" id="types">${v.types.map(typeRow)}</div><button class="btn btn--secondary btn--sm" type="button" data-add-row style="width:fit-content">${icon("plus", 14)} Add a ticket type</button>`)}
    <div id="form-error"></div><div class="cluster"><button class="btn" type="submit" data-publish="1">${e && e.status === "published" ? "Save changes" : "Save and publish"}</button>${!e || e.status === "draft" ? html`<button class="btn btn--secondary" type="submit" data-publish="0">Save as draft</button>` : ""}<a class="btn btn--ghost" href="#/seller/events">Cancel</a></div></form>`, "Store owner");
  const form = main.querySelector("#event-form"), box = main.querySelector("#cover-box"), help = main.querySelector("#cover-help");
  const drawCover = () => { box.innerHTML = cover ? `<img class="cover-thumb" alt="Cover picture" src="${imgUrl(cover, true)}">` : ""; };
  drawCover();
  main.querySelector("#cover-file").addEventListener("change", async (ev) => { const f = ev.target.files[0]; if (!f) return; help.textContent = "Uploading...";
    try { cover = await uploadPicture(f); help.textContent = ""; drawCover(); } catch (x) { help.textContent = x.message; } });
  on(main, "click", "[data-cover-clear]", () => { cover = null; drawCover(); });
  on(main, "click", "[data-add-row]", () => { const box = main.querySelector("#types"); if (box.children.length >= 6) return toast("You can add up to 6 ticket types.", "error"); box.insertAdjacentHTML("beforeend", typeRow().toString()); });
  on(main, "click", "[data-del-row]", (ev, b) => { const box = main.querySelector("#types"); if (box.children.length <= 1) return toast("An event needs at least one ticket type.", "error"); b.closest("[data-row]").remove(); });
  let publish = true;
  on(main, "click", "button[type=submit]", (ev, b) => { publish = b.dataset.publish === "1"; });
  form.addEventListener("submit", async (ev) => { ev.preventDefault(); const d = formData(form); const err = main.querySelector("#form-error"); err.innerHTML = "";
    const types = [...form.querySelectorAll("[data-row]")].map((r) => ({ id: r.dataset.id || null, name: r.querySelector("[name=t_name]").value, price: Number(r.querySelector("[name=t_price]").value), quantity: Number(r.querySelector("[name=t_qty]").value), admits: Number(r.querySelector("[name=t_admits]").value) || 1 }));
    try {
      const r = await busy(ev.submitter || form.querySelector("button[type=submit]"), () => rpc("api_save_event", { p_id: id || null, p_title: d.title, p_description: d.description, p_venue: d.venue, p_starts_at: toIso(d.starts), p_ends_at: toIso(d.ends), p_design: d.design, p_cover: cover, p_types: types, p_publish: publish }));
      toast(publish ? "Saved." : "Saved as a draft.", "success"); nav(`/seller/events/${r.id}`);
    } catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); err.scrollIntoView({ block: "center" }); } });
}

async function manage({ main, params, reload }) {
  const s = await activeStore(main); if (!s) return;
  const e = await rpc("api_my_event", { p_id: params.id });
  if (!e) { main.innerHTML = html`<div class="container page"><h1>Event not found</h1><a class="btn" href="#/seller/events">Back</a></div>`; return; }
  setTitle(e.title); const locked = ["cancelled", "suspended"].includes(e.status);
  const stat = (n, l) => html`<div class="stat"><strong>${n}</strong><span>${l}</span></div>`;
  main.innerHTML = shell(e.title, `${dateTime(e.starts_at)} at ${e.venue}`, [], "", html`
    <div class="cluster">${badge(e.status)}${e.status === "published" ? html`<a href="#/events/${e.slug}">View public page</a>` : ""}${e.status === "suspended" ? html`<span class="muted">Suspended by the Campus Marketplace team. Check your messages.</span>` : ""}</div>
    <div class="stats">${stat(e.sold, "Tickets sold")}${stat(e.capacity - e.sold, "Left to sell")}${stat(e.checked_in, "Checked in")}${stat(money(e.revenue), "Collected")}</div>
    ${card("Ticket types", table(["Ticket", "Price", "Admits", "Sold", "Left", "Checked in"], e.types.map((t) => html`<tr><td>${t.name}</td><td>${money(t.price)}</td><td>${t.admits}</td><td>${t.sold} of ${t.quantity}</td><td>${t.available}</td><td>${t.checked_in}</td></tr>`)))}
    ${card("Latest purchases", e.recent.length ? table(["Buyer", "Ticket", "Qty", "Amount", "When"], e.recent.map((r) => html`<tr><td>${r.buyer}</td><td>${r.type}</td><td>${r.quantity}</td><td>${money(r.amount)}</td><td>${dateTime(r.at)}</td></tr>`)) : html`<p class="muted" style="margin:0">No purchases yet.</p>`)}
    ${locked ? "" : html`<div class="cluster"><a class="btn" href="#/seller/events/${e.id}/edit">${icon("pencil", 16)} Edit</a><a class="btn btn--secondary" href="#/seller/scan">${icon("scan-line", 16)} Scan tickets</a>
      ${e.status === "published" ? html`<button class="btn btn--secondary" data-st="draft">Unpublish</button>` : html`<button class="btn btn--secondary" data-st="published">Publish</button>`}
      ${e.sold === 0 ? html`<button class="btn btn--ghost" data-del>${icon("trash-2", 16)} Delete</button>` : ""}</div>
      <p class="help" style="margin:0">Ticket money is collected by Campus Marketplace and paid out to your store. Once tickets are sold the event cannot be cancelled or deleted here; contact the team.</p>`}`, "Store owner");
  on(main, "click", "[data-st]", async (ev, b) => { try { await rpc("api_set_event_status", { p_id: e.id, p_status: b.dataset.st }); toast("Updated.", "success"); reload(); } catch (x) { toast(x.message, "error"); } });
  on(main, "click", "[data-del]", async () => { if (!(await confirmDialog({ title: "Delete this event?", body: "It has no ticket orders, so nothing is lost.", confirm: "Delete", danger: true }))) return;
    try { await rpc("api_delete_event", { p_id: e.id }); toast("Deleted.", "success"); nav("/seller/events"); } catch (x) { toast(x.message, "error"); } });
}

const VERDICT = { ok: ["success", "circle-check", "Valid. Let them in."], valid: ["success", "circle-check", "Valid. Not used yet."], used: ["error", "circle-x", "Already used."], not_found: ["error", "circle-x", "Not a ticket for your events."], event_off: ["error", "circle-x", "This event is cancelled or suspended."], void: ["error", "circle-x", "This ticket is void."] };
async function scan({ main, onLeave }) {
  const s = await activeStore(main); if (!s) return; setTitle("Scan tickets");
  main.innerHTML = shell("Scan tickets", "Scan the QR code on the buyer's phone, or type the code. A ticket can only be used once.", [], "", html`
    <div class="card stack"><div id="cam-box" hidden><video id="cam" playsinline muted style="width:100%;max-width:26rem;border-radius:12px;background:#111"></video></div>
      <div class="cluster"><button class="btn btn--secondary" type="button" data-cam>${icon("scan-line", 16)} Use the camera</button></div>
      <form id="code-form" class="stack"><div class="field"><label class="label" for="code">Ticket code</label><input class="input" id="code" name="code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EFGH-JKLM" maxlength="20" required></div>
        <div class="cluster"><button class="btn" type="submit" data-mode="redeem">Check in</button><button class="btn btn--secondary" type="submit" data-mode="check">Just check</button></div></form>
      <div id="verdict" aria-live="polite"></div></div>`, "Store owner");
  const out = main.querySelector("#verdict"), form = main.querySelector("#code-form"); let mode = "redeem", stream = null, timer = null, last = "";
  const run = async (code, how) => { out.innerHTML = "";
    try { const r = await rpc(how === "check" ? "api_check_ticket" : "api_redeem_ticket", { p_code: code }); const [kind, ic, text] = VERDICT[r.state] || VERDICT.not_found;
      out.innerHTML = alertBox(kind, ic, html`<strong>${text}</strong>${r.event ? html`<br>${r.event}, ${r.type}${r.admits > 1 ? ` (admits ${r.admits})` : ""}<br>Holder: ${r.holder}${r.state === "used" && r.used_at ? html`<br>Used at ${dateTime(r.used_at)}` : ""}` : ""}`).toString(); if (navigator.vibrate) navigator.vibrate(r.state === "ok" ? 80 : [60, 60, 60]); }
    catch (x) { out.innerHTML = alertBox("error", "circle-alert", x.message).toString(); } };
  on(main, "click", "button[type=submit]", (e, b) => { mode = b.dataset.mode; });
  form.addEventListener("submit", async (e) => { e.preventDefault(); const c = form.code.value.trim(); if (!c) return; await busy(e.submitter, () => run(c, mode)); form.code.value = ""; form.code.focus(); });
  const stop = () => { clearInterval(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  onLeave(stop);
  on(main, "click", "[data-cam]", async (e, b) => {
    if (!("BarcodeDetector" in window)) return toast("This browser cannot scan from the camera. Type the code instead, or open this page in Chrome on Android.", "error");
    try { const det = new BarcodeDetector({ formats: ["qr_code"] }); stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const v = main.querySelector("#cam"); v.srcObject = stream; main.querySelector("#cam-box").hidden = false; await v.play(); b.disabled = true;
      timer = setInterval(async () => { try { const f = await det.detect(v); const code = f[0] && f[0].rawValue; if (code && code !== last) { last = code; await run(code, "redeem"); setTimeout(() => { last = ""; }, 4000); } } catch { /* keep trying */ } }, 500);
    } catch { toast("The camera could not start. Allow camera access, or type the code.", "error"); } });
}

export function register(route) {
  route("/events", list); route("/events/:slug", detail); route("/tickets", myTickets, "auth");
  route("/seller/events", myEvents, "seller"); route("/seller/events/new", eventForm, "seller"); route("/seller/events/:id", manage, "seller"); route("/seller/events/:id/edit", eventForm, "seller"); route("/seller/scan", scan, "seller");
}
