// Database tests: the real migrations on PostgreSQL, called the way the browser and Edge Functions call them.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execSync } = require("node:child_process");
const { rpc, pool } = require("./mock_rest");

const as = (sub, role = "authenticated") => ({ role, sub });
const fails = async (p, code, text) => {
  await assert.rejects(p, (e) => { assert.equal(e.code, code, e.message); if (text) assert.match(e.message, text); return true; });
};
const webp = (n = 300) => Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP"), Buffer.alloc(n, 7)]).toString("base64");
let U = {};
const user = async (name) => {
  const r = await pool.query("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [`${name}@x.test`, { full_name: name }]);
  return r.rows[0].id;
};
const img = async (sub) => (await rpc("api_upload_image", { p_data: webp(), p_thumb: webp(120) }, as(sub))).id;
const money = async (reference, tx = "TX-" + Math.random()) => rpc("svc_confirm_payment", { p_reference: reference, p_txref: tx, p_via: "verification" }, as("", "service_role"));

test.before(async () => {
  execSync(`${__dirname}/reset_db.sh`, { stdio: "inherit" });
  for (const n of ["seller", "buyer", "other", "admin"]) U[n] = await user(n);
  await pool.query("update profiles set is_admin = true where id = $1", [U.admin]);
});
test.after(() => pool.end());

test("signing up creates a buyer profile", async () => {
  const r = await pool.query("select role, is_admin, full_name from profiles where id = $1", [U.buyer]);
  assert.deepEqual(r.rows[0], { role: "buyer", is_admin: false, full_name: "buyer" });
});

test("email sign-up keeps name and a valid WhatsApp number, and ignores bad input", async () => {
  const mk = async (email, meta) => (await pool.query("insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id", [email, meta])).rows[0].id;
  const a = await mk("a@x.test", { full_name: "  Chisomo Banda  ", whatsapp: "0990 063 000" });
  const b = await mk("b@x.test", { full_name: "x".repeat(300), whatsapp: "12345", role: "seller", is_admin: true });
  const c = await mk("c@x.test", { full_name: "Plus", whatsapp: "+265 880 111 222" });
  const row = async (id) => (await pool.query("select full_name, whatsapp, role, is_admin from profiles where id = $1", [id])).rows[0];
  assert.deepEqual(await row(a), { full_name: "Chisomo Banda", whatsapp: "265990063000", role: "buyer", is_admin: false });
  const rb = await row(b); assert.equal(rb.full_name.length, 80); assert.equal(rb.whatsapp, ""); assert.equal(rb.role, "buyer"); assert.equal(rb.is_admin, false);
  assert.equal((await row(c)).whatsapp, "265880111222");
  const me = await rpc("api_me", {}, as(a)); assert.equal(me.whatsapp, "265990063000");
  await rpc("api_update_profile", { p_name: "Chisomo B", p_whatsapp: "0881234567" }, as(a));
  assert.deepEqual(await row(a), { full_name: "Chisomo B", whatsapp: "265881234567", role: "buyer", is_admin: false });
  await assert.rejects(rpc("api_update_profile", { p_name: "Chisomo B", p_whatsapp: "abc" }, as(a)), /Malawi WhatsApp/);
  await rpc("api_update_profile", { p_name: "Only name" }, as(a)); assert.equal((await row(a)).whatsapp, "265881234567");
  await assert.rejects(rpc("api_update_profile", { p_name: "" }, as(a)), /Enter your name/);
});

test("browsers cannot touch tables or private functions", async () => {
  const denied = async (role, sql) => {
    const c = await pool.connect();
    try { await c.query("begin"); await c.query(`set local role ${role}`); await assert.rejects(c.query(sql), /permission denied/, `${role}: ${sql}`); }
    finally { await c.query("rollback"); c.release(); }
  };
  for (const role of ["anon", "authenticated"]) {
    for (const sql of ["select * from products", "select * from payments", "select * from images", "update profiles set is_admin = true",
      "select svc_confirm_payment('x', 'y', 'z')", "select write_audit(null, 'a', 'b', 'c', 'd')", "select svc_expire_boosts()", "select rl('x', 1, 1)"]) await denied(role, sql);
  }
  await fails(rpc("api_my_orders", {}, { role: "anon" }), "42501");
  await fails(rpc("api_admin_overview", {}, { role: "anon" }), "42501");
  assert.ok(Array.isArray(await rpc("api_categories", {}, { role: "anon" })));
  assert.equal((await rpc("api_categories", {}, { role: "anon" })).length, 8);
});

test("store registration: unique name, pending until paid, then active and verified", async () => {
  await fails(rpc("api_create_store", { p_name: "ab", p_description: "A fine store for textbooks", p_location: "" }, as(U.seller)), "PT400");
  await fails(rpc("api_create_store", { p_name: "Good Store", p_description: "short", p_location: "" }, as(U.seller)), "PT400");
  const logo = await img(U.seller);
  const s = await rpc("api_create_store", { p_name: "Campus Books", p_description: "Second hand textbooks for every faculty.", p_location: "Chancellor College", p_logo: logo }, as(U.seller));
  assert.match(s.payment, /^CMP-[0-9A-F]{16}$/);
  assert.equal((await rpc("api_check_store_name", { p_name: "campus  BOOKS" }, as(U.buyer))).available, false);
  await fails(rpc("api_create_store", { p_name: "campus books", p_description: "Another store with the same name", p_location: "" }, as(U.other)), "PT400", /taken/);
  await fails(rpc("api_create_store", { p_name: "Second Store", p_description: "A second store for the same owner", p_location: "" }, as(U.seller)), "PT400", /already have/);
  const mine = await rpc("api_my_store", {}, as(U.seller));
  assert.equal(mine.status, "pending_payment"); assert.equal(mine.verified, false);
  assert.equal(Number(mine.registration_payment.amount), 500); assert.equal(mine.registration_payment.currency, "MWK");
  assert.equal((await rpc("api_store", { p_slug: "campus-books" }, { role: "anon" })), null);
  await fails(rpc("api_my_products", {}, as(U.seller)), "PT403");
  await fails(rpc("api_save_product", { p_id: null, p_title: "Calculus", p_description: "", p_price: 1000, p_category: 1, p_condition: "good", p_stock: 1, p_status: "active" }, as(U.seller)), "PT403");
  // a browser can never confirm a payment
  await fails(rpc("svc_confirm_payment", { p_reference: s.payment, p_txref: "t", p_via: "x" }, as(U.seller)), "42501");
  assert.equal((await money(s.payment, "TX1")).outcome, "confirmed");
  assert.equal((await money(s.payment, "TX1")).outcome, "already_confirmed");
  const after = await rpc("api_my_store", {}, as(U.seller));
  assert.deepEqual([after.status, after.verified], ["active", true]);
  assert.equal((await pool.query("select count(*)::int n from audit_log where action = 'store.activated_and_verified'")).rows[0].n, 1);
  assert.equal((await rpc("api_store", { p_slug: "campus-books" }, { role: "anon" })).verified, true);
  assert.equal((await rpc("api_me", {}, as(U.seller))).role, "seller");
});

let product, product2;
test("pictures are validated and products follow the rules", async () => {
  await fails(rpc("api_upload_image", { p_data: "not base64 !!", p_thumb: "x" }, as(U.seller)), "PT400");
  await fails(rpc("api_upload_image", { p_data: Buffer.alloc(300, 1).toString("base64"), p_thumb: webp(100) }, as(U.seller)), "PT400", /valid picture/);
  const jpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 5)]).toString("base64");
  const j = await rpc("api_upload_image", { p_data: jpg, p_thumb: jpg }, as(U.seller));
  assert.equal((await pool.query("select content_type from images where id = $1", [j.id])).rows[0].content_type, "image/jpeg");
  await fails(rpc("api_upload_image", { p_data: "A".repeat(430000), p_thumb: webp(100) }, as(U.seller)), "PT400", /too large/);
  const mk = (t, extra = {}) => rpc("api_save_product", { p_id: null, p_title: t, p_description: "Lightly used, no markings.", p_price: 15000, p_category: 1, p_condition: "good", p_stock: 3, p_status: "active", ...extra }, as(U.seller));
  await fails(mk("ab"), "PT400"); await fails(mk("Calculus book", { p_price: 0 }), "PT400"); await fails(mk("Calculus book", { p_category: 99 }), "PT400");
  product = await mk("Calculus book"); product2 = await mk("Physics notes", { p_status: "draft" });
  const i1 = await img(U.seller);
  await rpc("api_add_product_image", { p_product: product.id, p_image: i1 }, as(U.seller));
  await fails(rpc("api_add_product_image", { p_product: product.id, p_image: i1 }, as(U.seller)), "PT400", /already in use/);
  await fails(rpc("api_add_product_image", { p_product: product.id, p_image: await img(U.buyer) }, as(U.seller)), "PT400");
  const list = await rpc("api_products", { p_q: "calc" }, { role: "anon" });
  assert.equal(list.total, 1); assert.equal(list.items[0].cover, i1); assert.equal(list.items[0].store.verified, true);
  assert.equal((await rpc("api_products", { p_q: "physics" }, { role: "anon" })).total, 0); // draft hidden
  assert.equal((await rpc("api_products", { p_q: "100%" }, { role: "anon" })).total, 0);  // wildcard is literal
  assert.equal((await rpc("api_product", { p_slug: product2.slug }, { role: "anon" })), null);
  assert.equal((await rpc("api_product", { p_slug: product2.slug }, as(U.seller))).is_owner, true); // owner may preview a draft
  for (let k = 0; k < 5; k++) await rpc("api_add_product_image", { p_product: product.id, p_image: await img(U.seller) }, as(U.seller));
  await fails(rpc("api_add_product_image", { p_product: product.id, p_image: await img(U.seller) }, as(U.seller)), "PT400", /up to 6/);
  const row = (await rpc("api_my_product", { p_id: product.id }, as(U.seller))).images[3];
  await rpc("api_set_cover", { p_row: row.id }, as(U.seller));
  assert.equal((await rpc("api_my_product", { p_id: product.id }, as(U.seller))).cover, row.image);
  await rpc("api_remove_product_image", { p_row: row.id }, as(U.seller));
  assert.equal((await pool.query("select count(*)::int n from images where id = $1", [row.image])).rows[0].n, 0); // text removed with the photo
  await fails(rpc("api_save_product", { p_id: product.id, p_title: "Hacked", p_description: "", p_price: 1, p_category: 1, p_condition: "good", p_stock: 1, p_status: "active" }, as(U.other)), "PT403");
});

