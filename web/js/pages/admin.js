import { setTitle } from "../ui.js";
// Administration. Every call is checked again by the database (is_admin), and every action needs a written reason and is audited.
import { rpc, toast, on, nav, busy, formData, confirmDialog, money, dateTime, badge, label, html, raw, icon, empty, shell, table, card, pager, alertBox } from "./shared.js";
import { toIso, toLocal, reportBody, CHANNELS } from "./events.js";

const ITEMS = [["/manage", "Overview", "layout-dashboard"], ["/manage/users", "Users", "users"], ["/manage/stores", "Stores", "store"], ["/manage/products", "Products", "package"],
  ["/manage/boosts", "Boosts", "rocket"], ["/manage/payments", "Payments", "banknote"], ["/manage/reports", "Reports", "flag"], ["/manage/audit", "Audit log", "scroll-text"]];
const page = (main, title, sub, cur, body) => { setTitle(title); main.innerHTML = shell(title, sub, ITEMS, cur, body, "Administration"); };
const pg = (q) => Math.max(Number(q.page) || 1, 1), pages = (t) => Math.max(Math.ceil(t / 25), 1);
const filterBar = (cur, q, statuses, search = true) => html`<form class="cluster" id="filters" role="search">${search ? html`<label class="visually-hidden" for="fq">Search</label><input class="input" id="fq" name="q" value="${q.q || ""}" placeholder="Search" style="max-width:16rem">` : ""}
  ${statuses ? html`<label class="visually-hidden" for="fs">Status</label><select class="input" id="fs" name="status" style="max-width:12rem"><option value="">All statuses</option>${statuses.map((s) => html`<option value="${s}" ${raw(q.status === s ? "selected" : "")}>${label(s)}</option>`)}</select>` : ""}<button class="btn btn--secondary" type="submit">Filter</button></form>`;
function wire(main, base, q) {
  const f = main.querySelector("#filters");
  if (f) f.addEventListener("submit", (e) => { e.preventDefault(); const p = new URLSearchParams(); for (const [k, v] of new FormData(f)) if (v) p.set(k, v); nav(base + (p.toString() ? "?" + p : "")); });
  on(main, "click", "[data-page]", (e, b) => { const p = new URLSearchParams(Object.entries(q).filter(([k, v]) => v && k !== "page")); p.set("page", b.dataset.page); nav(base + "?" + p); });
}
const act = async (title, body, confirm, fnName, args, reload, danger = true) => {
  const reason = await confirmDialog({ title, body, confirm, danger, reason: true }); if (!reason) return;
  try { await rpc(fnName, { ...args, [args.__r || "p_reason"]: reason }); toast("Done. This was recorded in the audit log.", "success"); reload(); } catch (x) { toast(x.message, "error"); }
};

async function overview({ main }) {
  const o = await rpc("api_admin_overview");
  const stat = (n, l) => html`<div class="stat"><strong>${n}</strong><span>${l}</span></div>`;
  page(main, "Overview", "", "/manage", html`<div class="stats">${stat(o.users, "Users")}${stat(o.sellers, "Sellers")}${stat(o.products, "Products")}${stat(o.orders, "Orders")}</div>
    <div class="stats">${stat(money(o.revenue), "Confirmed revenue")}${stat(o.open_reports, "Open reports")}${stat(o.active_boosts, "Active boosts")}</div>
    <div class="stats">${stat(o.events, "Events")}${stat(o.tickets_sold, "Tickets sold")}${stat(money(o.ticket_gross), "Ticket money collected")}</div>
    ${card("Stores by status", Object.keys(o.stores).length ? table(["Status", "Stores"], Object.entries(o.stores).map(([k, n]) => html`<tr><td>${badge(k)}</td><td>${n}</td></tr>`)) : html`<p class="muted" style="margin:0">No stores yet.</p>`)}
    ${card("Boost length", html`<p style="margin:0">Boosts currently last <strong>${o.boost_days}</strong> days. <button class="btn btn--secondary btn--sm" data-days>Change</button></p>`)}`);
  on(main, "click", "[data-days]", async () => { const d = prompt("New boost length in days (1 to 90):", o.boost_days); if (!d) return;
    const reason = await confirmDialog({ title: "Change boost length", body: `Set boosts to ${d} days. Existing boosts keep their length.`, confirm: "Change", reason: true }); if (!reason) return;
    try { await rpc("api_admin_set_boost_days", { p_days: Number(d), p_reason: reason }); toast("Updated.", "success"); nav("/manage?t=" + Date.now()); } catch (x) { toast(x.message, "error"); } });
}

