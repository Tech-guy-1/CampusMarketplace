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

/** 4.8 (1.5k): a yellow star, the average out of 5, and how many reviews it is based on. */
export const countShort = (n) => { n = Number(n) || 0; return n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, "")}k` : String(n); };
export const stars = (st) => { const r = Number(st && st.rating) || 0, n = Number(st && st.reviews) || 0;
  return html`<span class="rating" title="${r.toFixed(1)} out of 5 from ${n} review${n === 1 ? "" : "s"}"><span class="rating__star ${n ? "is-on" : ""}">${icon("star", 14)}</span><strong>${r.toFixed(1)}</strong><span class="muted">(${countShort(n)})</span></span>`; };
export const deliveryBadge = (p) => p.delivery === "free" ? html`<span class="badge badge--success">${icon("truck", 12)} Free delivery</span>` : html`<span class="badge">${icon("map-pin", 12)} Self pickup</span>`;
export const favButton = (p) => html`<button class="fav" type="button" data-fav="${p.id}" aria-pressed="${!!p.saved}">${icon("heart", 15)}<span>${p.saved ? "Saved to favourites" : "Add to favourites"}</span></button>`;

export function productCard(p) {
  return html`<article class="product-card">
    <a class="product-card__link" href="#/product/${p.slug}">
      <div class="thumb tone-${p.category?.tone || 1}">${thumb(p)}</div>
      <div class="product-card__body">
        <h3 class="product-card__title">${p.title}</h3>
        <div class="product-card__meta"><span>Qty ${p.stock}</span>${stars(p.stars)}</div>
        <div class="price">${money(p.price)}</div>
        <div class="cluster product-card__badges">${p.stock === 0 ? html`<span class="badge badge--danger">Sold out</span>` : html`<span class="badge">${CONDITIONS[p.condition]}</span>`}${deliveryBadge(p)}</div>
        <span class="product-card__store">${icon("store", 12)} ${p.store.name}${verifiedBadge(p.store.verified)}</span>
      </div></a>
    <div class="product-card__foot">${favButton(p)}</div></article>`;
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

export const avatarOf = (me, size = 32) => me.avatar_id
  ? html`<img class="avatar" src="${imgUrl(me.avatar_id, true)}" alt="" width="${size}" height="${size}">`
  : me.avatar_url ? html`<img class="avatar" src="${me.avatar_url}" alt="" width="${size}" height="${size}" referrerpolicy="no-referrer">`
  : html`<span class="avatar avatar--initials" style="width:${size}px;height:${size}px">${initials(me.full_name || me.email)}</span>`;

/** The menu a signed-in person sees. [path, label, icon, badge-key] */
export function navItems(me) {
  if (me.is_admin) return [["/manage", "Overview", "layout-dashboard"], ["/messages", "Messages", "messages-square", "m"], ["/manage/users", "Users", "users", "", "Manage"], ["/manage/stores", "Stores", "store", "", "Manage"],
    ["/manage/products", "Products", "package", "", "Manage"], ["/manage/events", "Events", "ticket", "", "Manage"], ["/manage/boosts", "Boosts", "zap", "", "Manage"], ["/manage/payments", "Payments", "credit-card", "", "Money and safety"],
    ["/manage/reports", "Reports", "flag", "", "Money and safety"], ["/manage/audit", "Audit log", "scroll-text", "", "Money and safety"], ["/profile", "Profile", "user", "", "You"]];
  const shop = "Shopping", you = "You";
  if (me.role === "seller") return [["/seller", "Dashboard", "layout-dashboard"], ["/seller/products", "Products", "package-open", "", "Your store"], ["/seller/orders", "Orders", "clipboard-list", "", "Your store"],
    ["/seller/events/new", "Create an event", "ticket", "", "Your store"], ["/seller/scan", "Scan tickets", "scan-line", "", "Your store"], ["/seller/boosts", "Boosts", "zap", "", "Your store"],
    ["/seller/stats", "Statistics", "chart-column", "", "Your store"], ["/seller/store", "Store settings", "settings", "", "Your store"],
    ["/marketplace", "Marketplace", "shopping-bag", "", shop], ["/account/orders", "My purchases", "shopping-cart", "", shop], ["/tickets", "My tickets", "ticket", "", shop], ["/account/saved", "Saved", "heart", "", shop],
    ["/messages", "Messages", "messages-square", "m", you], ["/account/notifications", "Notifications", "bell", "n", you], ["/profile", "Profile", "user", "", you]];
  return [["/account", "Home", "house"], ["/marketplace", "Marketplace", "shopping-bag", "", shop], ["/account/orders", "My orders", "package", "", shop], ["/tickets", "My tickets", "ticket", "", shop], ["/account/saved", "Saved", "heart", "", shop],
    ["/messages", "Messages", "messages-square", "m", you], ["/account/notifications", "Notifications", "bell", "n", you], ["/sell", "Open a store", "store", "", you], ["/profile", "Profile", "user", "", you]];
}
const tabs = (me) => me.is_admin ? [["/manage", "Overview", "layout-dashboard"], ["/messages", "Messages", "messages-square", "m"], ["/manage/stores", "Stores", "store"]]
  : me.role === "seller" ? [["/seller", "Dashboard", "layout-dashboard"], ["/marketplace", "Marketplace", "shopping-bag"], ["/messages", "Messages", "messages-square", "m"]]
  : [["/account", "Home", "house"], ["/marketplace", "Marketplace", "shopping-bag"], ["/messages", "Messages", "messages-square", "m"]];

/** Signed-in frame: a sidebar on large screens, a bottom bar and a slide-over menu on phones. No public header or footer. */
export function appNav(route) {
  const me = state.me, path = route || "/", badges = { m: Number(me.unread_messages), n: Number(me.unread_notifications) };
  const items = navItems(me);
  const best = items.filter(([p]) => (p === "/" ? path === "/" : path === p || path.startsWith(p + "/"))).sort((a, b) => b[0].length - a[0].length)[0];
  const cur = (p) => (best && best[0] === p ? 'aria-current="page"' : "");
  const bdg = (k) => (k && badges[k] ? html`<span class="count-badge">${badges[k]}</span>` : "");
  const link = ([p, l, i, k, g], n, all) => html`${g && (n === 0 || all[n - 1][4] !== g) ? html`<p class="appnav__group">${g}</p>` : ""}<a class="appnav__link" href="#${p}" title="${l}" ${raw(cur(p))}>${icon(i, 18)}<span>${l}</span>${bdg(k)}</a>`;
  const seen = new Set();
  const list = items.filter(([p, l]) => !seen.has(p + l) && seen.add(p + l));
  const menuBadge = badges.n + (me.is_admin ? 0 : 0);
  return html`<aside class="appnav" id="appnav" aria-label="Main menu">
    <button class="appnav__toggle" type="button" data-side-toggle aria-label="Collapse or expand the menu" title="Collapse or expand the menu">${icon("menu", 20)}</button>
    <a class="appnav__brand" href="#${me.is_admin ? "/manage" : me.role === "seller" ? "/seller" : "/account"}"><img src="img/logo.svg" alt="" width="27" height="32"><span>${SITE_NAME}</span></a>
    <nav class="appnav__list">${list.map((it, n) => link(it, n, list))}</nav>
    <a class="appnav__me" href="#/profile" ${raw(path === "/profile" ? 'aria-current="page"' : "")}>${avatarOf(me, 36)}<span><strong>${me.full_name || "Your profile"}</strong><small>${me.is_admin ? "Administrator" : me.role === "seller" ? "Store owner" : "Buyer"}</small></span></a>
  </aside><div class="appnav__scrim" data-menu-close></div>
  <nav class="tabbar" aria-label="Quick menu">${tabs(me).map(([p, l, i, k]) => html`<a class="tabbar__item" href="#${p}" ${raw(cur(p) || (p === "/" && path === "/" ? 'aria-current="page"' : ""))}>${icon(i, 22)}<span>${l}</span>${bdg(k)}</a>`)}
    <button class="tabbar__item" type="button" data-menu-open aria-controls="appnav" aria-label="Open the full menu">${icon("menu", 22)}<span>Menu</span>${menuBadge ? html`<span class="count-badge">${menuBadge}</span>` : ""}</button></nav>`;
}