let order;
test("ordering, stock, idempotency and seller transitions", async () => {
  const place = (sub, over = {}) => rpc("api_place_order", { p_product: product.id, p_qty: 2, p_fulfilment: "collection", p_note: "Saturday", p_token: "tok-1", ...over }, as(sub));
  await fails(rpc("api_place_order", { p_product: product.id, p_qty: 1, p_fulfilment: "collection", p_note: "", p_token: "t" }, { role: "anon" }), "42501");
  await fails(place(U.seller, { p_token: "own" }), "PT400", /own store/);
  await fails(place(U.buyer, { p_qty: 9, p_token: "big" }), "PT400", /left in stock/);
  await fails(place(U.buyer, { p_fulfilment: "post", p_token: "f" }), "PT400");
  order = await place(U.buyer);
  assert.match(order.number, /^CM-\d{4}-\d{6}$/);
  assert.equal((await place(U.buyer)).number, order.number);           // double click: same order
  assert.equal((await pool.query("select stock from products where id = $1", [product.id])).rows[0].stock, 1); // reserved once
  const o = await rpc("api_order", { p_number: order.number }, as(U.buyer));
  assert.equal(Number(o.total), 30000); assert.equal(o.status, "pending");
  assert.equal(await rpc("api_order", { p_number: order.number }, as(U.other)), null);      // strangers see nothing
  await fails(rpc("api_order_status", { p_number: order.number, p_to: "accepted" }, as(U.buyer)), "PT400");   // buyer cannot act as seller
  await fails(rpc("api_order_status", { p_number: order.number, p_to: "completed" }, as(U.seller)), "PT400"); // no skipping
  await fails(rpc("api_order_status", { p_number: order.number, p_to: "rejected", p_reason: "" }, as(U.seller)), "PT400");
  for (const to of ["accepted", "ready", "completed"]) await rpc("api_order_status", { p_number: order.number, p_to: to }, as(U.seller));
  assert.equal((await rpc("api_order", { p_number: order.number }, as(U.buyer))).status, "completed");
  await fails(rpc("api_cancel_order", { p_number: order.number }, as(U.buyer)), "PT400");
  const o2 = await rpc("api_place_order", { p_product: product.id, p_qty: 1, p_fulfilment: "delivery", p_note: "", p_token: "tok-2" }, as(U.buyer));
  await rpc("api_order_status", { p_number: o2.number, p_to: "rejected", p_reason: "Sold elsewhere" }, as(U.seller));
  assert.equal((await pool.query("select stock from products where id = $1", [product.id])).rows[0].stock, 1); // returned
  const o3 = await rpc("api_place_order", { p_product: product.id, p_qty: 1, p_fulfilment: "delivery", p_note: "", p_token: "tok-3" }, as(U.other));
  await rpc("api_cancel_order", { p_number: o3.number }, as(U.other));
  assert.equal((await pool.query("select stock from products where id = $1", [product.id])).rows[0].stock, 1);
  assert.equal((await rpc("api_seller_orders", {}, as(U.seller))).length, 3);
  assert.equal((await rpc("api_my_orders", {}, as(U.other))).length, 1);
});