async function users({ main, query }) {
  const r = await rpc("api_admin_users", { p_q: query.q || "", p_page: pg(query) });
  page(main, "Users", "Admin rights can only be granted in the Supabase SQL editor.", "/manage/users", html`${filterBar("", query, null)}${table(["Email", "Name", "Role", "Store", "Joined", ""], r.items.map((u) => html`<tr><td>${u.email}</td><td>${u.full_name}</td><td>${u.is_admin ? badge("active") : ""} ${label(u.is_admin ? "admin" : u.role)}</td><td>${u.store || ""}</td><td>${dateTime(u.created_at)}</td><td>${u.is_admin || u.email.endsWith("@guest.invalid") ? "" : html`<button class="btn btn--secondary btn--sm" data-msg-user="${u.id}" data-name="${u.full_name || u.email}">${icon("messages-square", 14)} Message</button>`}</td></tr>`))}${pager(pg(query), pages(r.total), r.total, "user")}`);
  wire(main, "/manage/users", query);
  on(main, "click", "[data-msg-user]", async (e, btn) => {
    const body = await confirmDialog({ title: `Message ${btn.dataset.name}`, body: "They see this in their Messages and can reply there. They cannot start a conversation with the team themselves.", confirm: "Send message", reason: true, fieldLabel: "Your message" });
    if (!body) return;
    try { const r = await rpc("api_admin_message_user", { p_user: btn.dataset.msgUser, p_body: body }); nav(`/messages/${r.ref}`); } catch (x) { toast(x.message, "error"); }
  });
}

async function stores({ main, query }) {
  const r = await rpc("api_admin_stores", { p_status: query.status || "", p_q: query.q || "", p_page: pg(query) });
  page(main, "Stores", "", "/manage/stores", html`${filterBar("", query, ["pending_payment", "active", "suspended", "closed"])}${r.items.length ? table(["Store", "Owner", "Status", "Products", "Created", ""], r.items.map((s) => html`<tr><td>${s.name}${s.verified ? html` <span class="badge badge--brand">Verified</span>` : ""}</td><td>${s.owner}</td><td>${badge(s.status)}</td><td>${s.products}</td><td>${dateTime(s.created_at)}</td><td><a class="btn btn--secondary btn--sm" href="#/manage/stores/${s.id}">Open</a></td></tr>`)) : empty("store", "No stores", "Nothing matches.")}${pager(pg(query), pages(r.total), r.total, "store")}`);
  wire(main, "/manage/stores", query);
}

