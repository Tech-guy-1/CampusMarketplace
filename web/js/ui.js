// Small helpers: safe HTML templates, icons, money, dates, toasts, dialogs.
import { ICONS } from "./icons.js";

class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(String(s));
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);
const part = (v) => (v == null || v === false ? "" : v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join("") : esc(v));
/** Tagged template: every value is escaped unless it is already safe HTML (raw(), icon(), or another html``). */
export function html(strings, ...vals) {
  let out = strings[0];
  vals.forEach((v, i) => { out += part(v) + strings[i + 1]; });
  return new Safe(out);
}

export function icon(name, size = 16, cls = "") {
  return raw(`<svg class="icon ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICONS[name] || ICONS.tag}</svg>`);
}

export const money = (n) => "MK" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
const TZ = "Africa/Blantyre";
export const date = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: TZ });
export const dateTime = (d) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: TZ });
export const CONDITIONS = { new: "New", like_new: "Like new", good: "Good", fair: "Fair" };
export const initials = (name) => (name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
export const plural = (n, w) => `${n} ${w}${Number(n) === 1 ? "" : "s"}`;

export const STATUS_BADGE = { active: "badge--success", successful: "badge--success", completed: "badge--success", accepted: "badge--brand", ready: "badge--brand",
  pending: "badge--warning", pending_payment: "badge--warning", open: "badge--warning", draft: "", unavailable: "", expired: "",
  suspended: "badge--danger", rejected: "badge--danger", failed: "badge--danger", cancelled: "badge--danger", closed: "badge--danger", actioned: "badge--success", dismissed: "" };
export const label = (s) => String(s || "").replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
export const badge = (s) => html`<span class="badge ${STATUS_BADGE[s] || ""}">${label(s)}</span>`;

export function toast(message, kind = "info") {
  const box = document.getElementById("toasts");
  const el = document.createElement("div");
  el.className = `alert alert--${kind === "error" ? "error" : kind === "success" ? "success" : "info"} toast`;
  el.setAttribute("role", kind === "error" ? "alert" : "status");
  el.innerHTML = `<div class="alert__body"></div>`;
  el.firstChild.textContent = message;
  box.appendChild(el);
  setTimeout(() => el.remove(), kind === "error" ? 8000 : 4500);
}

export function confirmDialog({ title, body, confirm = "Confirm", danger = false, reason = false, fieldLabel = "Reason (at least 5 characters)" }) {
  return new Promise((resolve) => {
    const d = document.getElementById("dialog");
    d.innerHTML = html`<form method="dialog" class="stack"><h2 class="card__title">${title}</h2><p class="muted" style="margin:0">${body}</p>
      ${reason ? html`<div class="field"><label class="label" for="dlg-reason">${fieldLabel}</label><textarea class="textarea" id="dlg-reason" rows="3" maxlength="300" required></textarea></div>` : ""}
      <div class="cluster" style="justify-content:flex-end"><button class="btn btn--secondary" value="no" formnovalidate>Cancel</button>
      <button class="btn ${danger ? "btn--danger" : ""}" value="yes">${confirm}</button></div></form>`.toString();
    d.onclose = () => {
      const yes = d.returnValue === "yes";
      resolve(yes ? (reason ? d.querySelector("#dlg-reason").value.trim() : true) : null);
      d.returnValue = "";
    };
    d.showModal();
  });
}

/** Run an async action while a button shows its loading state. */
export async function busy(btn, fn) {
  if (btn) { btn.disabled = true; btn.dataset.loading = "true"; btn.setAttribute("aria-busy", "true"); }
  try { return await fn(); } finally { if (btn) { btn.disabled = false; btn.removeAttribute("data-loading"); btn.removeAttribute("aria-busy"); } }
}

/** Delegated events: on(root, "click", "[data-x]", (event, element) => ...). */
export function on(root, type, selector, handler) {
  root.addEventListener(type, (e) => { const t = e.target.closest(selector); if (t && root.contains(t)) handler(e, t); });
}
export const formData = (form) => Object.fromEntries(new FormData(form).entries());
export const nav = (path) => { location.hash = "#" + path; };

/** Sets the browser tab title. */
export const setTitle = (t) => { document.title = `${t} | ${(window.CAMPUS_CONFIG || {}).SITE_NAME || "Campus Marketplace"}`; };