test("messages: only the two sides, coalesced notifications, unread counts", async () => {
  await rpc("api_send_message", { p_ref: String(order.number), p_body: "Is Saturday ok?" }, as(U.buyer));
  await rpc("api_send_message", { p_ref: String(order.number), p_body: "Hello again" }, as(U.buyer));
  await fails(rpc("api_send_message", { p_ref: String(order.number), p_body: "hi" }, as(U.other)), "PT400");
  await fails(rpc("api_send_message", { p_ref: String(order.number), p_body: "   " }, as(U.buyer)), "PT400");
  assert.equal(await rpc("api_conversation", { p_ref: String(order.number) }, as(U.other)), null);
  assert.equal((await rpc("api_me", {}, as(U.seller))).unread_messages, 2);
  const n = (await rpc("api_notifications", {}, as(U.seller))).filter((x) => x.kind === "message");
  assert.equal(n.length, 1);                                    // two messages, one notification
  const c = await rpc("api_conversation", { p_ref: String(order.number), p_after: 0 }, as(U.seller));
  assert.equal(c.messages.length, 2); assert.equal(c.role, "seller");
  assert.equal((await rpc("api_me", {}, as(U.seller))).unread_messages, 0);
  assert.equal((await rpc("api_conversation", { p_ref: String(order.number), p_after: c.messages[1].id }, as(U.seller))).messages.length, 0);
  assert.equal((await rpc("api_conversations", {}, as(U.buyer)))[0].kind, "order");
});