async function store({ main, params, reload }) {
  const s = await rpc("api_admin_store", { p_id: params.id });
  if (!s) { page(main, "Store not found", "", "/manage/stores", html`<a class="btn" href="#/manage/stores">Back</a>`); return; }
  const b = (a, l, cls = "btn--secondary") => html`<button class="btn ${cls} btn--sm" data-a="${a}">${l}</button>`;
  page(main, s.name, s.owner, "/manage/stores", html`${card("Details", html`<dl class="facts"><div><dt>Status</dt><dd>${badge(s.status)}</dd></div><div><dt>Verified badge</dt><dd>${s.verified ? "Yes" : "No"}</dd></div><div><dt>Created</dt><dd>${dateTime(s.created_at)}</dd></div></dl><p class="muted" style="margin:0">${s.description}</p>
    <div class="cluster"><button class="btn btn--sm" type="button" data-msg>${icon("messages-square", 14)} Message the store owner</button>${s.status === "active" ? b("suspend", "Suspend") : ""}${s.status === "suspended" ? b("reactivate", "Reactivate") : ""}${s.status !== "closed" ? b("close", "Close permanently") : ""}${s.verified ? b("unverify", "Remove badge") : s.status === "active" ? b("verify", "Give badge") : ""}</div>`)}
    ${card("Payments", s.payments.length ? table(["Reference", "Purpose", "Amount", "Status", "Date"], s.payments.map((p) => html`<tr><td><a href="#/manage/payments/${p.id}">${p.reference}</a></td><td>${label(p.purpose)}</td><td>${money(p.amount)}</td><td>${badge(p.status)}</td><td>${dateTime(p.created_at)}</td></tr>`)) : html`<p class="muted" style="margin:0">None.</p>`)}
    ${card("History", s.history.length ? table(["Action", "Reason", "When"], s.history.map((h) => html`<tr><td>${h.action}</td><td>${h.reason}</td><td>${dateTime(h.at)}</td></tr>`)) : html`<p class="muted" style="margin:0">None.</p>`)}`);
  on(main, "click", "[data-msg]", async () => {
    const body = await confirmDialog({ title: `Message ${s.name}`, body: "The store owner sees this in their Messages and can reply there.", confirm: "Send message", reason: true, fieldLabel: "Your message" });
    if (!body) return;
    try { const r = await rpc("api_admin_message_store", { p_store: s.id, p_body: body }); nav(`/messages/${r.ref}`); } catch (x) { toast(x.message, "error"); }
  });
  on(main, "click", "[data-a]", (e, btn) => act(`${label(btn.dataset.a)} this store`, "Write the reason. It is saved in the audit log and cannot be edited.", label(btn.dataset.a), "api_admin_store_action", { p_id: s.id, p_action: btn.dataset.a }, reload));
}

async function products({ main, query, reload }) {
  const r = await rpc("api_admin_products", { p_status: query.status || "", p_q: query.q || "", p_page: pg(query) });
  page(main, "Products", "", "/manage/products", html`${filterBar("", query, ["active", "draft", "unavailable", "suspended"])}${r.items.length ? table(["Product", "Store", "Price", "Status", "Created", ""], r.items.map((p) => html`<tr><td><a href="#/product/${p.slug}">${p.title}</a></td><td>${p.store}</td><td>${money(p.price)}</td><td>${badge(p.status)}</td><td>${dateTime(p.created_at)}</td>
    <td>${p.status === "suspended" ? html`<button class="btn btn--secondary btn--sm" data-a="restore" data-id="${p.id}">Restore</button>` : html`<button class="btn btn--secondary btn--sm" data-a="suspend" data-id="${p.id}">Suspend</button>`}</td></tr>`)) : empty("package", "No products", "Nothing matches.")}${pager(pg(query), pages(r.total), r.total, "product")}`);
  wire(main, "/manage/products", query);
  on(main, "click", "[data-a]", (e, b) => act(`${label(b.dataset.a)} this listing`, "Write the reason. The seller is told.", label(b.dataset.a), "api_admin_product_action", { p_id: b.dataset.id, p_action: b.dataset.a }, reload));
}

