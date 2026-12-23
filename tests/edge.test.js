// Edge Function tests: the real TypeScript functions run under Deno against the real SQL (through the REST
// stand-in) and a fake PayChangu server. No real money, keys or network are involved.
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const { spawn, execSync } = require("node:child_process");
const { rpc, token, pool, server } = require("./mock_rest");

const WEBHOOK_SECRET = "whsec-test";
const PORTS = { "pay-start": 54411, "pay-status": 54412, "paychangu-webhook": 54413, img: 54414 };
let procs = [], rest, fake, fakeState;

function fakePayChangu() {
  fakeState = { calls: [], init: { code: 200, body: { status: "success", data: { status: "pending" } } }, verify: { code: 200, body: { data: { status: "pending" } } } };
  return http.createServer(async (req, res) => {
    let body = ""; for await (const c of req) body += c;
    fakeState.calls.push({ method: req.method, url: req.url, body: body ? JSON.parse(body) : null, auth: req.headers.authorization });
    const send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    if (req.url === "/mobile-money") return send(200, { status: "success", data: [{ name: "Airtel Money", ref_id: "op-airtel" }, { name: "TNM Mpamba", ref_id: "op-tnm" }] });
    if (req.url.endsWith("/initialize")) return send(fakeState.init.code, fakeState.init.body);
    if (req.url.endsWith("/verify")) return send(fakeState.verify.code, fakeState.verify.body);
    send(404, {});
  }).listen(54400);
}