test("admins cannot sell or buy; profile picture can be set", async () => {
  await assert.rejects(rpc("api_create_store", { p_name: "Admin Shop", p_description: "Admins must never run a store.", p_location: "" }, as(U.admin)), /dmin/);
  await assert.rejects(rpc("api_place_order", { p_product: product.id, p_qty: 1, p_fulfilment: "collection", p_note: "", p_token: "adm-1" }, as(U.admin)), /dmin/);
  const a = await img(U.admin);
  await rpc("api_update_profile", { p_name: "Boss", p_whatsapp: "0999000111", p_avatar: a }, as(U.admin));
  assert.equal((await rpc("api_me", {}, as(U.admin))).avatar_id, a);
  await assert.rejects(rpc("api_update_profile", { p_name: "Boss", p_avatar: await img(U.buyer) }, as(U.admin)));  // not their image
  await rpc("api_update_profile", { p_name: "Boss", p_clear_avatar: true }, as(U.admin));
  assert.equal((await rpc("api_me", {}, as(U.admin))).avatar_id, null);
});

test("buyers and admins can message store owners, and owners can reply", async () => {
  const store = await rpc("api_my_store", {}, as(U.seller));
  const c = await rpc("api_start_conversation", { p_product: product.id, p_store: null, p_body: "Is this still available?" }, as(U.buyer));
  const again = await rpc("api_start_conversation", { p_product: product.id, p_store: null, p_body: "Hello?" }, as(U.buyer));
  assert.equal(again.ref, c.ref);                                   // one thread per buyer and product
  await assert.rejects(rpc("api_start_conversation", { p_product: product.id, p_store: null, p_body: "me" }, as(U.seller)));  // own product
  const view = await rpc("api_conversation", { p_ref: c.ref, p_after: 0 }, as(U.seller));
  assert.equal(view.messages.length, 2); assert.equal(view.kind, "inquiry");
  await rpc("api_send_message", { p_ref: c.ref, p_body: "Yes, come by on Saturday." }, as(U.seller));
  assert.equal((await rpc("api_conversation", { p_ref: c.ref, p_after: 0 }, as(U.buyer))).messages.length, 3);
  assert.equal(await rpc("api_conversation", { p_ref: c.ref, p_after: 0 }, as(U.other)), null);   // outsiders see nothing
  const m = await rpc("api_admin_message_store", { p_store: store.id, p_body: "Please update your store description." }, as(U.admin));
  await rpc("api_send_message", { p_ref: m.ref, p_body: "Done, thank you." }, as(U.seller));
  assert.equal((await rpc("api_conversation", { p_ref: m.ref, p_after: 0 }, as(U.admin))).messages.length, 2);
  await assert.rejects(rpc("api_admin_message_store", { p_store: store.id, p_body: "x" }, as(U.buyer)));
  assert.ok((await rpc("api_conversations", {}, as(U.seller))).length >= 2);
});