async function events({ main, query, reload }) {
  const [r, sales] = await Promise.all([rpc("api_admin_events", { p_status: query.status || "", p_q: query.q || "", p_page: pg(query) }), rpc("api_admin_ticket_sales")]);
  page(main, "Events and tickets", "Ticket money is paid into the platform's PayChangu account, so each store's total below is what you owe that store.", "/manage/events", html`
    ${card("Ticket sales by store", sales.length ? table(["Store", "Owner", "Tickets sold", "Checked in", "Total collected"], sales.map((x) => html`<tr><td><a href="#/manage/stores/${x.store_id}">${x.store}</a></td><td>${x.owner}</td><td>${x.tickets}</td><td>${x.checked_in}</td><td><strong>${money(x.gross)}</strong></td></tr>`)) : html`<p class="muted" style="margin:0">No tickets sold yet.</p>`)}
    ${filterBar("", query, ["draft", "published", "cancelled", "suspended"])}${r.items.length ? table(["Event", "Store", "Starts", "Status", "Sold", ""], r.items.map((e) => html`<tr><td><a href="#/events/${e.slug}">${e.title}</a></td><td>${e.store.name}</td><td>${dateTime(e.starts_at)}</td><td>${badge(e.status)}${e.ended ? html` <span class="badge">Ended</span>` : ""}${e.ended && e.paid ? html` <span class="badge badge--brand">Paid out</span>` : ""}</td><td>${e.sold} of ${e.capacity}</td>
      <td>${e.status === "suspended" ? html`<button class="btn btn--secondary btn--sm" data-a="restore" data-id="${e.id}">Restore</button>` : ["published", "draft"].includes(e.status) ? html`<button class="btn btn--secondary btn--sm" data-a="suspend" data-id="${e.id}">Suspend</button>` : ""} ${e.ended ? html`<a class="btn btn--sm" href="#/manage/events/${e.id}/report">Report and payout</a>` : ""} ${e.status !== "cancelled" && !e.ended ? html`<a class="btn btn--secondary btn--sm" href="#/manage/events/${e.id}/edit">Edit tickets</a>` : ""}</td></tr>`)) : empty("calendar", "No events", "Events appear when store owners create them.")}${pager(pg(query), pages(r.total), r.total, "event")}`);
  wire(main, "/manage/events", query);
  on(main, "click", "[data-a]", (e, b) => act(`${label(b.dataset.a)} this event`, "Write the reason. The store owner is told.", label(b.dataset.a), "api_admin_event_action", { p_id: b.dataset.id, p_action: b.dataset.a }, reload));
}

async function eventReport({ main, params, reload }) {
  const r = await rpc("api_admin_event_report", { p_id: params.id });
  if (!r) { page(main, "Event not found", "", "/manage/events", html`<a class="btn" href="#/manage/events">Back</a>`); return; }
  const form = r.payout || !r.ended ? "" : card("Mark as paid", html`<form class="payout-form" id="pay-form" novalidate>
    <p class="help" style="margin:0">Pay ${r.store.name} <strong>${money(r.net)}</strong> from PayChangu first, then record it here. The store owner will see it as Received.</p>
    <div class="field"><label class="label" for="reference">PayChangu reference</label><input class="input" id="reference" name="reference" maxlength="80" required></div>
    <div class="field"><label class="label" for="channel">Sent by</label><select class="select" id="channel" name="channel">${Object.entries(CHANNELS).map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></div>
    <div class="field"><label class="label" for="account" id="acct-label">Phone number</label><input class="input" id="account" name="account" inputmode="numeric" maxlength="30" required></div>
    <div id="pay-error"></div><div><button class="btn" type="submit">Mark as paid</button></div></form>`);
  page(main, r.title, `${r.store.name} (${r.store.owner}). ${r.ended ? "This event has ended." : "This event has not ended yet."}`, "/manage/events", html`<p><a href="#/manage/events">Back to events</a></p>${card("Event report", reportBody(r))}${form}`);
  const f = main.querySelector("#pay-form"); if (!f) return;
  const sync = () => { main.querySelector("#acct-label").textContent = f.channel.value === "bank_transfer" ? "Bank account number" : "Phone number"; };
  f.channel.addEventListener("change", sync);
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault(); const d = formData(f), err = main.querySelector("#pay-error"); err.innerHTML = "";
    if (!await confirmDialog({ title: "Mark as paid?", body: `This records ${money(r.net)} as sent. It cannot be undone.`, confirm: "Mark as paid", danger: false })) return;
    try { await busy(f.querySelector("button"), () => rpc("api_admin_mark_event_paid", { p_id: r.id, p_reference: d.reference, p_channel: d.channel, p_account: d.account })); toast("Recorded as paid.", "success"); reload(); }
    catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); } });
}

