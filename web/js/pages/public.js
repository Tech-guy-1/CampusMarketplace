import { setTitle } from "../ui.js";
// Pages anyone can open, plus sign-in, becoming a seller, and paying.
import { rpc, fn, imgUrl, state, uploadPicture, loadMe, SITE_NAME } from "../api.js";
import { html, raw, icon, money, esc, date, CONDITIONS, toast, on, busy, formData, nav, plural, badge, label, confirmDialog } from "../ui.js";
import { stars, deliveryBadge, favButton, countShort, productCard, verifiedBadge, storeMark, thumb, empty, pageHeader, alertBox } from "../components.js";
import { renderTickets, eventCard } from "./events.js";

const RECENT_KEY = "campus.recent";
export const recentIds = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch { return []; } };
const rememberViewed = (id) => { try { localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...recentIds().filter((x) => x !== id)].slice(0, 20))); } catch { /* private mode */ } };

async function home({ main }) {
  setTitle("Buy and sell on campus");
  const d = await rpc("api_home");
  const cats = d.categories;
  main.innerHTML = html`
<section class="hero"><div class="container"><div class="hero__grid hero__grid--center"><div>
  <p class="eyebrow">Student-run stores</p><h1>Buy and sell on campus, with people nearby.</h1>
  <p class="hero__lead">Textbooks, electronics, furniture and more from stores run by students. Search the marketplace, compare listings and meet on campus.</p>
  <div class="quick-links" aria-label="Popular categories">${cats.slice(0, 5).map((c) => html`<a class="chip" href="#/marketplace?category=${c.slug}">${c.name}</a>`)}</div></div>
</div>
  <div class="stats"><div class="stat"><strong>${d.stats.listings}</strong><span>Active listings</span></div><div class="stat"><strong>${d.stats.stores}</strong><span>Student stores</span></div><div class="stat"><strong>${cats.length}</strong><span>Categories</span></div></div>
</div></section>
<section class="band"><div class="container"><div class="section-head"><div><h2>Browse by category</h2><p>Jump straight to what you need.</p></div></div>
  <div class="category-grid">${cats.map((c) => html`<a class="category-tile tone-${c.tone}" href="#/marketplace?category=${c.slug}"><span class="category-tile__icon">${icon(c.icon, 20)}</span><span><strong>${c.name}</strong><span>${plural(c.count, "listing")}</span></span></a>`)}</div></div></section>
${d.boosted.length ? html`<section class="band" aria-label="Trending now"><div class="container"><div class="section-head"><div><h2>Trending now 🔥</h2></div><a class="btn btn--secondary" href="#/marketplace">See all ${icon("arrow-right", 16, "icon--nudge")}</a></div>
  <div class="product-grid">${d.boosted.map((p) => productCard(p))}</div></div></section>` : ""}
<section class="band band--clean why" aria-labelledby="why-h"><div class="container"><div class="section-title"><p class="eyebrow">Made for MUST</p><h2 id="why-h">Why Students Love Campus Marketplace</h2><p>Your WhatsApp groups are great for chatting. Not so great for shopping.</p></div>
  <div class="why-grid">${[
    ["layout-grid", "Everything in One Place", "No more hopping between WhatsApp groups. Products and services from fellow students, all in one marketplace."],
    ["zap", "Find What You Need Faster", "Browse by category and skip the endless scrolling through chats and adverts."],
    ["megaphone", "More Visibility for Student Businesses", "Your business gets its own space. Your adverts stay put instead of sinking under unrelated messages."],
    ["graduation-cap", "Built for Campus Life", "Designed around MUST students, so buyers and sellers on campus find each other easily."],
    ["package-open", "Discover Hidden Gems", "Find cool products, cheap services and student businesses your usual groups never showed you."],
    ["list-checks", "Less Noise, More Business", "No random chats, jokes or lecture talk getting between you and what you came for."],
  ].map(([i, t, d]) => html`<article class="why-card"><span class="why-card__icon">${icon(i, 24)}</span><h3>${t}</h3><p>${d}</p></article>`)}</div>
  <p class="why__close">Whether you're looking to buy, sell or discover something new, your campus marketplace is just a click away.</p></div></section>
<section class="band band--clean how" aria-labelledby="how-h"><div class="container"><div class="section-title"><p class="eyebrow">Simple as 1, 2, 3</p><h2 id="how-h">How it works</h2></div><ol class="how-grid">
  <li class="how-card"><span class="how-card__num">1</span><span class="how-card__icon">${icon("search", 24)}</span><h3>Browse</h3><p>Search by keyword or filter by category, condition and price to find what you need.</p></li>
  <li class="how-card"><span class="how-card__num">2</span><span class="how-card__icon">${icon("store", 24)}</span><h3>Check the store</h3><p>Every listing belongs to a store. Open its page to see what else it sells.</p></li>
  <li class="how-card"><span class="how-card__num">3</span><span class="how-card__icon">${icon("handshake", 24)}</span><h3>Meet on campus</h3><p>Arrange a handover in a public campus spot and inspect the item before you pay.</p></li></ol></div></section>
<section class="band"><div class="container"><div class="cta-card"><div><h2>Have something to sell?</h2><p>Create an account, open a store under your business or brand name, and list your first product.</p></div>
  ${state.me ? (state.me.role === "seller" ? html`<a class="btn btn--lg" href="#/seller">Go to seller dashboard ${icon("arrow-right", 18, "icon--nudge")}</a>` : html`<a class="btn btn--lg" href="#/sell">Become a seller ${icon("arrow-right", 18, "icon--nudge")}</a>`)
  : html`<a class="btn btn--lg" href="#/signin?mode=signup">Create an account ${icon("arrow-right", 18, "icon--nudge")}</a>`}</div></div></section>`;
}