test("events and tickets: paid on the spot, unique codes, redeemed once, stock respected", async () => {
  const future = new Date(Date.now() + 7 * 864e5).toISOString();
  const types = [{ name: "Single", price: 2000, quantity: 3, admits: 1 }, { name: "Couple", price: 4500, quantity: 2, admits: 2 }];
  const save = (o = {}, sub = U.seller) => rpc("api_save_event", { p_id: null, p_title: "Freshers Night", p_description: "Music", p_venue: "Great Hall", p_starts_at: future, p_ends_at: null, p_design: "midnight", p_cover: null, p_types: types, p_publish: true, ...o }, as(sub));
  await assert.rejects(save({}, U.buyer));                               // no store, no events
  await assert.rejects(save({ p_types: [{ name: "Cheap", price: 5, quantity: 1, admits: 1 }] }));
  await assert.rejects(save({ p_starts_at: new Date(Date.now() - 864e5).toISOString() }));
  const ev = await save();
  const pub = await rpc("api_event", { p_slug: ev.slug }, { role: "anon" });
  assert.equal(pub.types.length, 2); assert.equal(pub.available, 5);
  assert.equal((await rpc("api_events", {}, { role: "anon" })).total, 1);
  const single = pub.types.find((x) => x.name === "Single"), couple = pub.types.find((x) => x.name === "Couple");
  await assert.rejects(rpc("api_buy_tickets", { p_type: single.id, p_qty: 1 }, as(U.seller)));       // not your own event
  await assert.rejects(rpc("api_buy_tickets", { p_type: single.id, p_qty: 1 }, as(U.admin)));
  await assert.rejects(rpc("api_buy_tickets", { p_type: single.id, p_qty: 4 }, as(U.buyer)), /left/);
  const b = await rpc("api_buy_tickets", { p_type: single.id, p_qty: 2 }, as(U.buyer));
  const pay = (await pool.query("select amount, purpose, status from payments where reference = $1", [b.payment])).rows[0];
  assert.deepEqual([Number(pay.amount), pay.purpose, pay.status], [4000, "ticket", "pending"]);        // price is computed by the database
  assert.equal((await rpc("api_my_tickets", {}, as(U.buyer))).tickets.length, 0);                    // ordering is not paying
  assert.equal((await rpc("api_event", { p_slug: ev.slug }, { role: "anon" })).types.find((x) => x.id === single.id).available, 1);  // held
  await money(b.payment); await money(b.payment);                                                    // confirming twice issues once
  const mine = (await rpc("api_my_tickets", {}, as(U.buyer))).tickets;
  assert.equal(mine.length, 2); assert.notEqual(mine[0].code, mine[1].code); assert.match(mine[0].code, /^[A-Z0-9]{12}$/);
  const code = mine[0].code, dashed = code.match(/.{4}/g).join("-").toLowerCase();
  assert.equal((await rpc("api_check_ticket", { p_code: dashed }, as(U.seller))).state, "valid");
  assert.equal((await rpc("api_redeem_ticket", { p_code: dashed }, as(U.seller))).state, "ok");
  assert.equal((await rpc("api_redeem_ticket", { p_code: code }, as(U.seller))).state, "used");     // second scan refused
  await assert.rejects(rpc("api_redeem_ticket", { p_code: code }, as(U.other)));                    // someone without a store cannot scan
  await assert.rejects(rpc("api_redeem_ticket", { p_code: code }, as(U.buyer)));
  const mineEv = await rpc("api_my_event", { p_id: ev.id }, as(U.seller));
  assert.equal(Number(mineEv.sold), 2); assert.equal(Number(mineEv.checked_in), 1); assert.equal(Number(mineEv.revenue), 4000);
  // a payment that fails releases the hold
  const b2 = await rpc("api_buy_tickets", { p_type: single.id, p_qty: 1 }, as(U.other));
  await rpc("svc_close_payment", { p_reference: b2.payment, p_status: "failed" }, as("", "service_role"));
  assert.equal((await rpc("api_event", { p_slug: ev.slug }, { role: "anon" })).types.find((x) => x.id === single.id).available, 1);
  // selling out: a late payment cannot create more tickets than exist
  const b3 = await rpc("api_buy_tickets", { p_type: couple.id, p_qty: 2 }, as(U.other));
  await money(b3.payment);
  assert.equal((await rpc("api_my_tickets", {}, as(U.other))).tickets.length, 2);
  await assert.rejects(rpc("api_buy_tickets", { p_type: couple.id, p_qty: 1 }, as(U.buyer)), /sold out/);
  // sold ticket types and events are protected
  await assert.rejects(rpc("api_set_event_status", { p_id: ev.id, p_status: "cancelled" }, as(U.seller)), /sold/);
  await assert.rejects(rpc("api_delete_event", { p_id: ev.id }, as(U.seller)));
  await assert.rejects(save({ p_id: ev.id, p_types: [{ id: single.id, name: "Single", price: 2000, quantity: 1, admits: 1 }, { id: couple.id, name: "Couple", price: 4500, quantity: 2, admits: 2 }] }), /sold/);
  // admin can suspend: it disappears and cannot be scanned
  await rpc("api_admin_event_action", { p_id: ev.id, p_action: "suspend", p_reason: "Reported" }, as(U.admin));
  assert.equal(await rpc("api_event", { p_slug: ev.slug }, { role: "anon" }), null);
  assert.equal((await rpc("api_check_ticket", { p_code: mine[1].code }, as(U.seller))).state, "event_off");
  await assert.rejects(rpc("api_admin_event_action", { p_id: ev.id, p_action: "restore", p_reason: "" }, as(U.admin)));
  await rpc("api_admin_event_action", { p_id: ev.id, p_action: "restore", p_reason: "Resolved" }, as(U.admin));
  const sales = await rpc("api_admin_ticket_sales", {}, as(U.admin));
  assert.equal(Number(sales[0].gross), 4000 + 9000);
  await assert.rejects(rpc("api_admin_events", {}, as(U.buyer)));
  const ov = await rpc("api_admin_overview", {}, as(U.admin)); assert.equal(Number(ov.tickets_sold), 4);
  await fails(rpc("api_my_events", {}, { role: "anon" }), "42501");
});