async function editEvent({ main, params }) {
  const e = await rpc("api_admin_event", { p_id: params.id });
  if (!e) { page(main, "Event not found", "", "/manage/events", html`<a class="btn" href="#/manage/events">Back</a>`); return; }
  page(main, "Edit event and tickets", `${e.store.name}. Use this to correct mistakes. The store owner is told what you changed, and it is saved in the audit log.`, "/manage/events", html`<form class="stack" id="ae-form" novalidate>
    ${card("Event", html`<div class="field"><label class="label" for="title">Event name</label><input class="input" id="title" name="title" value="${e.title}" maxlength="120" required></div>
      <div class="field"><label class="label" for="venue">Venue</label><input class="input" id="venue" name="venue" value="${e.venue}" maxlength="160" required></div>
      <div class="grid-2"><div class="field"><label class="label" for="starts">Starts</label><input class="input" id="starts" name="starts" type="datetime-local" value="${toLocal(e.starts_at)}" required></div>
        <div class="field"><label class="label" for="ends">Ends</label><input class="input" id="ends" name="ends" type="datetime-local" value="${toLocal(e.ends_at)}"></div></div>`)}
    ${card("Tickets", html`<div class="stack">${e.types.map((t) => html`<div class="card stack" data-type="${t.id}"><strong>${t.name}</strong> <span class="muted">${t.sold} sold, admits ${t.admits}</span>
      <div class="grid-2"><div class="field"><label class="label">Price (MK)</label><input class="input" name="price" type="number" min="100" max="5000000" step="1" value="${t.price}" required></div>
        <div class="field"><label class="label">Number of tickets (at least ${t.sold})</label><input class="input" name="quantity" type="number" min="${t.sold}" max="100000" step="1" value="${t.quantity}" required></div></div></div>`)}</div>`)}
    ${card("Save", html`${e.status !== "published" ? html`<label class="radio-row"><input type="checkbox" name="publish" value="1" ${raw(["draft", "suspended"].includes(e.status) ? "checked" : "")}> Publish the event again so it shows in the marketplace</label>` : html`<p class="muted" style="margin:0">This event is published. Your changes show straight away.</p>`}
      <div class="field"><label class="label" for="reason">Reason (the store owner sees it)</label><input class="input" id="reason" name="reason" maxlength="300" required placeholder="e.g. The price was entered wrongly"></div>
      <div id="ae-error"></div><div class="cluster"><button class="btn" type="submit">Save changes</button><a class="btn btn--secondary" href="#/manage/events">Cancel</a></div>`)}</form>`);
  const form = main.querySelector("#ae-form");
  form.addEventListener("submit", async (ev) => { ev.preventDefault(); const d = formData(form), err = main.querySelector("#ae-error"); err.innerHTML = "";
    const types = [...form.querySelectorAll("[data-type]")].map((r) => ({ id: r.dataset.type, price: Number(r.querySelector("[name=price]").value), quantity: Number(r.querySelector("[name=quantity]").value) }));
    try { await busy(form.querySelector("button[type=submit]"), () => rpc("api_admin_edit_event", { p_id: e.id, p_title: d.title, p_venue: d.venue, p_starts_at: toIso(d.starts), p_ends_at: toIso(d.ends), p_types: types, p_publish: !!d.publish, p_reason: d.reason }));
      toast("Saved and recorded in the audit log.", "success"); nav("/manage/events"); } catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); } });
}

async function boosts({ main, reload }) {
  const list = await rpc("api_admin_boosts");
  page(main, "Boosts", "", "/manage/boosts", list.length ? html`${table(["Product", "Store", "Status", "Ends", "Payment", ""], list.map((x) => html`<tr><td>${x.product_title}</td><td>${x.store}</td><td>${badge(x.status)}</td><td>${x.status === "active" ? dateTime(x.expires_at) : ""}</td><td>${x.payment ? badge(x.payment.status) : ""}</td>
    <td>${["pending", "queued", "active"].includes(x.status) ? html`<button class="btn btn--secondary btn--sm" data-id="${x.id}">Cancel</button>` : ""}</td></tr>`))}` : empty("rocket", "No boosts", "Boosts appear when sellers request them."));
  on(main, "click", "[data-id]", (e, b) => act("Cancel this boost", "Write the reason. This is recorded in the audit log.", "Cancel boost", "api_admin_boost_cancel", { p_id: b.dataset.id }, reload));
}