async function marketplace({ main, query }) {
  setTitle("Marketplace");
  const cats = await rpc("api_categories");
  const f = { q: query.q || "", category: query.category || "", condition: query.condition || "", min: query.min || "", max: query.max || "", sort: query.sort || "newest", page: Number(query.page) || 1 };
  // Trending now comes first. The full list (search, categories, all products) opens when the person asks for it, or when they search or filter.
  const browsing = query.browse === "1" || !!(f.q || f.category || f.condition || f.min || f.max || f.page > 1 || query.sort);
  main.innerHTML = html`<section class="page"><div class="container">${pageHeader("Marketplace", "Student-run stores, all in one place.")}<div id="top-host"></div>
  <div class="browse-bar">${browsing ? html`<a class="btn btn--secondary" href="#/marketplace">${icon("chevron-up", 16)} Hide all products</a>` : html`<a class="btn" id="show-all" href="#/marketplace?browse=1">${icon("layout-grid", 16)} Show all products</a>`}</div>
  <div id="browse" ${raw(browsing ? "" : "hidden")}>
  <div class="shop"><details class="filters" open><summary>${icon("sliders-horizontal", 18)} Filters</summary>
    <form id="filter-form"><div class="field"><label class="label" for="q">Search</label><div class="search-field">${icon("search", 18)}<input class="input" id="q" type="search" name="q" value="${f.q}" placeholder="Books, laptops, desks" autocomplete="off" maxlength="100"></div></div>
      <div class="field"><label class="label" for="f-cat">Category</label><select class="select" id="f-cat" name="category"><option value="">All categories</option>${cats.map((c) => html`<option value="${c.slug}" ${raw(f.category === c.slug ? "selected" : "")}>${c.name}</option>`)}</select></div>
      <div class="field"><label class="label" for="f-cond">Condition</label><select class="select" id="f-cond" name="condition"><option value="">Any condition</option>${Object.entries(CONDITIONS).map(([v, l]) => html`<option value="${v}" ${raw(f.condition === v ? "selected" : "")}>${l}</option>`)}</select></div>
      <fieldset class="filter-group"><legend>Price (MK)</legend><div class="price-range"><input class="input" type="number" name="min" min="0" step="1" inputmode="numeric" placeholder="Min" aria-label="Minimum price" value="${f.min}"><input class="input" type="number" name="max" min="0" step="1" inputmode="numeric" placeholder="Max" aria-label="Maximum price" value="${f.max}"></div></fieldset>
      <button class="btn btn--block" type="submit">Apply filters</button></form></details>
    <div id="results" aria-live="polite"></div></div></div></div></section>`;
  const results = main.querySelector("#results"), form = main.querySelector("#filter-form");
  // Trending now is always the first thing on the page. Event tickets show when the Tickets and events category is open.
  // Event tickets show in the tickets category (whatever its address is).
  const tixCat = cats.find((c) => /ticket|event/i.test(c.slug + " " + c.name)), isTix = (tixCat && f.category === tixCat.slug) || f.category === "tickets-and-events";
  Promise.all([rpc("api_trending").catch(() => []), isTix ? rpc("api_events", { p_q: "", p_page: 1 }).catch(() => ({ items: [], failed: true })) : { items: [] }]).then(([tr, ev]) => {
    const host = main.querySelector("#top-host"); if (!host) return;
    host.innerHTML = (tr.length ? html`<section aria-labelledby="tr-h" class="stack" style="margin-bottom:var(--space-5)"><h2 id="tr-h" style="margin:0">Trending now 🔥</h2><div class="product-grid">${tr.map((p) => productCard(p))}</div></section>`.toString() : "")
      + (ev.items.length ? html`<section aria-labelledby="ev-h" class="stack" style="margin-bottom:var(--space-5)"><div class="cluster" style="justify-content:space-between"><h2 id="ev-h" style="margin:0">Event tickets</h2><a href="#/events">See all events</a></div><div class="event-grid" style="margin-top:0">${ev.items.map(eventCard)}</div></section>`.toString() : ev.failed ? html`<p class="muted">Event tickets could not load. Please refresh the page.</p>`.toString() : "");
  });
  const go = (extra = {}) => { const v = { ...formData(form), sort: f.sort, ...extra }; const qs = new URLSearchParams(Object.entries(v).filter(([, x]) => x !== "" && x != null && !(x === "newest") && !(x === 1))); qs.set("browse", "1"); nav("/marketplace?" + qs); };
  form.addEventListener("submit", (e) => { e.preventDefault(); go({ page: 1 }); });
  form.addEventListener("change", (e) => { if (e.target.tagName === "SELECT") go({ page: 1 }); });
  if (!browsing) return;
  results.innerHTML = html`<p class="muted">Loading...</p>`;
  let r;
  try { r = await rpc("api_products", { p_q: f.q, p_category: f.category, p_condition: f.condition, p_min: f.min === "" ? null : Number(f.min), p_max: f.max === "" ? null : Number(f.max), p_sort: f.sort, p_page: f.page, p_size: 12 }); }
  catch (e) { results.innerHTML = alertBox("error", "circle-alert", e.message); return; }
  results.innerHTML = html`<div class="results-bar"><span class="results-count">${plural(r.total, "listing")}</span>
    <label class="sort"><span class="visually-hidden">Sort by</span><select class="input" id="sort"><option value="newest" ${raw(f.sort === "newest" ? "selected" : "")}>Newest first</option><option value="price_asc" ${raw(f.sort === "price_asc" ? "selected" : "")}>Price: low to high</option><option value="price_desc" ${raw(f.sort === "price_desc" ? "selected" : "")}>Price: high to low</option></select></label></div>
    ${r.items.length ? html`<div class="product-grid">${r.items.map((p) => productCard(p))}</div>` : empty("search-x", "No listings match", "Try a different search term, widen the price range or clear a filter.", html`<a class="btn btn--secondary" href="#/marketplace">Clear all filters</a>`)}
    ${r.pages > 1 ? html`<nav class="pagination" aria-label="Pages">${f.page > 1 ? html`<button class="btn btn--secondary btn--sm" data-page="${f.page - 1}">Previous</button>` : ""}<span>Page ${f.page} of ${r.pages}</span>${f.page < r.pages ? html`<button class="btn btn--secondary btn--sm" data-page="${f.page + 1}">Next</button>` : ""}</nav>` : ""}`;
  results.querySelector("#sort").addEventListener("change", (e) => { f.sort = e.target.value; go({ page: 1 }); });
  on(results, "click", "[data-page]", (e, b) => go({ page: Number(b.dataset.page) }));
}

