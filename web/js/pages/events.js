import { setTitle } from "../ui.js";
// Events and tickets: browse and buy (everyone signed in), create and scan (store owners with an active store).
import { rpc, state, toast, on, busy, formData, nav, confirmDialog, money, dateTime, badge, html, raw, icon, empty, alertBox, shell, table, card, pager } from "./shared.js";
import { imgUrl, uploadPicture, ensureSession } from "../api.js";
import { storeMark, verifiedBadge } from "../components.js";
import { drawTicket, fromTicket, fileName, download, DESIGNS, ACCENTS, accentOf } from "../ticket.js";
import { activeStore } from "./seller.js";

const colour = (e) => accentOf(e);
// Event cards show the real ticket design. Each card holds an empty canvas that is drawn as soon as it appears on the page.
const REG = new Map();
const paintCards = () => document.querySelectorAll("canvas[data-ev]:not([data-done])").forEach((c) => {
  const e = REG.get(c.dataset.ev); if (!e) return; c.dataset.done = "1";
  drawTicket(c, { design: e.design, accent: e.accent, title: e.title, organiser: e.organiser, extra: e.extra, contact: e.contact, venue: e.venue, starts_at: e.starts_at, ends_at: e.ends_at, type: "Ticket", price: e.from_price || 0, admits: 1, holder: "Your name", code: "SAMPLE000000", store: e.store.name, cover: e.cover, logo: e.logo }).catch(() => {});
});
new MutationObserver(paintCards).observe(document.documentElement, { childList: true, subtree: true });
export const CHANNELS = { mpamba: "TNM Mpamba", airtel_money: "Airtel Money", bank_transfer: "Bank transfer" };
/** The money report for an event, the same for the store owner and the admin. */
export const reportBody = (r) => html`<div class="stats"><div class="stat"><strong>${r.sold}</strong><span>Tickets sold</span></div><div class="stat"><strong>${r.checked_in}</strong><span>Checked in</span></div><div class="stat"><strong>${money(r.gross)}</strong><span>Ticket sales</span></div><div class="stat"><strong>${money(r.fee)}</strong><span>Platform fee (8%, PayChangu fee included)</span></div><div class="stat"><strong>${money(r.net)}</strong><span>${r.payout ? "Paid to the organiser" : "To be paid to the organiser"}</span></div></div>
  ${r.payout ? html`<div class="alert alert--success" role="status"><div><strong>Received</strong><br>Paid ${dateTime(r.payout.paid_at)} by ${CHANNELS[r.payout.channel]} to ${r.payout.account}. Reference: ${r.payout.reference}</div></div>`
    : r.ended ? html`<p class="muted" style="margin:0">The event has ended. Your payout is being prepared and will show here as Received with its reference once it is sent.</p>` : html`<p class="muted" style="margin:0">The payout is made after the event ends, within 7 days.</p>`}`;
const TZ_OFFSET = "+02:00"; // Malawi has no daylight saving
export const toIso = (v) => (v ? new Date(v + ":00" + TZ_OFFSET).toISOString() : null);
export const toLocal = (iso) => (iso ? new Date(new Date(iso).getTime() + 2 * 3600e3).toISOString().slice(0, 16) : "");

