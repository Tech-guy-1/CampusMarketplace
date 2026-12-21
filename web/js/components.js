// Shared pieces of markup.
import { html, icon, raw, money, initials, CONDITIONS, esc } from "./ui.js";
import { imgUrl, state, SITE_NAME } from "./api.js";

export const verifiedBadge = (v) => v ? html`<span class="vbadge" role="img" aria-label="Verified store" title="Verified store: registration fee confirmed">${icon("badge-check", 18)}</span>` : "";
export const storeMark = (name, logo) => logo
  ? html`<span class="store-mark store-mark--logo"><img src="${imgUrl(logo, true)}" alt="" loading="lazy" decoding="async"></span>`
  : html`<span class="store-mark">${(name || "?")[0].toUpperCase()}</span>`;
export const thumb = (p) => p.cover
  ? html`<img src="${imgUrl(p.cover, true)}" alt="${p.title}" loading="lazy" decoding="async" width="320" height="240">`
  : icon(p.category?.icon || "tag", 44);

export function productCard(p, sponsored = false) {
  return html`<a class="product-card" href="#/product/${p.slug}">
    <div class="thumb tone-${p.category?.tone || 1}">${thumb(p)}</div>
    <div class="product-card__body">
      ${sponsored || p.boosted ? html`<span class="badge badge--brand">Sponsored</span>` : ""}
      <h3 class="product-card__title">${p.title}</h3>
      <span class="product-card__store">${icon("store", 12)} ${p.store.name}${verifiedBadge(p.store.verified)}</span>
      <div class="product-card__foot"><span class="price">${money(p.price)}</span>
        ${p.stock === 0 ? html`<span class="badge badge--danger">Sold out</span>` : html`<span class="badge">${CONDITIONS[p.condition]}</span>`}</div>
    </div></a>`;
}

export function header(route) {
  const me = state.me, path = route || "/";
  const cur = (p) => (path === p || (p !== "/" && path.startsWith(p)) ? 'aria-current="page"' : "");
  const unread = me ? Number(me.unread_messages) + Number(me.unread_notifications) : 0;
  return html`<header class="site-header"><div class="container site-header__inner">
    <a class="brand" href="#/"><img class="brand__logo" src="img/logo.svg" alt="" width="27" height="32"><span>${SITE_NAME}</span></a>
    <button class="btn btn--ghost btn--icon nav-toggle" type="button" data-nav-toggle aria-expanded="false" aria-controls="primary-nav" aria-label="Toggle navigation">${icon("menu", 20)}</button>
    <nav class="nav" id="primary-nav" data-nav aria-label="Primary">
      <a class="nav__link" href="#/" ${raw(path === "/" ? 'aria-current="page"' : "")}>Home</a>
      <a class="nav__link" href="#/marketplace" ${raw(cur("/marketplace"))}>Marketplace</a>
      ${me && me.role === "seller" ? html`<a class="nav__link" href="#/seller" ${raw(cur("/seller"))}>Seller dashboard</a>` : ""}
    </nav>
    <form class="header-search" role="search" data-search><label class="visually-hidden" for="header-q">Search listings</label>
      <div class="search-field">${icon("search", 16)}<input class="input" id="header-q" type="search" name="q" placeholder="Search listings" maxlength="100"></div></form>
    <div class="site-header__actions">${me ? html`
      ${me.role !== "seller" ? html`<a class="btn btn--secondary btn--sm" href="#/sell">${icon("store", 16)} Become a seller</a>` : ""}
      <details class="account-menu"><summary class="account-menu__trigger" aria-label="Account menu">
        ${me.avatar_url ? html`<img class="avatar" src="${me.avatar_url}" alt="" width="32" height="32" referrerpolicy="no-referrer">` : html`<span class="avatar avatar--initials">${initials(me.full_name || me.email)}</span>`}
        <span class="account-menu__name">${me.full_name || me.email}</span>${icon("chevron-down", 16)}</summary>
        <div class="account-menu__panel">
          <div class="account-menu__who"><strong>${me.full_name || "Your account"}</strong><span class="muted">${me.email}</span>
            <span class="badge ${me.role === "seller" ? "badge--brand" : ""}">${me.is_admin ? "Administrator" : me.role === "seller" ? "Seller" : "Buyer"}</span></div>
          <a class="btn btn--ghost btn--block account-menu__item" href="#/account">${icon("user", 16)} My account${unread ? html` <span class="count-badge">${unread}</span>` : ""}</a>
          ${me.is_admin ? html`<a class="btn btn--ghost btn--block account-menu__item" href="#/manage">${icon("shield-check", 16)} Administration</a>` : ""}
          ${me.role === "seller" ? html`<a class="btn btn--ghost btn--block account-menu__item" href="#/seller">${icon("layout-dashboard", 16)} Seller dashboard</a>
            ${me.store && me.store.status === "active" ? html`<a class="btn btn--ghost btn--block account-menu__item" href="#/store/${me.store.slug}">${icon("store", 16)} View my store</a>` : ""}`
            : html`<a class="btn btn--ghost btn--block account-menu__item" href="#/sell">${icon("store", 16)} Become a seller</a>`}
          <button class="btn btn--ghost btn--block account-menu__item" type="button" data-signout>${icon("log-out", 16)} Sign out</button>
        </div></details>` : html`
      <a class="btn btn--ghost" href="#/signin">Sign in</a><a class="btn" href="#/signin?mode=signup">Create account</a>`}</div>
  </div></header>`;
}

export const footer = () => html`<footer class="site-footer"><div class="container site-footer__inner">
  <span class="footer-brand"><img src="img/logo.svg" alt="" width="20" height="24">&copy; ${new Date().getFullYear()} ${SITE_NAME}</span>
  <nav class="footer-links" aria-label="Legal"><a href="#/terms">Terms</a><a href="#/privacy">Privacy</a><a href="#/refunds">Refund policy</a></nav></div></footer>`;

export const empty = (ic, title, text, action = "") => html`<div class="empty">${icon(ic, 40)}<h3>${title}</h3><p>${text}</p>${action}</div>`;
export const pageHeader = (title, sub = "", eyebrow = "") => html`<div class="page-header">${eyebrow ? html`<p class="eyebrow">${eyebrow}</p>` : ""}<h1>${title}</h1>${sub ? html`<p>${sub}</p>` : ""}</div>`;
export const alertBox = (kind, ic, body) => html`<div class="alert alert--${kind}" role="status">${icon(ic, 18)}<div class="alert__body">${body}</div></div>`;
export const loading = () => html`<div class="container page"><p class="muted" role="status">Loading...</p></div>`;
export const errorBox = (msg) => html`<div class="container page">${alertBox("error", "circle-alert", msg)}<p><button class="btn btn--secondary" type="button" data-retry>Try again</button></p></div>`;

export function pager(page, pages, total, label = "result") {
  if (pages <= 1) return "";
  return html`<nav class="pagination" aria-label="Pages"><span class="muted">${total} ${label}${total === 1 ? "" : "s"}</span>
    ${page > 1 ? html`<button class="btn btn--secondary btn--sm" data-page="${page - 1}">Previous</button>` : ""}
    <span>Page ${page} of ${pages}</span>
    ${page < pages ? html`<button class="btn btn--secondary btn--sm" data-page="${page + 1}">Next</button>` : ""}</nav>`;
}