/** "Message the seller": opens (or reuses) a conversation, then shows it. */
export async function askSeller(target) {
  if (!state.me) { nav(`/signin?next=${encodeURIComponent(location.hash.slice(1))}`); return; }
  const body = await confirmDialog({ title: "Message the seller", body: "Ask about the item, agree a time or place, or tell them you want to place an order.", confirm: "Send message", reason: true, fieldLabel: "Your message" });
  if (!body) return;
  try { const r = await rpc("api_start_conversation", { p_product: target.product || null, p_store: target.store || null, p_body: body }); nav(`/messages/${r.ref}`); } catch (x) { toast(x.message, "error"); }
}
async function product({ main, params, reload }) {
  const p = await rpc("api_product", { p_slug: params.slug });
  if (!p) { main.innerHTML = html`<div class="container page"><h1>Listing not found</h1><p class="muted">It may have been removed or is no longer available.</p><a class="btn" href="#/marketplace">Back to the marketplace</a></div>`; return; }
  setTitle(p.title); rememberViewed(p.id);
  const me = state.me, imgs = p.images, token = crypto.randomUUID();
  const orderBox = p.stock === 0 ? html`<p class="help" style="margin:0">This product is sold out.</p>`
    : p.is_owner ? html`<p class="help" style="margin:0">This is your listing. <a href="#/seller/products/${p.id}/edit">Edit it</a>.</p>`
    : p.status !== "active" ? html`<p class="help" style="margin:0">This listing is not published.</p>`
    : me && me.is_admin ? html`<p class="help" style="margin:0">Administrator accounts cannot place orders.</p>`
    : me ? html`<form class="card stack" id="order-form"><h2 class="card__title">Order this item</h2>
        <div class="field"><label class="label" for="quantity">Quantity</label><input class="input" id="quantity" name="qty" type="number" min="1" max="${p.stock}" value="1" required></div>
        <fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label">Handover</legend>
          <label style="display:flex;gap:.5rem;align-items:center"><input type="radio" name="fulfilment" value="collection" checked> Collection${p.store_info.location ? ` (${p.store_info.location})` : ""}</label>
          <label style="display:flex;gap:.5rem;align-items:center"><input type="radio" name="fulfilment" value="delivery"> Delivery (arranged with the seller)</label></fieldset>
        <div class="field"><label class="label" for="note">Additional instructions <span class="optional">optional</span></label><textarea class="textarea" id="note" name="note" rows="3" maxlength="500"></textarea></div>
        <div id="order-error"></div>
        <button class="btn btn--lg btn--block" type="submit">${icon("shopping-cart", 18)} Place order</button>
        <p class="help" style="margin:0">Placing an order sends a request to the seller and opens a conversation. It is not a payment: you pay nothing here, and the total is calculated by the server from the current price.</p></form>`
    : html`<a class="btn btn--lg btn--block" href="#/signin?next=${encodeURIComponent("/product/" + p.slug)}">${icon("shopping-cart", 18)} Sign in to order</a>`;
  main.innerHTML = html`<section class="page"><div class="container">
  <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="#/marketplace">Marketplace</a>${icon("chevron-right", 14)}<a href="#/marketplace?category=${p.category.slug}">${p.category.name}</a>${icon("chevron-right", 14)}<span aria-current="page">${p.title}</span></nav>
  <div class="detail"><div class="stack">
    <div class="thumb thumb--lg tone-${p.category.tone}">${imgs.length ? html`<img src="${imgUrl(imgs[0])}" alt="${p.title}" data-gallery-main fetchpriority="high" decoding="async">` : icon(p.category.icon, 44)}</div>
    ${imgs.length > 1 ? html`<div class="gallery-thumbs" role="list">${imgs.map((id, i) => html`<button class="gallery-thumb" type="button" role="listitem" data-gallery-src="${imgUrl(id)}" aria-current="${i === 0}" aria-label="Show photo ${i + 1}"><img src="${imgUrl(id, true)}" alt="" loading="lazy"></button>`)}</div>` : ""}</div>
  <div class="detail__info"><div class="cluster"><span class="badge badge--brand">${p.category.name}</span><span class="badge">${CONDITIONS[p.condition]}</span>${deliveryBadge(p)}
    ${p.stock > 0 ? html`<span class="badge badge--success">${p.stock} in stock</span>` : html`<span class="badge badge--danger">Sold out</span>`}</div>
    <h1>${p.title}</h1><div class="cluster">${stars(p.stars)}<a href="#" data-to-reviews>${Number(p.stars.reviews) ? "Read reviews" : "Be the first to review"}</a></div><p class="price price--xl" style="margin:0">${money(p.price)}</p>
    ${orderBox}
    ${!p.is_owner && p.status === "active" && !(me && me.is_admin) ? html`<button class="btn btn--secondary btn--block" type="button" data-ask>${icon("messages-square", 16)} Message the seller</button>` : ""}
    ${me && !p.is_owner ? html`<div class="cluster"><button class="btn btn--secondary btn--sm" type="button" data-save aria-pressed="${p.saved}">${icon("heart", 14)} <span>${p.saved ? "Saved" : "Save"}</span></button>
      <button class="btn btn--ghost btn--sm" type="button" data-report>${icon("flag", 14)} Report this listing</button></div>` : ""}
    <a class="seller-box" href="#/store/${p.store_info.slug}">${storeMark(p.store_info.name, p.store_info.logo)}<span><strong>${p.store_info.name}${verifiedBadge(p.store_info.verified)}</strong><span>${p.store_info.location || "On campus"}</span>${stars(p.store_stars)}</span></a>
    <div><h2 style="font-size:var(--text-lg)">Description</h2><p class="prose" style="white-space:pre-line">${p.description || "No description."}</p></div>
    <dl class="facts"><div><dt>Category</dt><dd>${p.category.name}</dd></div><div><dt>Condition</dt><dd>${CONDITIONS[p.condition]}</dd></div><div><dt>Listed</dt><dd>${date(p.created_at)}</dd></div><div><dt>Sold by</dt><dd>${p.store_info.name}${verifiedBadge(p.store_info.verified)}</dd></div></dl>
    <p class="safety">${icon("shield-check", 18)}<span>Meet in a public campus location, check the item before you pay, and keep payment details private.</span></p></div></div>
  <section class="band reviews" id="reviews" aria-labelledby="rv-h"><div class="section-head"><div><h2 id="rv-h">Reviews</h2><div class="cluster">${stars(p.stars)}<span class="muted">${Number(p.stars.reviews) ? "" : "No reviews yet"}</span></div></div></div>
    <div class="reviews__grid"><div class="stack" id="review-list">${p.reviews_list.length ? p.reviews_list.map((r) => html`<article class="review"><div class="review__top"><strong>${r.name}</strong><span class="review__stars" aria-label="${r.rating} out of 5 stars">${[1, 2, 3, 4, 5].map((n) => html`<span class="rating__star ${n <= r.rating ? "is-on" : ""}">${icon("star", 14)}</span>`)}</span></div>${r.comment ? html`<p style="margin:.25rem 0 0">${r.comment}</p>` : ""}<span class="muted review__date">${date(r.at)}</span></article>`) : html`<p class="muted">Bought this? Tell others what you think.</p>`}</div>
      ${p.is_owner ? html`<p class="muted">You cannot review your own product.</p>` : html`<form class="card stack" id="review-form" novalidate><h3 style="margin:0">Leave a review</h3>
        <fieldset class="field star-pick" style="border:0;padding:0;margin:0"><legend class="label">Your rating</legend><div class="star-pick__row">${[5, 4, 3, 2, 1].map((n) => html`<label><input type="radio" name="rating" value="${n}" required><span class="rating__star" title="${n} star${n > 1 ? "s" : ""}">${icon("star", 26)}</span></label>`)}</div></fieldset>
        <div class="field"><label class="label" for="rv-name">Your name</label><input class="input" id="rv-name" name="name" maxlength="40" autocomplete="name" required></div>
        <div class="field"><label class="label" for="rv-phone">Phone number</label><input class="input" id="rv-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="e.g. 0999 123 456" required><span class="help">Used only to stop duplicate reviews. It is never shown to anyone.</span></div>
        <div class="field"><label class="label" for="rv-comment">Comment <span class="optional">optional</span></label><textarea class="textarea" id="rv-comment" name="comment" maxlength="500" rows="3"></textarea></div>
        <div id="rv-error"></div><button class="btn" type="submit">Post review</button></form>`}</div></section>
  ${p.related.length ? html`<div class="band" style="margin-top:var(--space-7)"><div class="section-head"><h2>More in ${p.category.name}</h2></div><div class="product-grid">${p.related.map((r) => productCard(r))}</div></div>` : ""}
  </div></section>`;
  on(main, "click", "[data-gallery-src]", (e, b) => { main.querySelector("[data-gallery-main]").src = b.dataset.gallerySrc; main.querySelectorAll("[data-gallery-src]").forEach((x) => x.setAttribute("aria-current", String(x === b))); });
  on(main, "click", "[data-to-reviews]", (e) => { e.preventDefault(); main.querySelector("#reviews").scrollIntoView({ behavior: "smooth" }); });
  const rf = main.querySelector("#review-form");
  if (rf) rf.addEventListener("submit", async (e) => { e.preventDefault(); const d = formData(rf), box = main.querySelector("#rv-error"); box.innerHTML = "";
    if (!d.rating) { box.innerHTML = alertBox("error", "circle-alert", "Choose 1 to 5 stars.").toString(); return; }
    try { await busy(rf.querySelector("button[type=submit]"), () => rpc("api_add_review", { p_product: p.id, p_name: d.name, p_phone: d.phone, p_rating: Number(d.rating), p_comment: d.comment || "" }));
      toast("Thank you. Your review is posted.", "success"); reload(); } catch (x) { box.innerHTML = alertBox("error", "circle-alert", x.message).toString(); } });
  on(main, "click", "[data-ask]", () => askSeller({ product: p.id }));
  const form = main.querySelector("#order-form");
  if (form) form.addEventListener("submit", async (e) => {
    e.preventDefault(); const d = formData(form), err = main.querySelector("#order-error"); err.innerHTML = "";
    try {
      const r = await busy(form.querySelector("button[type=submit]"), () => rpc("api_place_order", { p_product: p.id, p_qty: Number(d.qty), p_fulfilment: d.fulfilment, p_note: d.note || "", p_token: token }));
      toast("Order placed. The seller has been told.", "success"); nav(`/account/orders/${r.number}`);
    } catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); }
  });
  on(main, "click", "[data-save]", async (e, b) => { try { const r = await rpc("api_toggle_saved", { p_product: p.id }); b.setAttribute("aria-pressed", r.saved); b.querySelector("span").textContent = r.saved ? "Saved" : "Save"; toast(r.saved ? "Saved to your list." : "Removed from your saved list.", "success"); } catch (x) { toast(x.message, "error"); } });
  on(main, "click", "[data-report]", async () => {
    const d = document.getElementById("dialog");
    d.innerHTML = html`<form method="dialog" class="stack" id="report-form"><h2 class="card__title">Report this listing</h2>
      <div class="field"><label class="label" for="r-reason">Reason</label><select class="input" id="r-reason" name="reason"><option value="scam">Looks like a scam</option><option value="prohibited">Prohibited item</option><option value="misleading">Misleading or fake</option><option value="offensive">Offensive</option><option value="other">Something else</option></select></div>
      <div class="field"><label class="label" for="r-details">Details <span class="optional">optional</span></label><textarea class="textarea" id="r-details" rows="3" maxlength="1000"></textarea></div>
      <div class="cluster" style="justify-content:flex-end"><button class="btn btn--secondary" value="no" formnovalidate>Cancel</button><button class="btn" value="yes">Send report</button></div></form>`.toString();
    d.onclose = async () => { if (d.returnValue !== "yes") return; try { await rpc("api_report", { p_kind: "product", p_target: p.id, p_reason: d.querySelector("#r-reason").value, p_details: d.querySelector("#r-details").value }); toast("Thank you. Our team will review this listing.", "success"); } catch (x) { toast(x.message, "error"); } d.returnValue = ""; };
    d.showModal();
  });
}

