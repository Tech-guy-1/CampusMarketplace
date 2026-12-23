// Browser smoke test: the real static site, a real browser, the real SQL (through the REST stand-in). Run: node ui_smoke.js
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { token, pool, server } = require("./mock_rest");
const WEB = path.join(__dirname, "../web"), API = "http://127.0.0.1:54321", SITE = "http://127.0.0.1:8099";
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const mime = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const problems = [];
const ok = (c, m) => { if (!c) { problems.push(m); console.log("FAIL", m); } else console.log("ok  ", m); };

async function mkUser(email, name) {
  const id = crypto.randomUUID();
  await pool.query("insert into auth.users (id, email, raw_user_meta_data) values ($1,$2,$3)", [id, email, JSON.stringify({ full_name: name })]);
  return id;
}
(async () => {
  server(54321);
  const site = http.createServer((q, r) => { let p = path.join(WEB, decodeURIComponent(q.url.split("?")[0])); if (p.endsWith("/")) p += "index.html";
    fs.readFile(p, (e, d) => e ? (r.writeHead(404), r.end()) : (r.writeHead(200, { "Content-Type": mime[path.extname(p)] || "application/octet-stream" }), r.end(d))); }).listen(8099);
  const buyer = await mkUser("buyer@test.mw", "Bea Buyer"), seller = await mkUser("seller@test.mw", "Sam Seller"), admin = await mkUser("admin@test.mw", "Ada Admin");
  await pool.query("update profiles set is_admin = true where id = $1", [admin]);
  const browser = await chromium.launch();
  async function open(sub, email, width = 1200) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 } }), page = await ctx.newPage();
    page.on("console", (m) => { if (m.type() === "error" && !/favicon|403|404|Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`); });
    page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
    await page.route("**/js/config.js", (r) => r.fulfill({ contentType: "text/javascript", body: `window.CAMPUS_CONFIG={SUPABASE_URL:"${API}",SUPABASE_ANON_KEY:"anon",SITE_NAME:"Campus Marketplace"}` }));
    await page.route("**/functions/v1/img*", (r) => r.fulfill({ contentType: "image/png", body: PNG }));
    await page.route("**/functions/v1/pay-start", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true }) }));
    if (sub) await ctx.addInitScript(([s, e]) => location.protocol.startsWith("http") && localStorage.setItem("sb-127-auth-token", JSON.stringify({ access_token: s, refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86000, user: { id: e.id, email: e.email, aud: "authenticated" } })), [token(sub), { id: sub, email }]);
    return page;
  }
  const go = async (page, hash) => { await page.goto("about:blank"); await page.goto(`${SITE}/index.html#${hash}`); await page.waitForLoadState("networkidle"); await page.waitForFunction(() => !document.querySelector("main").innerText.startsWith("Loading"), null, { timeout: 8000 }).catch(() => {}); await page.waitForTimeout(150); };
  const text = async (page) => { await page.waitForFunction(() => !document.querySelector("main").innerText.startsWith("Loading"), null, { timeout: 8000 }).catch(() => {}); return page.locator("main").innerText(); };

  // ---- anonymous visitor
  let p = await open(null);
  for (const h of ["/", "/marketplace", "/marketplace?q=zzz", "/signin", "/signin?mode=signup", "/terms", "/privacy", "/refunds", "/store/nope", "/product/nope", "/nothing-here"]) {
    await go(p, h); ok((await text(p)).length > 20, `anon ${h} renders`);
  }
  await go(p, "/"); ok(/No listings yet/.test(await text(p)), "home shows empty state with no demo data");
  await go(p, "/account"); ok(/sign in/i.test(await p.locator("main").innerText()) || p.url().includes("signin"), "guarded page asks for sign-in");
  await go(p, "/terms"); ok(/visiongridmedia1@gmail.com/.test(await text(p)) && /\+265990458378/.test(await text(p)), "legal contact present");

  // ---- seller opens a store
  const s = await open(seller, "seller@test.mw");
  await go(s, "/sell"); ok(/Open your store/.test(await text(s)), "sell form shows");
  await s.fill("#name", "Sam Books"); await s.waitForSelector(".name-status--ok");
  await s.fill("#description", "Second hand textbooks for first years."); await s.click("#store-form button[type=submit]");
  await s.waitForURL(/#\/pay\//); await s.waitForSelector("#pay-form");
  ok(/MK500/.test(await text(s)), "pay page shows MK500");
  await go(s, "/seller"); ok(/not live yet/.test(await text(s)), "pending store explains payment is needed");
  const ref = (await pool.query("select reference from payments limit 1")).rows[0].reference;
  await pool.query("select svc_confirm_payment($1,$2,'test')", [ref, "TX1"]); // what the webhook does
  await go(s, "/seller"); ok(/Live products/.test(await text(s)), "store active after confirmed payment " + (await text(s)).slice(0,150).replace(/\n/g," "));
  await go(s, "/seller/products/new");
  await s.fill("#title", "Calculus textbook"); await s.fill("#description", "Barely used"); await s.fill("#price", "15000"); await s.selectOption("#category", { index: 1 }); await s.fill("#stock", "3");
  await s.click("#product-form button[type=submit]"); await s.waitForURL(/\/edit/); await s.waitForTimeout(400);
  ok(/Pictures/.test(await text(s)), "product saved, picture section shown");
  await go(s, "/seller/products"); ok(/Calculus textbook/.test(await text(s)), "product listed");

  // ---- buyer orders it
  const b = await open(buyer, "buyer@test.mw");
  await go(b, "/"); ok(/Calculus textbook/.test(await text(b)), "product on home");
  await go(b, "/marketplace?q=calculus"); ok(/1 listing/.test(await text(b)), "search finds it");
  await b.click(".product-card"); await b.waitForSelector("#order-form"); await b.fill("#quantity", "2"); await b.click("#order-form button[type=submit]");
  await b.waitForURL(/\/account\/orders\/CM-/); ok(/MK30,000/.test(await text(b)), "order total computed by server " + (await text(b)).slice(0,300).replace(/\n/g," "));
  const num = (await pool.query("select number from orders")).rows[0].number;
  for (const h of ["/account", "/account/orders", "/account/messages", `/account/messages/${num}`, "/account/saved", "/account/recent", "/account/notifications", "/account/profile"]) { await go(b, h); ok((await text(b)).length > 20, `buyer ${h}`); }
  await go(b, `/account/messages/${num}`); await b.fill("#body", "Is it still available?"); await b.click("#msg-form button[type=submit]"); await b.waitForSelector(".msg--mine");

  // ---- seller handles it
  await go(s, `/seller/orders/${num}`); await s.click("[data-to=accepted]"); await s.waitForTimeout(600); ok(/Accepted/.test(await text(s)), "seller accepted");
  for (const h of ["/seller", "/seller/orders", "/seller/messages", `/seller/messages/${num}`, "/seller/boosts", "/seller/stats", "/seller/store"]) { await go(s, h); ok((await text(s)).length > 20, `seller ${h}`); }
  await go(s, "/seller/boosts"); await s.click("#boost-form button"); await s.waitForURL(/#\/pay\//); ok(/Product boost|Boost/i.test(await text(s)), "boost leads to payment page " + (await text(s)).slice(0,150).replace(/\n/g," "));
  ok((await pool.query("select count(*)::int n from boosts where status='active'")).rows[0].n === 0, "boost not active before payment");

  // ---- buyer cannot reach seller/admin
  await go(b, "/manage"); ok(!/Confirmed revenue/.test(await text(b)), "buyer cannot see admin");

  // ---- admin
  const a = await open(admin, "admin@test.mw");
  const sid = (await pool.query("select id from stores")).rows[0].id, pid = (await pool.query("select id from payments limit 1")).rows[0].id;
  for (const h of ["/manage", "/manage/users", "/manage/stores", `/manage/stores/${sid}`, "/manage/products", "/manage/boosts", "/manage/payments", `/manage/payments/${pid}`, "/manage/reports", "/manage/audit"]) { await go(a, h); ok((await text(a)).length > 20 && !/permission|forbidden/i.test(await text(a)), `admin ${h}`); }


  // ---- email and password accounts (Supabase Auth is stubbed; the rest is the real site and database)
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
  const stub = async (pg, routes) => pg.route("**/auth/v1/**", async (r) => {
    const u = new URL(r.request().url()), key = r.request().method() + " " + u.pathname.replace("/auth/v1", "") + (u.searchParams.get("grant_type") ? "?" + u.searchParams.get("grant_type") : "");
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: CORS });
    const h = routes[key]; if (!h) return r.fulfill({ status: 404, headers: CORS, contentType: "application/json", body: "{}" });
    const [status, body] = typeof h === "function" ? h(r.request().postDataJSON?.() ?? {}) : h; seen.push(key);
    return r.fulfill({ status, headers: CORS, contentType: "application/json", body: JSON.stringify(body) });
  });
  const seen = [];
  const session = (id, email) => ({ access_token: token(id), refresh_token: "r", token_type: "bearer", expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86000, user: { id, email, aud: "authenticated", app_metadata: {}, user_metadata: {}, identities: [{ id }] } });
  const text2 = async (pg) => (await pg.locator("main").innerText()).replace(/\s+/g, " ");

  let e = await open(null);
  await go(e, "/signin"); let t = await text2(e);
  ok(/Sign in/.test(t) && /Email address/.test(t) && /Password/.test(t) && /Forgot password/.test(t) && !/Google/i.test(t), "login page has email and password, no Google button");
  await e.click("#login button[type=submit]"); ok(/Enter a valid email address/.test(await text2(e)) && /Enter your password/.test(await text2(e)), "login validates empty form");
  await e.click("[data-toggle=password]"); ok((await e.getAttribute("#password", "type")) === "text", "show password toggle works");

  await go(e, "/signin?mode=signup"); t = await text2(e);
  ok(/Full name/.test(t) && /WhatsApp number/.test(t) && /Confirm password/.test(t) && !/CUNIMA|PaCU/i.test(t), "signup page fields present, no copied names");
  await e.click("#signup button[type=submit]"); t = await text2(e);
  ok(/Enter your full name/.test(t) && /valid email/.test(t) && /Malawi number/.test(t) && /at least 8/.test(t), "signup validates empty form");
  await e.fill("#name", "Chisomo Banda"); await e.fill("#email", "chisomo@test.mw"); await e.fill("#whatsapp", "12345"); await e.fill("#password", "longenough1"); await e.fill("#confirm", "different1");
  await e.click("#signup button[type=submit]"); t = await text2(e); ok(/do not match/.test(t) && /Malawi number/.test(t), "signup flags mismatch and bad number");

  // verification required: no session comes back
  await stub(e, { "POST /signup": [200, { id: crypto.randomUUID(), aud: "authenticated", email: "chisomo@test.mw", identities: [{ id: "x" }] }], "POST /resend": [200, {}] });
  await e.fill("#whatsapp", "0990 063 000"); await e.fill("#confirm", "longenough1"); await e.click("#signup button[type=submit]");
  await e.waitForSelector(".auth__done"); ok(/Check your email/.test(await text2(e)) && /chisomo@test.mw/.test(await text2(e)), "signup asks to verify email");
  await e.click(".auth__done [data-resend] button"); await e.waitForTimeout(400); ok(seen.includes("POST /resend"), "resend verification calls the service");

  // already registered (the service answers with no identities)
  const e2 = await open(null); await stub(e2, { "POST /signup": [200, { id: crypto.randomUUID(), email: "chisomo@test.mw", identities: [] }] });
  await go(e2, "/signin?mode=signup"); await e2.fill("#name", "Chisomo Banda"); await e2.fill("#email", "chisomo@test.mw"); await e2.fill("#whatsapp", "0990063000"); await e2.fill("#password", "longenough1"); await e2.fill("#confirm", "longenough1");
  await e2.click("#signup button[type=submit]"); await e2.waitForSelector(".alert--error"); ok(/already has an account/.test(await text2(e2)), "duplicate email is explained without leaking");

  // verification switched off: a session comes back and the person is signed in at once
  const newId = await mkUser("new@test.mw", "New Person"); await pool.query("update profiles set whatsapp='265990063000' where id=$1", [newId]);
  const e3 = await open(null); await stub(e3, { "POST /signup": [200, session(newId, "new@test.mw")] });
  await go(e3, "/signin?mode=signup"); await e3.fill("#name", "New Person"); await e3.fill("#email", "new@test.mw"); await e3.fill("#whatsapp", "0990063000"); await e3.fill("#password", "longenough1"); await e3.fill("#confirm", "longenough1");
  await e3.click("#signup button[type=submit]"); await e3.waitForSelector(".appnav__me"); ok(/New Person/.test(await e3.locator("#appnav-host").innerText()), "signed in straight after sign-up when no verification is needed");
  await go(e3, "/profile"); ok((await e3.inputValue("#whatsapp")) === "0990063000", "profile shows the saved WhatsApp number");
  await e3.fill("#whatsapp", "0881234567"); await e3.click("#profile-form button[type=submit]"); await e3.waitForTimeout(500);
  ok((await pool.query("select whatsapp from profiles where id=$1", [newId])).rows[0].whatsapp === "265881234567", "profile saves a new WhatsApp number");
  await e3.fill("#whatsapp", "nope"); await e3.click("#profile-form button[type=submit]"); await e3.waitForSelector(".alert--error"); ok(/Malawi WhatsApp/.test(await text2(e3)), "profile rejects a bad number");

  // login
  const e4 = await open(null); let wrong = true;
  await stub(e4, { "POST /token?password": (b) => b.password === "right-pass-1" ? [200, session(buyer, "buyer@test.mw")] : b.password === "unverified1" ? [400, { code: 400, error_code: "email_not_confirmed", msg: "Email not confirmed" }] : [400, { code: 400, error_code: "invalid_credentials", msg: "Invalid login credentials" }], "POST /resend": [200, {}] });
  await go(e4, "/signin?next=%2Faccount%2Forders"); await e4.fill("#email", "buyer@test.mw"); await e4.fill("#password", "wrong-pass-1"); await e4.click("#login button[type=submit]");
  await e4.waitForSelector(".alert--error"); ok(/email or password is not correct/.test(await text2(e4)), "wrong password gives a plain message");
  await e4.fill("#password", "unverified1"); await e4.click("#login button[type=submit]"); await e4.waitForSelector("[data-resend] button"); ok(/verify your email/.test(await text2(e4)), "unverified email offers to resend the link");
  await e4.fill("#password", "right-pass-1"); await e4.click("#login button[type=submit]"); await e4.waitForURL(/#\/account\/orders/); await e4.waitForSelector("main h1"); ok(/My orders/.test(await e4.locator("main").innerText()), "login works and returns to the page asked for: " + (await text2(e4)).slice(0, 80));

  // forgot and reset password
  const e5 = await open(null); await stub(e5, { "POST /recover": [200, {}] });
  await go(e5, "/forgot-password"); await e5.fill("#email", "someone@test.mw"); await e5.click("#forgot button[type=submit]"); await e5.waitForSelector(".alert--success"); ok(/If an account exists/.test(await text2(e5)), "forgot password gives the same answer for any email");
  await go(e5, "/reset-password"); ok(/link has expired/.test(await text2(e5)), "reset page without a session says the link expired");
  const e6 = await open(buyer, "buyer@test.mw"); await stub(e6, { "PUT /user": [200, { id: buyer, email: "buyer@test.mw", aud: "authenticated" }] });
  await go(e6, "/reset-password"); await e6.fill("#password", "short"); await e6.fill("#confirm", "short"); await e6.click("#reset button[type=submit]"); ok(/at least 8/.test(await text2(e6)), "reset rejects a short password");
  await e6.fill("#password", "brand-new-pass1"); await e6.fill("#confirm", "brand-new-pass1"); await e6.click("#reset button[type=submit]"); await e6.waitForURL(/#\/account/); ok(seen.includes("PUT /user"), "reset saves the new password");

  // ---- app frame: no public header or footer once signed in; legal pages only from the profile
  const bp = await open(buyer, "buyer@test.mw"); await go(bp, "/"); await text(bp);
  ok((await bp.locator("#header").innerHTML()) === "" && (await bp.locator(".site-footer").count()) === 0, "signed-in users see no public header or footer");
  ok((await bp.locator(".appnav").count()) === 1 && (await bp.locator(".tabbar").count()) === 1, "signed-in users get the app menu and tab bar");
  ok(!/Terms|Privacy|Refund/.test(await bp.locator(".appnav").innerText()), "legal links are not in the menu");
  await go(bp, "/profile"); const prof = await text(bp);
  ok(/Terms of Use/.test(prof) && /Privacy Policy/.test(prof) && /Refund Policy/.test(prof) && (await bp.locator("#avatar-file").count()) === 1 && /Sign out/.test(prof), "profile has picture, legal links and sign out");
  const ap = await open(admin, "admin@test.mw");
  await go(ap, "/account"); await ap.waitForFunction(() => location.hash.startsWith("#/manage")); ok(true, "admin is sent away from /account");
  await go(ap, "/sell"); await ap.waitForFunction(() => location.hash.startsWith("#/manage")); ok(true, "admin cannot reach /sell");
  const anav = await ap.locator(".appnav").innerText();
  ok(!/My account|Open a store|Become a seller|My orders/.test(anav) && /Messages/.test(anav) && /Events/.test(anav) && /Profile/.test(anav), "admin menu has no account or seller items");
  await go(ap, "/profile"); await text(ap); ok((await ap.locator("#avatar-file").count()) === 1 && (await ap.inputValue("#name")) === "Ada Admin", "admin profile edits name, phone and picture");
  for (const h of ["/manage/events", "/messages"]) { await go(ap, h); ok((await text(ap)).length > 20, `admin ${h} renders`); }

  // ---- messaging: buyer asks about a listing, seller replies
  const slug = (await pool.query("select slug from products where status = 'active' order by created_at limit 1")).rows[0].slug;
  await go(bp, `/product/${slug}`); await text(bp); await bp.click("[data-ask]"); await bp.fill("#dlg-reason", "Is this still available this week?"); await bp.click("#dialog button[value=yes]");
  await bp.waitForURL(/#\/messages\/[0-9a-f-]{36}/); await bp.waitForSelector(".msg--mine"); ok(/still available/.test(await text(bp)), "buyer can message the seller from a listing");
  const sp0 = await open(seller, "seller@test.mw"); await go(sp0, "/messages"); ok(/Question/.test(await text(sp0)), "seller sees the buyer's question in Messages");
  await sp0.click(".inbox-row"); await sp0.waitForSelector("#msg-form"); await sp0.fill("#body", "Yes, come by Saturday."); await sp0.click("#msg-form button[type=submit]"); await sp0.waitForFunction(() => document.querySelectorAll(".msg--mine").length >= 1);
  ok(/come by Saturday/.test(await text(sp0)), "seller can reply");
  const store = (await pool.query("select id from stores where status = 'active' limit 1")).rows[0].id;
  await go(ap, `/manage/stores/${store}`); await text(ap); await ap.click("[data-msg]"); await ap.fill("#dlg-reason", "Please add a store description."); await ap.click("#dialog button[value=yes]");
  await ap.waitForURL(/#\/messages\/[0-9a-f-]{36}/); await ap.waitForSelector(".msg--mine"); ok(true, "admin can message a store owner");

  // ---- events and tickets, end to end
  const sp = await open(seller, "seller@test.mw"); await go(sp, "/seller/events"); ok(/Create an event/.test(await text(sp)), "seller events page");
  await go(sp, "/seller/events/new"); await text(sp);
  const soon = new Date(Date.now() + 14 * 864e5).toISOString().slice(0, 16);
  await sp.fill("#title", "Freshers Night"); await sp.fill("#venue", "Great Hall"); await sp.fill("#starts", soon);
  await sp.fill("[name=t_price]", "2000"); await sp.fill("[name=t_qty]", "50"); await sp.click("[data-add-row]");
  const rows = sp.locator("[data-row]"); await rows.nth(1).locator("[name=t_name]").fill("Couple"); await rows.nth(1).locator("[name=t_price]").fill("4500"); await rows.nth(1).locator("[name=t_qty]").fill("20"); await rows.nth(1).locator("[name=t_admits]").fill("2");
  await sp.check("input[name=design][value=berry]"); await sp.click("button[data-publish='1']");
  await sp.waitForURL(/#\/seller\/events\/[0-9a-f-]{36}$/); ok(/Freshers Night/.test(await text(sp)) && /Tickets sold/.test(await text(sp)), "seller can create and publish an event");
  const evSlug = (await pool.query("select slug from events limit 1")).rows[0].slug;
  await go(bp, "/events"); ok(/Freshers Night/.test(await text(bp)), "published event appears in Events");
  await go(bp, `/events/${evSlug}`); await text(bp); ok(/MK2,000/.test(await text(bp)) && /MK4,500/.test(await text(bp)) && /admits 2/i.test(await text(bp)), "event page shows both ticket prices");
  await bp.locator(".ticket-type").first().locator("select").selectOption("2"); await bp.locator(".ticket-type").first().locator("button[type=submit]").click(); await bp.waitForURL(/#\/pay\//);
  ok(/Event tickets/.test(await text(bp)) && /MK4,000/.test(await text(bp)), "buying tickets goes to a payment for the exact total");
  const tref = (await pool.query("select reference from payments where purpose = 'ticket'")).rows[0].reference;
  await go(bp, "/tickets"); ok(!/ticket__code/.test(await bp.content()) && /Waiting for payment/.test(await text(bp)), "no tickets before payment is confirmed");
  await pool.query("select svc_confirm_payment($1, 'TX-UI', 'verification')", [tref]);
  await go(bp, "/tickets"); await text(bp); ok((await bp.locator(".ticket").count()) === 2 && (await bp.locator(".ticket .ticket__qr svg").count()) === 2, "paid tickets appear with a QR code each");
  const code = (await pool.query("select code from tickets order by created_at limit 1")).rows[0].code;
  await go(sp, "/seller/scan"); await text(sp); await sp.fill("#code", code.toLowerCase()); await sp.click("button[data-mode=redeem]"); await sp.waitForSelector("#verdict .alert--success"); ok(/Valid/.test(await sp.locator("#verdict").innerText()), "scanner accepts a ticket");
  await sp.fill("#code", code); await sp.click("button[data-mode=redeem]"); await sp.waitForSelector("#verdict .alert--error"); ok(/Already used/.test(await sp.locator("#verdict").innerText()), "scanner refuses the same ticket twice");
  await go(sp, "/seller/events"); ok(/2 of 70/.test(await text(sp)), "seller sees how many tickets were sold");
  await go(ap, "/manage/events"); ok(/MK4,000/.test(await text(ap)), "admin sees ticket money per store");

  // ---- phone width: no sideways scroll
  const m = await open(buyer, "buyer@test.mw", 390);
  for (const h of ["/", "/marketplace", "/events", "/tickets", "/profile", "/account", "/account/orders", "/signin", "/signin?mode=signup", "/forgot-password"]) { await go(m, h); const w = await m.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(w[0] <= w[1], `390px no overflow ${h} (${w})`); }
  const ms = await open(seller, "seller@test.mw", 390);
  for (const h of ["/seller", "/seller/products", "/seller/orders", "/seller/events", "/seller/events/new", "/seller/scan", "/messages", "/events", "/tickets"]) { await go(ms, h); const w = await ms.evaluate(() => [document.documentElement.scrollWidth, innerWidth]); ok(w[0] <= w[1], `390px no overflow ${h} (${w})`); }

  await browser.close(); site.close();
  console.log(problems.length ? `\n${problems.length} PROBLEM(S):\n` + problems.join("\n") : "\nALL GOOD"); process.exit(problems.length ? 1 : 0);
})();