test("boosts are only live after payment is confirmed", async () => {
  await fails(rpc("api_request_boost", { p_product: product2.id }, as(U.seller)), "PT400"); // draft
  const b = await rpc("api_request_boost", { p_product: product.id }, as(U.seller));
  await fails(rpc("api_request_boost", { p_product: product.id }, as(U.seller)), "PT400", /already/);
  assert.equal((await rpc("api_home", {}, { role: "anon" })).boosted.length, 0);
  assert.equal((await rpc("api_boosts", {}, as(U.seller))).boosts[0].status, "pending");
  await money(b.payment);
  const home = await rpc("api_home", {}, { role: "anon" });
  assert.equal(home.boosted.length, 1); assert.equal(home.boosted[0].boosted, true);
  assert.equal((await rpc("api_products", {}, { role: "anon" })).boosted.length, 1);
  await pool.query("update boosts set expires_at = now() - interval '1 minute'");
  assert.equal((await rpc("api_home", {}, { role: "anon" })).boosted.length, 0);           // expiry is checked at query time
  assert.equal(await rpc("svc_expire_boosts", {}, as("", "service_role")), 1);
  const b2 = await rpc("api_request_boost", { p_product: product.id }, as(U.seller));
  await rpc("api_cancel_boost", { p_id: (await rpc("api_boosts", {}, as(U.seller))).boosts[0].id }, as(U.seller));
  assert.equal((await pool.query("select status from payments where reference = $1", [b2.payment])).rows[0].status, "cancelled");
  assert.equal((await money(b2.payment)).outcome, "cancelled");   // late money never activates a cancelled boost
});