async function store({ main, params }) {
  const s = await rpc("api_store", { p_slug: params.slug });
  if (!s) { main.innerHTML = html`<div class="container page"><h1>Store not found</h1><a class="btn" href="#/marketplace">Back to the marketplace</a></div>`; return; }
  setTitle(s.name);
  main.innerHTML = html`<section class="page"><div class="container">
  <div class="store-hero">${storeMark(s.name, s.logo)}<div><h1 style="margin:0">${s.name}${verifiedBadge(s.verified)}</h1><div class="cluster" style="margin-top:.25rem">${stars(s.stars)}<span class="muted">store rating</span></div><p class="muted" style="margin:.25rem 0">${s.description}</p>
    <div class="cluster"><span class="badge">${plural(s.products.length, "listing")}</span>${s.location ? html`<span class="badge">${icon("map-pin", 12)} ${s.location}</span>` : ""}<span class="badge">Open since ${date(s.since)}</span></div></div></div>
  ${!(state.me && (state.me.is_admin || (state.me.store && state.me.store.slug === s.slug))) ? html`<p><button class="btn btn--secondary btn--sm" type="button" data-ask-store>${icon("messages-square", 14)} Message this store</button></p>` : ""}
  ${state.me ? html`<p><button class="btn btn--ghost btn--sm" type="button" data-report-store>${icon("flag", 14)} Report this store</button></p>` : ""}
  <div class="section-head"><h2>Listings</h2></div>
  ${s.products.length ? html`<div class="product-grid">${s.products.map((p) => productCard(p))}</div>` : empty("package-open", "No listings yet", "This store has not published anything yet.")}</div></section>`;
  on(main, "click", "[data-ask-store]", () => askSeller({ store: s.id }));
  on(main, "click", "[data-report-store]", async () => {
    const reason = await confirmDialog({ title: "Report this store", body: "Tell us briefly what is wrong. Our team reviews every report.", confirm: "Send report", reason: true });
    if (!reason) return;
    try { await rpc("api_report", { p_kind: "store", p_target: s.id, p_reason: "other", p_details: reason }); toast("Thank you. Our team will review this store.", "success"); } catch (x) { toast(x.message, "error"); }
  });
}

