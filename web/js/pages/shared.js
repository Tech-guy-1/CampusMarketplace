// Pieces used by the buyer, seller and admin pages.
import { rpc, state } from "../api.js";
import { html, raw, icon, money, dateTime, date, badge, label, toast, on, busy, formData, nav, confirmDialog } from "../ui.js";
import { empty, pageHeader, alertBox, pager } from "../components.js";

/** Page with a side menu. items: [path, label, icon]; current: the path that is open. */
export const shell = (title, sub, items, current, body, eyebrow = "") => html`<section class="page"><div class="container">${pageHeader(title, sub, eyebrow)}
  <div class="admin-layout"><nav class="admin-nav" aria-label="Section menu">${items.map(([p, l, i]) => html`<a href="#${p}" ${raw(current === p ? 'aria-current="page"' : "")}>${icon(i, 16)} ${l}</a>`)}</nav>
  <div class="stack" style="min-width:0">${body}</div></div></div></section>`;

export const table = (head, rows) => html`<div class="table-wrap"><table class="table"><thead><tr>${head.map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>`;
export const card = (title, body) => html`<div class="card stack">${title ? html`<h2 class="card__title">${title}</h2>` : ""}${body}</div>`;

const STEPS = { pending: "Order placed", accepted: "Accepted by the seller", ready: "Ready for handover", completed: "Completed", rejected: "Rejected by the seller", cancelled: "Cancelled" };
export const timeline = (o) => html`<ol class="timeline"><li><strong>Order placed</strong> <span class="muted">${dateTime(o.created_at)}</span></li>
  ${o.events.map((e) => html`<li><strong>${STEPS[e.to] || label(e.to)}</strong> <span class="muted">${dateTime(e.at)}, by the ${e.by}</span>${e.reason ? html`<br><span class="muted">Reason: ${e.reason}</span>` : ""}</li>`)}</ol>`;

export const orderFacts = (o) => html`<dl class="facts"><div><dt>Order</dt><dd>${o.number}</dd></div><div><dt>Status</dt><dd>${badge(o.status)}</dd></div>
  <div><dt>Item</dt><dd>${o.product_slug ? html`<a href="#/product/${o.product_slug}">${o.product_title}</a>` : o.product_title}</dd></div>
  <div><dt>Quantity</dt><dd>${o.quantity} x ${money(o.unit_price)}</dd></div><div><dt>Total (pay the seller directly)</dt><dd><strong>${money(o.total)}</strong></dd></div>
  <div><dt>Handover</dt><dd>${o.fulfilment === "delivery" ? "Delivery" : "Collection"}</dd></div><div><dt>Placed</dt><dd>${dateTime(o.created_at)}</dd></div></dl>
  ${o.note ? html`<p class="muted" style="white-space:pre-line;margin:0">Instructions: ${o.note}</p>` : ""}`;

/** Chat view for one order. base: "/account/messages" or "/seller/messages". */
export async function conversationPage({ main, params, onLeave }, base, items, title) {
  let c = await rpc("api_conversation", { p_number: params.number, p_after: 0 });
  if (!c) { main.innerHTML = html`<div class="container page"><h1>Conversation not found</h1><a class="btn" href="#${base}">Back</a></div>`; return; }
  const all = [...c.messages];
  const bubbles = () => all.length ? all.map((m) => html`<div class="msg ${m.mine ? "msg--mine" : ""}"><div style="white-space:pre-wrap">${m.body}</div><div class="msg__meta">${dateTime(m.at)}</div></div>`) : html`<p class="muted">No messages yet. Say hello.</p>`;
  main.innerHTML = shell(`Order ${c.number}`, `${c.product_title}, with ${c.other}`, items, base, html`
    <div class="card"><div class="thread" id="thread" tabindex="0" aria-live="polite">${bubbles()}</div>
    <form id="msg-form" class="stack"><label class="visually-hidden" for="body">Message</label><textarea class="textarea" id="body" name="body" rows="3" maxlength="2000" required placeholder="Write a message"></textarea><div id="msg-error"></div>
    <div class="cluster" style="justify-content:space-between"><a href="#${c.role === "buyer" ? "/account/orders/" : "/seller/orders/"}${c.number}">View order</a><button class="btn" type="submit">${icon("send", 16)} Send</button></div></form></div>`);
  const thread = main.querySelector("#thread"), form = main.querySelector("#msg-form"); thread.scrollTop = thread.scrollHeight;
  const add = (list) => { if (!list.length) return; const stick = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 60; all.push(...list); thread.innerHTML = bubbles().toString(); if (stick) thread.scrollTop = thread.scrollHeight; };
  const lastId = () => (all.length ? all[all.length - 1].id : 0);
  const timer = setInterval(async () => { if (document.hidden) return; try { const r = await rpc("api_conversation", { p_number: params.number, p_after: lastId() }); if (r) add(r.messages); } catch { /* retry next tick */ } }, 5000);
  onLeave(() => clearInterval(timer));
  form.addEventListener("submit", async (e) => { e.preventDefault(); const body = form.body.value.trim(); if (!body) return; main.querySelector("#msg-error").innerHTML = "";
    try { await busy(form.querySelector("button[type=submit]"), () => rpc("api_send_message", { p_number: params.number, p_body: body })); form.body.value = ""; const r = await rpc("api_conversation", { p_number: params.number, p_after: lastId() }); add(r.messages); }
    catch (x) { main.querySelector("#msg-error").innerHTML = alertBox("error", "circle-alert", x.message); } });
}

export async function inboxPage({ main }, base, items) {
  const list = await rpc("api_conversations");
  main.innerHTML = shell("Messages", "Conversations about your orders.", items, base, list.length ? html`<div class="stack">${list.map((c) => html`<a class="inbox-row ${c.unread ? "inbox-row--unread" : ""}" href="#${base}/${c.number}">
    <span><strong>${c.other}</strong> <span class="muted">about ${c.product_title} (${c.number})</span><br><span class="muted">${c.last || "No messages yet"}</span></span>${c.unread ? html`<span class="count-badge">${c.unread}</span>` : icon("chevron-right", 16)}</a>`)}</div>`
    : empty("messages-square", "No conversations yet", "A conversation opens automatically when an order is placed."));
}
export { rpc, state, toast, on, busy, formData, nav, confirmDialog, money, date, dateTime, badge, label, html, raw, icon, empty, alertBox, pager, pageHeader };