test("reports: one per user, not your own", async () => {
  await rpc("api_report", { p_kind: "product", p_target: product.id, p_reason: "scam", p_details: "x" }, as(U.buyer));
  await fails(rpc("api_report", { p_kind: "product", p_target: product.id, p_reason: "scam" }, as(U.buyer)), "PT400", /already/);
  await rpc("api_report", { p_kind: "store", p_target: (await rpc("api_my_store", {}, as(U.seller))).id, p_reason: "other" }, as(U.buyer)); // a store report is separate
  await fails(rpc("api_report", { p_kind: "product", p_target: product.id, p_reason: "scam" }, as(U.seller)), "PT400", /own/);
});

test("administrator: only admins, reasons required, audited, audit immutable", async () => {
  await fails(rpc("api_admin_overview", {}, as(U.buyer)), "PT403");
  await fails(rpc("api_admin_overview", {}, { role: "anon" }), "42501");
  const ov = await rpc("api_admin_overview", {}, as(U.admin));
  assert.equal(Number(ov.revenue), 500 + 500); assert.equal(ov.open_reports, 2);
  const store = (await rpc("api_my_store", {}, as(U.seller))).id;
  await fails(rpc("api_admin_store_action", { p_id: store, p_action: "suspend", p_reason: "no" }, as(U.admin)), "PT400", /reason/);
  await fails(rpc("api_admin_store_action", { p_id: store, p_action: "suspend", p_reason: "Repeated scams" }, as(U.buyer)), "PT403");
  await rpc("api_admin_store_action", { p_id: store, p_action: "suspend", p_reason: "Repeated scam reports" }, as(U.admin));
  assert.equal((await rpc("api_products", {}, { role: "anon" })).total, 0);          // suspended store disappears
  await fails(rpc("api_order_status", { p_number: order.number, p_to: "ready" }, as(U.seller)), "PT400");
  await rpc("api_admin_store_action", { p_id: store, p_action: "reactivate", p_reason: "Resolved with owner" }, as(U.admin));
  await rpc("api_admin_product_action", { p_id: product.id, p_action: "suspend", p_reason: "Misleading photos" }, as(U.admin));
  await fails(rpc("api_save_product", { p_id: product.id, p_title: "Calculus book", p_description: "", p_price: 1, p_category: 1, p_condition: "good", p_stock: 1, p_status: "active" }, as(U.seller)), "PT400", /suspended/);
  const reports = await rpc("api_admin_reports", { p_status: "open" }, as(U.admin));
  await rpc("api_admin_report_action", { p_id: reports.items[0].id, p_status: "actioned", p_note: "Listing suspended" }, as(U.admin));
  await rpc("api_admin_set_boost_days", { p_days: 14, p_reason: "Longer promotions" }, as(U.admin));
  await fails(rpc("api_admin_set_boost_days", { p_days: 200, p_reason: "Too many days" }, as(U.admin)), "PT400");
  const audit = await rpc("api_admin_audit", {}, as(U.admin));
  for (const a of ["store.suspend", "store.reactivate", "product.suspend", "report.actioned", "settings.boost_days"]) assert.ok(audit.items.some((x) => x.action === a), a);
  await assert.rejects(pool.query("update audit_log set reason = 'x'"), /cannot be changed/);
  await assert.rejects(pool.query("delete from audit_log"), /cannot be changed/);
  await assert.rejects(pool.query("truncate audit_log"), /cannot be changed/);
});