async function payments({ main, query }) {
  const kind = query.kind === "tickets" ? "tickets" : "stores", event = kind === "tickets" ? query.event || null : null;
  const r = await rpc("api_admin_payments", { p_kind: kind, p_event: event, p_page: pg(query) });
  const tab = (k, l) => html`<a class="btn ${kind === k ? "" : "btn--secondary"} btn--sm" href="#/manage/payments?kind=${k}" ${raw(kind === k ? 'aria-current="page"' : "")}>${l}</a>`;
  const rows = (cols, items) => items.length ? table(cols, items) : empty("banknote", "No payments", "Nothing here yet.");
  const evCards = kind === "tickets" ? html`<div class="stats">${r.events.length ? r.events.map((e) => html`<a class="stat" href="#/manage/payments?kind=tickets&event=${e.id}" ${raw(event === e.id ? 'aria-current="true" style="border-color:var(--brand)"' : "")}><strong>${money(e.amount)}</strong><span>${e.title} (${e.payments} payment${e.payments === 1 ? "" : "s"})</span></a>`) : ""}</div>${event ? html`<p><a href="#/manage/payments?kind=tickets">Show all events</a></p>` : ""}` : "";
  const body = kind === "tickets"
    ? rows(["Reference", "Event", "Amount", "Confirmed by", "Date"], r.items.map((p) => html`<tr><td><a href="#/manage/payments/${p.id}">${p.reference}</a></td><td>${p.event}</td><td>${money(p.amount)}</td><td>${p.confirmed_via || ""}</td><td>${dateTime(p.created_at)}</td></tr>`))
    : rows(["Reference", "Store", "Purpose", "Amount", "Confirmed by", "Date"], r.items.map((p) => html`<tr><td><a href="#/manage/payments/${p.id}">${p.reference}</a></td><td>${p.store}</td><td>${label(p.purpose)}</td><td>${money(p.amount)}</td><td>${p.confirmed_via || ""}</td><td>${dateTime(p.created_at)}</td></tr>`));
  page(main, "Payments", "Successful payments only, confirmed by the payment provider.", "/manage/payments", html`<div class="cluster">${tab("stores", "Store payments")}${tab("tickets", "Ticket payments")}</div>${evCards}${body}${pager(pg(query), pages(r.total), r.total, "payment")}`);
  wire(main, "/manage/payments", query);
}

async function payment({ main, params, reload }) {
  const p = await rpc("api_admin_payment", { p_id: params.id });
  if (!p) { page(main, "Payment not found", "", "/manage/payments", html`<a class="btn" href="#/manage/payments">Back</a>`); return; }
  page(main, p.reference, `${label(p.purpose)} for ${p.store}`, "/manage/payments", html`${card("Details", html`<dl class="facts"><div><dt>Amount</dt><dd>${money(p.amount)} ${p.currency}</dd></div><div><dt>Status</dt><dd>${badge(p.status)}</dd></div><div><dt>Owner</dt><dd>${p.owner}</dd></div>
    <div><dt>Phone</dt><dd>${p.mobile_masked || ""}</dd></div><div><dt>Charge ID</dt><dd>${p.charge_id || ""}</dd></div><div><dt>Provider reference</dt><dd>${p.transaction_reference || ""}</dd></div><div><dt>Confirmed</dt><dd>${p.confirmed_at ? dateTime(p.confirmed_at) + " via " + p.confirmed_via : "No"}</dd></div></dl>
    ${p.status === "pending" ? html`<div><button class="btn btn--secondary btn--sm" data-rec>Reconcile manually</button><p class="help">Only if you have seen the money arrive in the PayChangu dashboard. You must enter the provider transaction reference and a reason. This is audited.</p></div>` : ""}`)}
    ${card("Provider events", p.events.length ? table(["Event", "Status", "Outcome", "When"], p.events.map((e) => html`<tr><td>${e.event_id}</td><td>${e.status}</td><td>${e.outcome}</td><td>${dateTime(e.at)}</td></tr>`)) : html`<p class="muted" style="margin:0">None.</p>`)}`);
  on(main, "click", "[data-rec]", async () => { const tx = prompt("Provider transaction reference from the PayChangu dashboard:"); if (!tx) return;
    const reason = await confirmDialog({ title: "Reconcile this payment", body: `Mark ${p.reference} as paid with provider reference ${tx}. This activates the store or boost and is permanent.`, confirm: "Reconcile", danger: true, reason: true }); if (!reason) return;
    try { await rpc("api_admin_reconcile", { p_id: p.id, p_txref: tx, p_reason: reason }); toast("Reconciled and audited.", "success"); reload(); } catch (x) { toast(x.message, "error"); } });
}