/** Shows each ticket as a picture with a Download button. Used on My tickets and right after payment. */
export async function renderTickets(host, tickets) {
  host.innerHTML = html`${tickets.map((t, i) => html`<figure class="ticket-fig"><canvas class="ticket-canvas" data-i="${i}" role="img" aria-label="Ticket for ${t.event.title}, ${t.type}"></canvas>
    <figcaption><span class="muted">${t.status === "used" ? "Used " + dateTime(t.used_at) : "Valid. Not used yet."}</span><button class="btn btn--sm" type="button" data-dl="${i}">${icon("download", 16)} Download</button></figcaption></figure>`)}`;
  const canvases = [...host.querySelectorAll("canvas")];
  await Promise.all(canvases.map(async (cv, i) => { const d = fromTicket(tickets[i]); await drawTicket(cv, d);
    if (tickets[i].status === "used") { const c = cv.getContext("2d"); c.fillStyle = "rgba(255,255,255,.7)"; c.fillRect(0, 0, cv.width, cv.height); c.save(); c.translate(cv.width / 2, cv.height / 2); c.rotate(-0.15); c.strokeStyle = "#b91c1c"; c.lineWidth = 10; c.strokeRect(-190, -70, 380, 140); c.fillStyle = "#b91c1c"; c.font = "900 96px Arial Black, Arial, sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("USED", 0, 6); c.restore(); } }));
  host.querySelectorAll("[data-dl]").forEach((b) => b.addEventListener("click", () => { const i = Number(b.dataset.dl); download(canvases[i], fileName(fromTicket(tickets[i]))); }));
}

export const eventCard = (e) => { REG.set(e.slug, e); return html`<a class="event-card" href="#/events/${e.slug}"><canvas class="ticket-canvas event-card__ticket" data-ev="${e.slug}" role="img" aria-label="Ticket for ${e.title}"></canvas>
  <div class="event-card__body"><h3>${e.title}</h3><p class="muted" style="margin:0">${dateTime(e.starts_at)}</p><p class="muted" style="margin:0">${icon("map-pin", 12)} ${e.venue}</p>
  <span class="product-card__store">${e.store.name}${verifiedBadge(e.store.verified)}</span>
  <div class="product-card__foot"><span class="price">${e.from_price != null ? "From " + money(e.from_price) : ""}</span>${Number(e.available) === 0 ? html`<span class="badge badge--danger">Sold out</span>` : html`<span class="btn btn--sm">${icon("ticket", 14)} Buy ticket</span>`}</div></div></a>`; };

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
  <div class="detail"><div class="stack"><canvas id="sample" class="ticket-canvas" role="img" aria-label="Ticket for ${e.title}"></canvas>
      <div><h1 style="margin:0 0 .5rem">${e.title}</h1><div class="cluster"><span class="badge">${icon("calendar", 12)} ${dateTime(e.starts_at)}${e.ends_at ? " to " + dateTime(e.ends_at) : ""}</span><span class="badge">${icon("map-pin", 12)} ${e.venue}</span>${e.status !== "published" ? badge(e.status) : ""}${e.ended ? html`<span class="badge">Ended</span>` : ""}</div></div>
      ${e.description ? html`<p style="white-space:pre-line">${e.description}</p>` : ""}
      <a class="cluster store-chip" href="#/store/${e.store.slug}">${storeMark(e.store.name, e.store.logo)}<strong>${e.store.name}</strong>${verifiedBadge(e.store.verified)}</a></div>
    <div class="detail__info"><h2 class="card__title" style="margin:0">Tickets</h2>
      <form id="buy-form" class="stack" novalidate>
        ${e.types.map((t) => html`<label class="card ticket-type ${buyable && Number(t.available) > 0 ? "ticket-type--pick" : ""}" style="display:flex;gap:.75rem;align-items:center;${buyable && Number(t.available) > 0 ? "cursor:pointer" : ""}">
          ${buyable && Number(t.available) > 0 ? html`<input type="radio" name="type" value="${t.id}" data-admits="${t.admits}" required>` : ""}
          <span style="flex:1"><strong>${t.name}</strong><br><span class="muted">${t.admits === 1 ? "Admits 1 person" : `Admits ${t.admits} people`}</span></span>
          <span style="text-align:right"><span class="price">${money(t.price)}</span>${Number(t.available) === 0 ? html`<br><span class="badge badge--danger">Sold out</span>` : Number(t.available) <= 10 ? html`<br><span class="muted">${t.available} left</span>` : ""}</span></label>`)}
        ${buyable ? html`<div class="stack holders" id="holders" hidden></div><p class="help" style="margin:0" id="pick-help">Choose a ticket to continue. One ticket per person.</p>
          <button class="btn btn--block" type="submit" id="buy-btn" hidden>${icon("ticket", 16)} Continue to payment</button>` : ""}
      </form>
      ${e.is_owner ? html`<p class="help" style="margin:0">This is your event. <a href="#/seller/events/${e.id}">Manage it</a>.</p>` : me && me.is_admin ? html`<p class="help" style="margin:0">Administrator accounts cannot buy tickets.</p>` : !onSale ? html`<p class="help" style="margin:0">Tickets are not on sale.</p>`
        : !me ? html`<p class="help" style="margin:0">You do not need an account to buy a ticket. You can also <a href="#/signin?next=${encodeURIComponent("/events/" + e.slug)}">sign in</a>.</p>` : ""}
      <p class="help" style="margin:0">Next you choose Airtel Money or TNM Mpamba and enter your number. You get a prompt on your phone, and your tickets appear as soon as the payment is confirmed. Tickets are non-refundable to the extent the law allows.</p></div></div></div></section>`;
  { const cheap = [...e.types].sort((a, b) => a.price - b.price)[0] || { name: "Ticket", price: 0, admits: 1 };
    drawTicket(main.querySelector("#sample"), { design: e.design, accent: e.accent, title: e.title, organiser: e.organiser, extra: e.extra, contact: e.contact, venue: e.venue, starts_at: e.starts_at, type: cheap.name, price: cheap.price, admits: cheap.admits, holder: "Your name", code: "SAMPLE000000", store: e.store.name, cover: e.cover, logo: e.logo }); }
  // Pick a ticket, then enter the name(s) for it: one box for a single, two for a couple, as many as the organiser set. The ticket shows "Name A & Name B".
  const form = main.querySelector("#buy-form");
  if (form && buyable) {
    const box = form.querySelector("#holders");
    form.addEventListener("change", (ev) => { if (ev.target.name !== "type") return; const k = Number(ev.target.dataset.admits);
      box.innerHTML = html`<fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label">${k === 1 ? "Name to appear on the ticket" : "First names to appear on the ticket"}</legend>
        <div class="cluster">${Array.from({ length: k }, (_, j) => html`<input class="input" name="h" maxlength="30" required autocomplete="off" placeholder="${k === 1 ? "e.g. Mary" : "First name " + (j + 1)}" aria-label="Name ${j + 1}" style="flex:1;min-width:8rem">`)}</div></fieldset>`.toString();
      box.hidden = false; form.querySelector("#buy-btn").hidden = false; form.querySelector("#pick-help").hidden = true; box.querySelector("input").focus(); });
    form.addEventListener("submit", async (ev) => { ev.preventDefault();
      const sel = form.querySelector("input[name=type]:checked"); if (!sel) return toast("Choose a ticket first.", "error");
      const vals = [...form.querySelectorAll("input[name=h]")].map((i) => i.value.trim());
      if (!vals.length || vals.some((v) => !v)) return toast("Enter the name for the ticket.", "error");
      try { await busy(form.querySelector("#buy-btn"), async () => { await ensureSession(); const r = await rpc("api_buy_tickets", { p_type: sel.value, p_qty: 1, p_holders: [vals] }); nav(`/pay/${r.payment}`); }); } catch (x) { toast(x.message, "error"); } });
  }
}

async function myTickets({ main }) {
  setTitle("My tickets");
  const r = await rpc("api_my_tickets");
  main.innerHTML = shell("My tickets", "Show the QR code at the door. You can download each ticket as a picture or take a screenshot. Each ticket works once.", [], "", html`
    ${r.pending.length ? card("Waiting for payment", html`<div class="stack">${r.pending.map((p) => html`<a class="inbox-row" href="#/pay/${p.reference}"><span><strong>${p.event}</strong> <span class="muted">${p.quantity} x ${p.type}, ${money(p.amount)}</span><br><span class="muted">Held until ${dateTime(p.expires_at)}</span></span>${icon("chevron-right", 16)}</a>`)}</div>`) : ""}
    ${r.tickets.length ? html`<div class="ticket-list" id="tix"></div>` : empty("ticket", "No tickets yet", "Find an event in the Marketplace.", html`<a class="btn" href="#/marketplace">Open the marketplace</a>`)}`, "Tickets");
  if (r.tickets.length) await renderTickets(main.querySelector("#tix"), r.tickets);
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
  const v = e || { title: "", description: "", venue: "", starts_at: "", ends_at: "", design: "flyer", accent: "", organiser: s.name || "", extra: "", contact: "", cover: null, logo: null, types: [{ name: "Single", price: "", quantity: "", admits: 1 }] };
  let cover = v.cover || null, logo = v.logo || null; setTitle(e ? "Edit event" : "Create an event");
  main.innerHTML = shell(e ? "Edit event" : "Create an event", "Choose how the ticket looks, add your artwork and set your prices. Buyers pay on the spot and receive a ticket picture with its own QR code.", [], "", html`<form class="stack" id="event-form" novalidate>
    ${card("1. Event details", html`<div class="field"><label class="label" for="title">Event name</label><input class="input" id="title" name="title" value="${v.title}" maxlength="120" required></div>
      <div class="grid-2"><div class="field"><label class="label" for="organiser">Organiser <span class="optional">shown on the ticket</span></label><input class="input" id="organiser" name="organiser" value="${v.organiser}" maxlength="60"></div>
        <div class="field"><label class="label" for="contact">Support contact <span class="optional">optional, shown on the ticket</span></label><input class="input" id="contact" name="contact" type="tel" value="${v.contact}" maxlength="30" placeholder="0999 123 456"></div></div>
      <div class="field"><label class="label" for="venue">Venue</label><input class="input" id="venue" name="venue" value="${v.venue}" maxlength="160" required></div>
      <div class="grid-2"><div class="field"><label class="label" for="starts">Starts</label><input class="input" id="starts" name="starts" type="datetime-local" value="${toLocal(v.starts_at)}" required></div>
        <div class="field"><label class="label" for="ends">Ends <span class="optional">optional</span></label><input class="input" id="ends" name="ends" type="datetime-local" value="${toLocal(v.ends_at)}"></div></div>
      <div class="field"><label class="label" for="extra">Extra line for the ticket <span class="optional">optional</span></label><input class="input" id="extra" name="extra" value="${v.extra}" maxlength="160" placeholder="Doors open 6:30 PM. Dress code: red or black."></div>
      <div class="field"><label class="label" for="description">Description <span class="optional">shown on the event page</span></label><textarea class="textarea" id="description" name="description" rows="4" maxlength="4000">${v.description || ""}</textarea></div>`)}
    ${card("2. Ticket design", html`<fieldset class="design-pick" style="border:0;padding:0;margin:0"><legend class="visually-hidden">Ticket design</legend>${Object.entries(DESIGNS).map(([k, d]) => html`<label class="design-opt"><input type="radio" name="design" value="${k}" ${raw(v.design === k ? "checked" : "")}><span class="design-opt__box"><strong>${d.name}</strong><span class="muted">${d.note}</span></span></label>`)}</fieldset>
      <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label">Main colour</legend><div class="swatches"><label class="swatch"><input type="radio" name="accent" value="" ${raw(!v.accent ? "checked" : "")}><span class="swatch__dot swatch__dot--auto">Auto</span></label>${ACCENTS.map(([c, n]) => html`<label class="swatch"><input type="radio" name="accent" value="${c}" ${raw(v.accent === c ? "checked" : "")}><span class="swatch__dot" style="background:${c}" title="${n}"><span class="visually-hidden">${n}</span></span></label>`)}</div></fieldset>`)}
    ${card("3. Artwork on the ticket", html`<div class="alert alert--info" role="note"><div><strong>What to upload</strong><ul class="tips"><li id="cover-advice"></li><li id="logo-advice"></li><li>Use sharp pictures. Blurry or tiny pictures look bad when the ticket is downloaded. Pictures are resized for you.</li><li>Please do not upload pictures of people. Use artwork, objects, venues, patterns and logos.</li><li>Do not put prices or dates in your artwork. The ticket prints those itself, so they stay correct.</li></ul></div></div>
      <div class="grid-2"><div class="field"><span class="label">Main artwork <span class="optional">recommended</span></span><div class="cluster"><span id="cover-box"></span><label class="btn btn--secondary btn--sm" for="cover-file">${icon("upload", 14)} Choose artwork</label><input id="cover-file" type="file" accept="image/*" class="visually-hidden"><button class="btn btn--ghost btn--sm" type="button" data-clear="cover">Remove</button></div><span class="help" id="cover-help"></span></div>
        <div class="field"><span class="label">Logo <span class="optional">optional</span></span><div class="cluster"><span id="logo-box"></span><label class="btn btn--secondary btn--sm" for="logo-file">${icon("upload", 14)} Choose logo</label><input id="logo-file" type="file" accept="image/*" class="visually-hidden"><button class="btn btn--ghost btn--sm" type="button" data-clear="logo">Remove</button></div><span class="help" id="logo-help"></span></div></div>
      <div><p class="label" style="margin:0 0 .5rem">Preview of the ticket</p><canvas id="preview" class="ticket-canvas" role="img" aria-label="Preview of your ticket"></canvas><p class="help">The preview uses your first ticket type. Buyers get their own name and code on theirs.</p></div>`)}
    ${card("4. Ticket types and prices", html`<p class="muted" style="margin:0">Add up to 6 ticket types, for example Single at MK2,000 admitting 1 and Couple at MK4,500 admitting 2.</p><div class="stack" id="types">${v.types.map(typeRow)}</div><button class="btn btn--secondary btn--sm" type="button" data-add-row style="width:fit-content">${icon("plus", 14)} Add a ticket type</button>`)}
    <div id="form-error"></div><div class="cluster"><button class="btn" type="submit" data-publish="1">${e && e.status === "published" ? "Save changes" : "Save and publish"}</button>${!e || e.status === "draft" ? html`<button class="btn btn--secondary" type="submit" data-publish="0">Save as draft</button>` : ""}<a class="btn btn--ghost" href="#/seller/events">Cancel</a></div></form>`, "Store owner");
  const form = main.querySelector("#event-form"), help = { cover: main.querySelector("#cover-help"), logo: main.querySelector("#logo-help") };
  const pics = { cover, logo }, box = (k) => main.querySelector(`#${k}-box`);
  const thumbs = () => { for (const k of ["cover", "logo"]) box(k).innerHTML = pics[k] ? `<img class="cover-thumb" alt="" src="${imgUrl(pics[k], true)}">` : ""; };
  const advice = () => { const d = DESIGNS[form.design.value] || DESIGNS.flyer; main.querySelector("#cover-advice").textContent = "Main artwork: " + d.cover; main.querySelector("#logo-advice").textContent = "Logo: " + d.logo; };
  let timer = null;
  const preview = () => { clearTimeout(timer); timer = setTimeout(() => { const d = formData(form), r = form.querySelector("[data-row]");
    drawTicket(main.querySelector("#preview"), { design: d.design, accent: d.accent, title: d.title, organiser: d.organiser, extra: d.extra, contact: d.contact, venue: d.venue, starts_at: d.starts ? toIso(d.starts) : null,
      type: (r && r.querySelector("[name=t_name]").value) || "Single", price: Number(r && r.querySelector("[name=t_price]").value) || 2000, admits: Number(r && r.querySelector("[name=t_admits]").value) || 1,
      holder: "Ticket holder", code: "K7QX9M2RT4WZ", store: s.name, cover: pics.cover, logo: pics.logo }); }, 250); };
  thumbs(); advice(); preview();
  form.addEventListener("input", preview); form.addEventListener("change", () => { advice(); preview(); });
  for (const k of ["cover", "logo"]) main.querySelector(`#${k}-file`).addEventListener("change", async (ev) => { const f = ev.target.files[0]; if (!f) return; help[k].textContent = "Uploading...";
    try { pics[k] = await uploadPicture(f); help[k].textContent = ""; thumbs(); preview(); } catch (x) { help[k].textContent = x.message; } });
  on(main, "click", "[data-clear]", (ev, b) => { pics[b.dataset.clear] = null; thumbs(); preview(); });
  on(main, "click", "[data-add-row]", () => { const bx = main.querySelector("#types"); if (bx.children.length >= 6) return toast("You can add up to 6 ticket types.", "error"); bx.insertAdjacentHTML("beforeend", typeRow().toString()); });
  on(main, "click", "[data-del-row]", (ev, b) => { const bx = main.querySelector("#types"); if (bx.children.length <= 1) return toast("An event needs at least one ticket type.", "error"); b.closest("[data-row]").remove(); preview(); });
  let publish = true;
  on(main, "click", "button[type=submit]", (ev, b) => { publish = b.dataset.publish === "1"; });
  form.addEventListener("submit", async (ev) => { ev.preventDefault(); const d = formData(form); const err = main.querySelector("#form-error"); err.innerHTML = "";
    const types = [...form.querySelectorAll("[data-row]")].map((r) => ({ id: r.dataset.id || null, name: r.querySelector("[name=t_name]").value, price: Number(r.querySelector("[name=t_price]").value), quantity: Number(r.querySelector("[name=t_qty]").value), admits: Number(r.querySelector("[name=t_admits]").value) || 1 }));
    try {
      const r = await busy(ev.submitter || form.querySelector("button[type=submit]"), () => rpc("api_save_event", { p_id: id || null, p_title: d.title, p_description: d.description, p_venue: d.venue, p_starts_at: toIso(d.starts), p_ends_at: toIso(d.ends), p_design: d.design, p_cover: pics.cover, p_types: types, p_publish: publish,
        p_logo: pics.logo, p_organiser: d.organiser || "", p_extra: d.extra || "", p_contact: d.contact || "", p_accent: d.accent || "" }));
      toast(publish ? "Saved." : "Saved as a draft.", "success"); nav(`/seller/events/${r.id}`);
    } catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); err.scrollIntoView({ block: "center" }); } });
}

async function manage({ main, params, reload }) {
  const s = await activeStore(main); if (!s) return;
  const [e, rep] = await Promise.all([rpc("api_my_event", { p_id: params.id }), rpc("api_my_event_report", { p_id: params.id }).catch(() => null)]);
  if (!e) { main.innerHTML = html`<div class="container page"><h1>Event not found</h1><a class="btn" href="#/seller/events">Back</a></div>`; return; }
  setTitle(e.title); const locked = ["cancelled", "suspended"].includes(e.status);
  const stat = (n, l) => html`<div class="stat"><strong>${n}</strong><span>${l}</span></div>`;
  main.innerHTML = shell(e.title, `${dateTime(e.starts_at)} at ${e.venue}`, [], "", html`
    <div class="cluster">${badge(e.status)}${e.status === "published" ? html`<a href="#/events/${e.slug}">View public page</a>` : ""}${e.status === "suspended" ? html`<span class="muted">Suspended by the Campus Marketplace team. Check your messages.</span>` : ""}${rep && rep.ended ? html`<span class="badge">Ended</span>` : ""}</div>
    ${rep ? card(rep.ended ? "Event report" : "Sales so far", reportBody(rep)) : ""}
    <div class="stats">${stat(e.capacity - e.sold, "Left to sell")}</div>
    ${card("Ticket types", table(["Ticket", "Price", "Admits", "Sold", "Left", "Checked in"], e.types.map((t) => html`<tr><td>${t.name}</td><td>${money(t.price)}</td><td>${t.admits}</td><td>${t.sold} of ${t.quantity}</td><td>${t.available}</td><td>${t.checked_in}</td></tr>`)))}
    ${card("Latest tickets", e.recent.length ? table(["Name on ticket", "Ticket", "Price", "Checked in"], e.recent.map((r) => html`<tr><td>${r.buyer}</td><td>${r.type}</td><td>${money(r.amount)}</td><td>${r.checked_in_at ? dateTime(r.checked_in_at) : html`<span class="muted">Not yet</span>`}</td></tr>`)) : html`<p class="muted" style="margin:0">No purchases yet.</p>`)}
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
  // The camera never decides for you: it finds a code, pauses, and asks whether to check validity or to check the person in.
  let holding = false;
  const hold = async (code) => { holding = true; if (navigator.vibrate) navigator.vibrate(40);
    out.innerHTML = html`<div class="card stack scan-found"><div><span class="muted">Ticket found</span><br><strong class="mono">${code}</strong></div>
      <div class="cluster"><button class="btn" type="button" data-found="redeem">${icon("check", 16)} Check in</button><button class="btn btn--secondary" type="button" data-found="check">Check validity</button><button class="btn btn--ghost" type="button" data-found="skip">Scan another</button></div></div>`.toString();
    out.dataset.code = code; };
  on(main, "click", "[data-found]", async (e, b) => { const code = out.dataset.code, how = b.dataset.found;
    if (how === "skip") { out.innerHTML = ""; holding = false; last = ""; return; }
    await busy(b, () => run(code, how)); out.insertAdjacentHTML("beforeend", html`<p><button class="btn btn--secondary" type="button" data-found="skip">${icon("scan-line", 16)} Scan next ticket</button></p>`.toString()); });
  const stop = () => { clearInterval(timer); if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; };
  onLeave(stop);
  on(main, "click", "[data-cam]", async (e, b) => {
    if (!("BarcodeDetector" in window)) return toast("This browser cannot scan from the camera. Type the code instead, or open this page in Chrome on Android.", "error");
    try { const det = new BarcodeDetector({ formats: ["qr_code"] }); stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      const v = main.querySelector("#cam"); v.srcObject = stream; main.querySelector("#cam-box").hidden = false; await v.play(); b.disabled = true;
      timer = setInterval(async () => { try { const f = await det.detect(v); const code = f[0] && f[0].rawValue; if (!holding && code && code !== last) { last = code; await hold(code); } } catch { /* keep trying */ } }, 500);
    } catch { toast("The camera could not start. Allow camera access, or type the code.", "error"); } });
}

export function register(route) {
  route("/events", list); route("/events/:slug", detail); route("/tickets", myTickets, "auth");
  route("/seller/events", myEvents, "seller"); route("/seller/events/new", eventForm, "seller"); route("/seller/events/:id", manage, "seller"); route("/seller/events/:id/edit", eventForm, "seller"); route("/seller/scan", scan, "seller");
}