test("reconciliation is admin-only, needs reference and reason, and is audited", async () => {
  const s = await rpc("api_create_store", { p_name: "Late Payer", p_description: "A store whose payment arrived late.", p_location: "" }, as(U.other));
  const pay = (await pool.query("select id, reference from payments where reference = $1", [s.payment])).rows[0];
  await fails(rpc("api_admin_reconcile", { p_id: pay.id, p_txref: "BANK-1", p_reason: "Seen in PayChangu dashboard" }, as(U.buyer)), "PT403");
  await fails(rpc("api_admin_reconcile", { p_id: pay.id, p_txref: "", p_reason: "Seen in PayChangu dashboard" }, as(U.admin)), "PT400");
  await fails(rpc("api_admin_reconcile", { p_id: pay.id, p_txref: "BANK-1", p_reason: "ok" }, as(U.admin)), "PT400");
  assert.equal((await rpc("api_admin_reconcile", { p_id: pay.id, p_txref: "BANK-1", p_reason: "Seen in PayChangu dashboard" }, as(U.admin))).outcome, "confirmed");
  assert.equal((await rpc("api_my_store", {}, as(U.other))).status, "active");
  assert.equal((await pool.query("select confirmed_via from payments where id = $1", [pay.id])).rows[0].confirmed_via, "admin_reconciliation");
  await fails(rpc("api_admin_reconcile", { p_id: pay.id, p_txref: "BANK-2", p_reason: "Trying twice please" }, as(U.admin)), "PT400");
});

test("STK bookkeeping: throttled resend, events are idempotent, failure closes the payment", async () => {
  const s = await rpc("api_create_store", { p_name: "Fresh Goods", p_description: "Brand new store waiting for payment.", p_location: "" }, as(await user("fresh")));
  const pay = (await pool.query("select reference, user_id from payments where reference = $1", [s.payment])).rows[0];
  const begin = () => rpc("svc_begin_stk", { p_user: pay.user_id, p_reference: pay.reference }, as("", "service_role"));
  await begin();
  await rpc("svc_record_stk", { p_reference: pay.reference, p_charge: "CH-77", p_operator: "airtel", p_masked: "099****567" }, as("", "service_role"));
  await fails(begin(), "PT429");
  await fails(rpc("svc_begin_stk", { p_user: U.buyer, p_reference: pay.reference }, as("", "service_role")), "PT404"); // not your payment
  assert.equal((await rpc("api_payment", { p_reference: pay.reference }, as(pay.user_id))).waiting, true);
  assert.equal(await rpc("api_payment", { p_reference: pay.reference }, as(U.buyer)), null);
  const ev = (id) => rpc("svc_event", { p_event: id, p_reference: pay.reference, p_status: "pending", p_outcome: "x", p_raw: {} }, as("", "service_role"));
  assert.equal(await ev("CH-77:pending"), true); assert.equal(await ev("CH-77:pending"), false);
  assert.equal((await rpc("svc_payment_by_charge", { p_charge: "CH-77" }, as("", "service_role"))).reference, pay.reference);
  assert.equal((await rpc("svc_close_payment", { p_reference: pay.reference, p_status: "failed" }, as("", "service_role"))).outcome, "failed");
  assert.equal((await rpc("api_my_store", {}, as(pay.user_id))).status, "pending_payment");
  const again = await rpc("api_retry_registration_payment", {}, as(pay.user_id));
  assert.notEqual(again.payment, pay.reference);
});

test("rate limits answer 429 and are per caller", async () => {
  const hdr = (ip) => ({ role: "anon", headers: { "x-forwarded-for": ip } });
  for (let i = 0; i < 90; i++) await rpc("api_products", {}, hdr("10.0.0.1"));
  await fails(rpc("api_products", {}, hdr("10.0.0.1")), "PT429");
  await rpc("api_products", {}, hdr("10.0.0.2"));                    // another address is unaffected
  const who = await user("spammer");
  const p3 = await rpc("api_save_product", { p_id: null, p_title: "Rate test item", p_description: "", p_price: 500, p_category: 1, p_condition: "new", p_stock: 1000, p_status: "active" }, as(U.other));
  await rpc("api_create_store", { p_name: "Spam Store", p_description: "A store used for rate limit testing.", p_location: "" }, as(who));
  for (let i = 0; i < 14; i++) await rpc("api_my_orders", {}, as(who));
  await pool.query("delete from rate_limits where bucket = 'order'");
  for (let i = 0; i < 15; i++) await rpc("api_place_order", { p_product: p3.id, p_qty: 1, p_fulfilment: "collection", p_note: "", p_token: "s" + i }, as(who)).catch((e) => e);
  await fails(rpc("api_place_order", { p_product: p3.id, p_qty: 1, p_fulfilment: "collection", p_note: "", p_token: "s99" }, as(who)), "PT429");
});
