// TEST ONLY. Stands in for Supabase's REST layer (PostgREST) on top of the local test database:
// POST /rest/v1/rpc/<function> with a JSON body, an Authorization bearer token and the same
// error-code convention (SQLSTATE PTnnn becomes HTTP status nnn). Also mints test tokens.
const http = require("http");
const crypto = require("crypto");
const { Pool } = require("pg");

const SECRET = "test-secret";
const pool = new Pool({ host: "/tmp", port: 5433, user: "pgtest", database: "cw", max: 8 });

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function token(sub, role = "authenticated") {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, role, exp: Math.floor(Date.now() / 1000) + 86400 })}`;
  return `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`;
}
function claims(auth) {
  if (!auth || !auth.startsWith("Bearer ")) return { role: "anon", sub: "" };
  const [h, p, s] = auth.slice(7).split(".");
  if (!s || crypto.createHmac("sha256", SECRET).update(`${h}.${p}`).digest("base64url") !== s) return { role: "anon", sub: "" };
  const c = JSON.parse(Buffer.from(p, "base64url").toString());
  return { role: c.role, sub: c.sub || "" };
}

// Run one function as a role, the way PostgREST does: one transaction, role and claims set locally.
async function rpc(fn, args, { role = "anon", sub = "", headers = {} } = {}) {
  if (!/^[a-z_0-9]+$/.test(fn)) throw Object.assign(new Error("bad name"), { code: "PT404" });
  const c = await pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role === "service_role" ? "service_role" : role === "authenticated" ? "authenticated" : "anon"}`);
    await c.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.headers', $2, true)", [sub, JSON.stringify(headers)]);
    const names = Object.keys(args || {});
    const params = names.map((k) => { const v = args[k]; return v === null ? null : Array.isArray(v) && !(v.length && typeof v[0] === "object") ? `{${v.join(",")}}` : typeof v === "object" ? JSON.stringify(v) : String(v); });
    const sql = `select ${fn}(${names.map((k, i) => `${k} := $${i + 1}`).join(", ")}) as r`;
    const res = await c.query(sql, params);
    await c.query("commit");
    return res.rows[0].r;
  } catch (e) {
    await c.query("rollback").catch(() => {});
    throw e;
  } finally { c.release(); }
}

function server(port = 54321) {
  return http.createServer(async (req, res) => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*" };
    if (req.method === "OPTIONS") { res.writeHead(204, cors); return res.end(); }
    const ok = (obj, status = 200) => { res.writeHead(status, { ...cors, "Content-Type": "application/json" }); res.end(JSON.stringify(obj)); };
    // Supabase Auth: who does this token belong to?
    if (req.url.startsWith("/auth/v1/user")) {
      const c = claims(req.headers.authorization);
      return c.sub ? ok({ id: c.sub, aud: "authenticated", role: c.role, email: "t@x.test" }) : ok({ msg: "invalid" }, 401);
    }
    // Just enough of the table API for the picture server: GET /rest/v1/images?select=..&id=eq.<uuid>
    if (req.url.startsWith("/rest/v1/images")) {
      if (claims(req.headers.authorization).role !== "service_role") return ok({ message: "permission denied" }, 401);
      const u = new URL(req.url, "http://x"); const id = (u.searchParams.get("id") || "").replace("eq.", "");
      const cols = (u.searchParams.get("select") || "").split(",").map((x) => x.trim()).filter((x) => /^[a-z_]+$/.test(x));
      const r = await pool.query(`select ${cols.join(", ")} from images where id = $1`, [id]);
      return ok(r.rows[0] || null, r.rows.length ? 200 : 406);
    }
    const m = req.url.match(/^\/rest\/v1\/rpc\/([a-z_0-9]+)/);
    if (!m) { res.writeHead(404, cors); return res.end("{}"); }
    let body = ""; for await (const ch of req) body += ch;
    const { role, sub } = claims(req.headers.authorization);
    try {
      const r = await rpc(m[1], body ? JSON.parse(body) : {}, { role, sub, headers: { "x-forwarded-for": req.socket.remoteAddress } });
      res.writeHead(200, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify(r));
    } catch (e) {
      const status = /^PT\d{3}$/.test(e.code || "") ? Number(e.code.slice(2)) : e.code === "42501" ? 401 : 400;
      res.writeHead(status, { ...cors, "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: e.code, message: e.message }));
    }
  }).listen(port);
}

module.exports = { rpc, token, pool, server };
if (require.main === module) { server(Number(process.env.PORT || 54321)); console.log("mock REST on", process.env.PORT || 54321); }