const call = (name, { method = "POST", body, headers = {}, path = "/" } = {}) =>
  fetch(`http://127.0.0.1:${PORTS[name]}${path}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) });
const as = (sub) => ({ Authorization: `Bearer ${token(sub)}` });
const sign = (raw, secret = WEBHOOK_SECRET) => crypto.createHmac("sha256", secret).update(raw).digest("hex");

async function startFn(name) {
  const env = { ...process.env, PORT: String(PORTS[name]), SUPABASE_URL: "http://127.0.0.1:54321", SUPABASE_SERVICE_ROLE_KEY: token("", "service_role"),
    PAYCHANGU_SECRET_KEY: "sk_test_abc", PAYCHANGU_WEBHOOK_SECRET: WEBHOOK_SECRET, PAYCHANGU_API_BASE: "http://127.0.0.1:54400", DENO_CERT: "/root/.ccr/ca-bundle.crt" };
  const p = spawn("./node_modules/.bin/deno", ["run", "--allow-net", "--allow-env", "--allow-read", "--no-lock", "run_fn.ts", `../supabase/functions/${name}/index.ts`], { cwd: __dirname, env });
  procs.push(p);
  await new Promise((ok, bad) => { p.stdout.on("data", (d) => String(d).includes("ready") && ok()); p.stderr.on("data", (d) => /error/i.test(String(d)) && !/dl\.deno/.test(String(d)) && bad(new Error(String(d)))); setTimeout(() => bad(new Error("timeout " + name)), 60000).unref(); });
}

let seller, store, pay, charge;
const newStore = async (name) => {
  const u = (await pool.query("insert into auth.users (email, raw_user_meta_data) values ($1, '{}') returning id", [`${name}@x.test`])).rows[0].id;
  const s = await rpc("api_create_store", { p_name: name, p_description: "A store used for the payment tests.", p_location: "" }, { role: "authenticated", sub: u });
  return { user: u, reference: s.payment };
};

test.before(async () => {
  execSync(`${__dirname}/reset_db.sh`, { stdio: "inherit" });
  rest = server(54321); fake = fakePayChangu();
  await Promise.all(Object.keys(PORTS).map(startFn));
});
test.after(async () => { procs.forEach((p) => p.kill()); rest.close(); fake.close(); await pool.end(); });

test("img: cached forever, 304 without a database read, 404 for junk", async () => {
  const u = (await pool.query("insert into auth.users (email) values ('i@x.test') returning id")).rows[0].id;
  const webp = (n) => Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(n, 9)]);
  const { id } = await rpc("api_upload_image", { p_data: webp(400).toString("base64"), p_thumb: webp(150).toString("base64") }, { role: "authenticated", sub: u });
  const full = await call("img", { method: "GET", path: `/?id=${id}` }), thumb = await call("img", { method: "GET", path: `/?id=${id}&v=t` });
  assert.equal(full.status, 200); assert.equal(full.headers.get("content-type"), "image/webp");
  assert.match(full.headers.get("cache-control"), /max-age=31536000, immutable/);
  assert.equal((await full.arrayBuffer()).byteLength, 412); assert.equal((await thumb.arrayBuffer()).byteLength, 162);
  const again = await call("img", { method: "GET", path: `/?id=${id}`, headers: { "If-None-Match": full.headers.get("etag") } });
  assert.equal(again.status, 304);
  assert.equal((await call("img", { method: "GET", path: "/?id=nope" })).status, 404);
  assert.equal((await call("img", { method: "GET", path: "/?id=00000000-0000-0000-0000-000000000000" })).status, 404);
});

test("pay-start: needs sign-in, validates, sends the server-side amount, throttles", async () => {
  ({ user: seller, reference: pay } = await newStore("Pay Store One"));
  assert.equal((await call("pay-start", { body: { reference: pay, mobile: "0991234567", operator: "airtel" } })).status, 401);
  const stranger = (await pool.query("insert into auth.users (email) values ('s@x.test') returning id")).rows[0].id;
  assert.equal((await call("pay-start", { headers: as(stranger), body: { reference: pay, mobile: "0991234567", operator: "airtel" } })).status, 404);
  assert.equal((await call("pay-start", { headers: as(seller), body: { reference: pay, mobile: "12345", operator: "airtel" } })).status, 400);
  assert.equal(fakeState.calls.length, 0);
  fakeState.init = { code: 400, body: { status: "failed", message: "Insufficient funds" } };
  let r = await call("pay-start", { headers: as(seller), body: { reference: pay, mobile: "0991234567", operator: "airtel", amount: 1 } });
  assert.equal(r.status, 400); assert.match((await r.json()).error, /declined/);
  assert.equal((await pool.query("select charge_id from payments where reference = $1", [pay])).rows[0].charge_id, "");
  fakeState.init = { code: 200, body: { status: "success", data: { status: "pending" } } }; fakeState.calls.length = 0;
  r = await call("pay-start", { headers: as(seller), body: { reference: pay, mobile: "+265 88 123 4567", operator: "tnm", amount: 1 } });
  assert.equal(r.status, 200); assert.equal((await r.json()).masked, "088****567");
  const init = fakeState.calls.find((c) => c.url.endsWith("/initialize"));
  assert.equal(init.auth, "Bearer sk_test_abc");
  assert.equal(init.body.amount, "500");                      // from the database; the browser's "1" is ignored
  assert.equal(init.body.mobile, "0881234567"); assert.equal(init.body.mobile_money_operator_ref_id, "op-tnm");
  const row = (await pool.query("select status, charge_id, mobile_masked from payments where reference = $1", [pay])).rows[0];
  assert.deepEqual([row.status, row.mobile_masked], ["pending", "088****567"]); charge = row.charge_id;
  assert.equal((await call("pay-start", { headers: as(seller), body: { reference: pay, mobile: "0881234567", operator: "tnm" } })).status, 429);
  fakeState.init = { code: 500, body: {} };
  await pool.query("update payments set stk_sent_at = now() - interval '2 minutes' where reference = $1", [pay]);
  assert.equal((await call("pay-start", { headers: as(seller), body: { reference: pay, mobile: "0881234567", operator: "tnm" } })).status, 503);
});

test("pay-status: confirms only on a verified, matching charge", async () => {
  const status = () => call("pay-status", { headers: as(seller), body: { reference: pay } }).then((r) => r.json());
  assert.equal((await status()).status, "pending");
  fakeState.verify = { code: 200, body: { data: { status: "success", amount: 5, currency: "MWK", trans_id: "T1" } } };
  assert.equal((await status()).status, "pending");           // wrong amount: never confirmed
  fakeState.verify = { code: 200, body: { data: { status: "success", amount: 500, currency: "USD", trans_id: "T1" } } };
  assert.equal((await status()).status, "pending");           // wrong currency
  fakeState.verify = { code: 500, body: {} };
  assert.equal((await status()).status, "pending");           // provider down: keep waiting
  assert.equal((await pool.query("select status from stores where owner_id = $1", [seller])).rows[0].status, "pending_payment");
  const other = (await pool.query("insert into auth.users (email) values ('o@x.test') returning id")).rows[0].id;
  assert.equal((await call("pay-status", { headers: as(other), body: { reference: pay } })).status, 404);
  fakeState.verify = { code: 200, body: { status: "successful", data: { status: "success", amount: "500.00", currency: "MK", trans_id: null, ref_id: "29263119322" } } };
  assert.equal((await status()).status, "successful");
  const s = (await pool.query("select status, is_verified from stores where owner_id = $1", [seller])).rows[0];
  assert.deepEqual([s.status, s.is_verified], ["active", true]);
  assert.equal((await status()).status, "successful");
  assert.equal((await pool.query("select count(*)::int n from audit_log where action = 'store.activated_and_verified'")).rows[0].n, 1);
});

test("webhook: signature first, then the charge is read back from PayChangu", async () => {
  const { user, reference } = await newStore("Pay Store Two");
  await pool.query("update payments set charge_id = 'CH-W1', stk_sent_at = now() where reference = $1", [reference]);
  const hook = (obj, sig) => { const raw = JSON.stringify(obj); return call("paychangu-webhook", { body: raw, headers: { Signature: sig ?? sign(raw) } }); };
  const ev = { event_type: "api.charge.payment", status: "success", charge_id: "CH-W1" };
  const raw = JSON.stringify(ev);
  assert.equal((await call("paychangu-webhook", { body: raw, headers: { Signature: sign(raw, "wrong") } })).status, 400);
  assert.equal((await call("paychangu-webhook", { body: raw })).status, 400);
  fakeState.verify = { code: 200, body: { data: { status: "pending" } } };
  assert.equal((await hook(ev)).status, 200);                 // body claims success, PayChangu says pending: nothing happens
  assert.equal((await pool.query("select status from payments where reference = $1", [reference])).rows[0].status, "pending");
  assert.equal((await hook({ ...ev, charge_id: "NOPE" })).status, 200);
  fakeState.verify = { code: 500, body: {} };
  assert.equal((await hook(ev)).status, 503);                 // PayChangu will retry
  fakeState.verify = { code: 200, body: { status: "successful", data: { status: "success", amount: 500, currency: "MK", trans_id: "T2" } } };
  assert.equal((await hook(ev)).status, 200); assert.equal((await hook(ev)).status, 200);
  const p = (await pool.query("select status, confirmed_via, transaction_reference from payments where reference = $1", [reference])).rows[0];
  assert.deepEqual([p.status, p.confirmed_via, p.transaction_reference], ["successful", "webhook", "T2"]);
  assert.equal((await pool.query("select status from stores where owner_id = $1", [user])).rows[0].status, "active");
  const { reference: r3, user: u3 } = await newStore("Pay Store Three");
  await pool.query("update payments set charge_id = 'CH-W3', stk_sent_at = now() where reference = $1", [r3]);
  fakeState.verify = { code: 200, body: { data: { status: "failed" } } };
  await hook({ ...ev, charge_id: "CH-W3" });
  assert.equal((await pool.query("select status from payments where reference = $1", [r3])).rows[0].status, "failed");
  assert.equal((await pool.query("select status from stores where owner_id = $1", [u3])).rows[0].status, "pending_payment");
});