async function reports({ main, query, reload }) {
  const r = await rpc("api_admin_reports", { p_status: query.status || "open", p_page: pg(query) });
  page(main, "Reports", "", "/manage/reports", html`${filterBar("", { ...query, status: query.status || "open" }, ["open", "actioned", "dismissed"], false)}${r.items.length ? table(["About", "Reason", "Details", "By", "Status", "Date", ""], r.items.map((x) => html`<tr><td>${x.product ? html`<a href="#/manage/products?q=${encodeURIComponent(x.product.title)}">${x.product.title}</a>` : html`<a href="#/manage/stores/${x.store?.id}">${x.store?.name || "Store"}</a>`}</td><td>${label(x.reason)}</td><td>${x.details}</td><td>${x.reporter}</td><td>${badge(x.status)}</td><td>${dateTime(x.created_at)}</td>
    <td>${x.status === "open" ? html`<div class="cluster"><button class="btn btn--secondary btn--sm" data-r="actioned" data-id="${x.id}">Actioned</button><button class="btn btn--ghost btn--sm" data-r="dismissed" data-id="${x.id}">Dismiss</button></div>` : x.admin_note}</td></tr>`)) : empty("flag", "No reports", "Nothing to review.")}${pager(pg(query), pages(r.total), r.total, "report")}`);
  wire(main, "/manage/reports", query);
  on(main, "click", "[data-r]", (e, b) => act(`Mark as ${b.dataset.r}`, "Write a short note about what you decided.", label(b.dataset.r), "api_admin_report_action", { p_id: Number(b.dataset.id), p_status: b.dataset.r, __r: "p_note" }, reload, false));
}

async function audit({ main, query }) {
  const r = await rpc("api_admin_audit", { p_page: pg(query) });
  page(main, "Audit log", "Append-only: entries cannot be changed or deleted.", "/manage/audit", html`${table(["When", "Who", "Action", "Target", "Reason"], r.items.map((a) => html`<tr><td>${dateTime(a.at)}</td><td>${a.actor}</td><td>${a.action}</td><td>${a.target_type} ${a.target_id}</td><td>${a.reason}</td></tr>`))}${pager(pg(query), pages(r.total), r.total, "entry")}`);
  wire(main, "/manage/audit", query);
}

export function register(route) {
  route("/manage", overview, "admin"); route("/manage/users", users, "admin"); route("/manage/stores", stores, "admin"); route("/manage/stores/:id", store, "admin");
  route("/manage/products", products, "admin"); route("/manage/events", events, "admin"); route("/manage/events/:id/edit", editEvent, "admin"); route("/manage/events/:id/report", eventReport, "admin"); route("/manage/boosts", boosts, "admin"); route("/manage/payments", payments, "admin"); route("/manage/payments/:id", payment, "admin");
  route("/manage/reports", reports, "admin"); route("/manage/audit", audit, "admin");
}