const legalPage = (name, title) => async ({ main }) => {
  setTitle(title);
  const r = await fetch(`legal/${name}.html`); if (!r.ok) throw new Error("Could not load this page.");
  main.innerHTML = await r.text();
};

// ---- becoming a seller -------------------------------------------------------------------
async function sell({ main }) {
  setTitle("Open a store");
  const mine = await rpc("api_my_store");
  if (mine) return nav(mine.status === "pending_payment" && mine.registration_payment ? `/pay/${mine.registration_payment.reference}` : "/seller");
  main.innerHTML = html`<section class="page"><div class="container"><div class="onboard"><div class="onboard__intro"><p class="eyebrow">Sell on ${SITE_NAME}</p><h1>Open your store</h1>
    <p class="lead">Every seller has a store under a business or brand name. Choose a name that is yours, add a short description, then pay the one-time registration fee of ${money(500)} to go live.</p>
    <ul class="check"><li>${icon("badge-check", 18)} A blue verified badge once the fee is confirmed</li><li>${icon("package", 18)} List as many products as you like</li><li>${icon("messages-square", 18)} Chat with buyers about their orders</li></ul></div>
  <form class="card stack onboard__form" id="store-form" novalidate><h2 class="card__title">Store details</h2>
    <div class="field"><label class="label" for="name">Business or brand name</label><input class="input" id="name" name="name" maxlength="60" required autocomplete="off"><div class="name-status-wrap" aria-live="polite"><span id="name-status"></span></div></div>
    <div class="field"><label class="label" for="description">Short description</label><textarea class="textarea" id="description" name="description" rows="3" maxlength="300" required></textarea><p class="help" style="margin:0"><span id="count">0</span>/300 (at least 10)</p></div>
    <div class="field"><label class="label" for="location">Where on campus <span class="optional">optional</span></label><input class="input" id="location" name="location" maxlength="80" placeholder="e.g. Main campus H1R20 / City campus"></div>
    <div class="field"><span class="label">Logo <span class="optional">optional</span></span><div class="logo-field"><div class="logo-preview" id="logo-preview"></div><div class="logo-field__controls"><label class="btn btn--secondary btn--sm" for="logo">${icon("image-plus", 14)} Choose a picture</label><span class="logo-field__input"><input id="logo" type="file" accept="image/png,image/jpeg,image/webp"></span><span class="help">PNG, JPEG or WebP.</span></div></div></div>
    <div id="store-error"></div><button class="btn btn--lg" type="submit">Continue to payment ${icon("arrow-right", 18, "icon--nudge")}</button></form></div></div></section>`;
  const form = main.querySelector("#store-form"), status = main.querySelector("#name-status"); let timer, logoFile = null, nameOk = false;
  form.name.addEventListener("input", () => {
    clearTimeout(timer); status.innerHTML = ""; nameOk = false;
    if (form.name.value.trim().length < 3) return;
    timer = setTimeout(async () => { try { const r = await rpc("api_check_store_name", { p_name: form.name.value }); nameOk = r.available; status.innerHTML = html`<span class="name-status ${r.available ? "name-status--ok" : "name-status--bad"}">${icon(r.available ? "circle-check" : "circle-x", 14)} ${r.available ? "Available" : "Already taken"}</span>`.toString(); } catch { /* shown on submit */ } }, 400);
  });
  form.description.addEventListener("input", () => { main.querySelector("#count").textContent = form.description.value.length; });
  form.logo.addEventListener("change", () => { logoFile = form.logo.files[0] || null; main.querySelector("#logo-preview").innerHTML = logoFile ? `<img alt="" src="${URL.createObjectURL(logoFile)}">` : ""; });
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); const d = formData(form), err = main.querySelector("#store-error"); err.innerHTML = "";
    try {
      await busy(form.querySelector("button[type=submit]"), async () => {
        const logo = logoFile ? await uploadPicture(logoFile, { side: 400, thumb: 128 }) : null;
        const r = await rpc("api_create_store", { p_name: d.name, p_description: d.description, p_location: d.location || "", p_logo: logo });
        loadMe().catch(() => {}); // refreshes the role in the background; the seller pages also check it
        nav(`/pay/${r.payment}`);
      });
    } catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); }
  });
}

// ---- paying with mobile money (STK push) --------------------------------------------------
async function showTickets(main, reference) {
  const host = main.querySelector("#tix-after"); if (!host) return;
  try { const r = await rpc("api_my_tickets"); const mine = r.tickets.filter((t) => t.reference === reference);
    if (!mine.length) { host.innerHTML = html`<p class="muted">Your tickets are being prepared. Open <a href="#/tickets">My tickets</a> in a moment.</p>`; return; }
    await renderTickets(host, mine); } catch (x) { host.innerHTML = alertBox("error", "circle-alert", x.message); }
}
async function pay({ main, params, onLeave }) {
  setTitle("Pay");
  const draw = async () => {
    const p = await rpc("api_payment", { p_reference: params.reference });
    if (!p) { main.innerHTML = html`<div class="container page"><h1>Payment not found</h1><a class="btn" href="#/">Home</a></div>`; return null; }
    const what = p.purpose === "store_registration" ? "Store registration fee" : p.purpose === "ticket" ? "Event tickets" : "Product boost";
    main.innerHTML = html`<section class="page"><div class="container" style="max-width:40rem">${pageHeader(what, "", "Payment")}
    <ol class="pay-steps" aria-label="Progress"><li class="is-done"><span>${icon("check", 14)}</span>Order</li><li class="${p.status === "successful" ? "is-done" : "is-now"}"><span>${p.status === "successful" ? icon("check", 14) : "2"}</span>Pay</li><li class="${p.status === "successful" ? "is-now is-done" : ""}"><span>${p.status === "successful" ? icon("check", 14) : "3"}</span>${p.purpose === "ticket" ? "Your ticket" : "Done"}</li></ol>
    <div class="card stack pay-card"><div class="pay-amount"><span class="muted">Total to pay</span><strong>${money(p.amount)}</strong></div><dl class="facts"><div><dt>Amount</dt><dd>${money(p.amount)} (${p.currency})</dd></div><div><dt>Store</dt><dd>${p.store}</dd></div>${p.product ? html`<div><dt>${p.purpose === "ticket" ? "Tickets" : "Product"}</dt><dd>${p.product}</dd></div>` : ""}<div><dt>Reference</dt><dd>${params.reference}</dd></div><div><dt>Status</dt><dd>${badge(p.status)}</dd></div></dl>
    ${p.status === "successful" && p.purpose === "ticket" ? html`<div class="success-burst" role="status"><span class="success-burst__icon">${icon("check", 28)}</span><div><strong>Payment confirmed</strong><br><span class="muted">Your ticket is ready below.</span></div></div>
      <p style="margin:0"><strong>Save your tickets now:</strong> take a screenshot of this page, or click the <strong>Download</strong> button under each ticket to save it as a picture.</p>
      ${alertBox("warning", "triangle-alert", html`<strong>Do not share your ticket online.</strong> Anyone who has the picture or the QR code can use it before you. Do not post it on WhatsApp status, Facebook or Instagram, and only show it at the door.`)}
      <div class="ticket-list" id="tix-after"><p class="muted">Loading your tickets...</p></div>${state.guest ? html`<p class="help" style="margin:0">You paid without an account, so these tickets are kept in this browser. Download them now so you never lose them.</p>` : html`<a class="btn btn--secondary" href="#/tickets">Go to My tickets</a>`}`
    : p.status === "successful" ? html`<div class="success-burst" role="status"><span class="success-burst__icon">${icon("check", 28)}</span><div><strong>Payment confirmed</strong><br><span class="muted">Thank you.</span></div></div><a class="btn" href="${p.purpose === "ticket" ? "#/tickets" : p.purpose === "store_registration" ? "#/seller" : "#/seller/boosts"}">${p.purpose === "ticket" ? "See my tickets" : p.purpose === "store_registration" ? "Go to your seller dashboard" : "Back to boosts"}</a>`
    : p.status === "pending" ? html`
      ${p.waiting ? html`<div class="waiting" role="status"><span class="waiting__ring" aria-hidden="true"></span><div><strong>Waiting for your approval</strong><br><span class="muted">A prompt was sent to ${p.mobile_masked}. Enter your mobile money PIN on that phone. This page updates by itself.</span></div></div>` : p.mobile_masked ? alertBox("warning", "clock", html`<strong>The prompt has expired.</strong> If you did not approve it, send a new one below. If you already paid, wait a minute.`) : ""}
      <form class="stack" id="pay-form"><fieldset class="field" style="border:0;padding:0;margin:0"><legend class="label">Pay with</legend>
        <div class="opt-row"><label class="opt"><input type="radio" name="operator" value="airtel" checked><span>${icon("smartphone", 18)} Airtel Money</span></label><label class="opt"><input type="radio" name="operator" value="tnm"><span>${icon("smartphone", 18)} TNM Mpamba</span></label></div></fieldset>
        <div class="field"><label class="label" for="mobile">Mobile money number</label><input class="input" id="mobile" name="mobile" type="tel" inputmode="tel" autocomplete="tel" placeholder="0991 234 567" required>
          <p class="help" style="margin:0">You will get a prompt on this phone to enter your PIN. The number can be different from your own.</p></div>
        <div id="pay-error"></div><button class="btn btn--lg" type="submit">${icon("smartphone", 18)} Pay ${money(p.amount)}</button></form>`
    : html`<p class="muted" style="margin:0">This payment is ${p.status}. ${p.purpose === "store_registration" ? html`<button class="btn btn--sm" data-retry-pay>Start a new payment</button>` : p.purpose === "ticket" ? html`<a href="#/events">Back to events</a> to order again.` : "Request a new boost from your dashboard."}</p>`}
    <p class="help pay-note" style="margin:0">${icon("lock", 14)} Payments are non-refundable to the extent the law allows. See the <a href="#/refunds">Refund Policy</a>.</p></div></div></section>`;
    if (p.status === "successful" && p.purpose === "ticket") showTickets(main, params.reference);
    return p;
  };
  let p = await draw(); if (!p) return;
  let timer = null;
  // Reopened the page after sending a prompt (or without a webhook)? Ask PayChangu once what happened.
  if (p.status === "pending" && p.mobile_masked) {
    try { const r = await fn("pay-status", { reference: params.reference }); if (r.status !== "pending") p = await draw(); } catch { /* the buttons below still work */ }
  }
  const poll = () => { clearTimeout(timer); if (p.status === "pending" && p.waiting) timer = setTimeout(async () => { try { const r = await fn("pay-status", { reference: params.reference }); if (r.status !== "pending") { toast(r.status === "successful" ? "Payment confirmed." : "The payment did not go through.", r.status === "successful" ? "success" : "error"); await refresh(); return; } p = await rpc("api_payment", { p_reference: params.reference }); if (!p.waiting) { await refresh(); return; } } catch { /* keep trying */ } poll(); }, 5000); };
  const refresh = async () => { p = await draw(); if (p) { poll(); wire(); } };
  const wire = () => {
    const form = main.querySelector("#pay-form");
    if (form) form.addEventListener("submit", async (e) => { e.preventDefault(); const d = formData(form), err = main.querySelector("#pay-error"); err.innerHTML = "";
      try { await busy(form.querySelector("button[type=submit]"), () => fn("pay-start", { reference: params.reference, mobile: d.mobile, operator: d.operator })); toast("Check your phone and enter your mobile money PIN to approve the payment.", "success"); await refresh(); }
      catch (x) { err.innerHTML = alertBox("error", "circle-alert", x.message); } });
    on(main, "click", "[data-retry-pay]", async () => { try { const r = await rpc("api_retry_registration_payment"); nav(`/pay/${r.payment}`); } catch (x) { toast(x.message, "error"); } });
  };
  wire(); poll(); onLeave(() => clearTimeout(timer));
}

export function register(route) {
  route("/", home); route("/marketplace", marketplace); route("/product/:slug", product); route("/store/:slug", store);
  route("/terms", legalPage("terms", "Terms of Use")); route("/privacy", legalPage("privacy", "Privacy Policy")); route("/refunds", legalPage("refunds", "Refund Policy"));
  route("/sell", sell, "auth"); route("/pay/:reference", pay, "auth");
}
