// Browser -> "send me a PIN prompt". The amount comes from the database, never from the browser.
import { admin, cors, currentUser, dbError, json } from "../_shared/common.ts";
import { initiate, maskMobile, normaliseMobile, ProviderError, ProviderUnavailable } from "../_shared/paychangu.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const user = await currentUser(req);
  if (!user) return json({ error: "Please sign in." }, 401);
  let input: { reference?: string; mobile?: string; operator?: string };
  try { input = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  const db = admin();
  const { data: ok } = await db.rpc("svc_rate_limit", { p_bucket: "pay", p_ident: user, p_limit: 6, p_seconds: 600 });
  if (!ok) return json({ error: "Too many payment attempts. Please wait a few minutes." }, 429, { "Retry-After": "600" });
  try {
    const mobile = normaliseMobile(input.mobile ?? "");
    const { data: payment, error } = await db.rpc("svc_begin_stk", { p_user: user, p_reference: input.reference ?? "" });
    if (error) return dbError(error);
    const charge = await initiate(payment.reference, Number(payment.amount), mobile, input.operator ?? "");
    await db.rpc("svc_record_stk", { p_reference: payment.reference, p_charge: charge, p_operator: input.operator, p_masked: maskMobile(mobile) });
    return json({ ok: true, masked: maskMobile(mobile) });
  } catch (e) {
    if (e instanceof ProviderError) return json({ error: e.message }, 400);
    if (e instanceof ProviderUnavailable) return json({ error: "The payment service is not responding. Nothing was charged. Please try again shortly." }, 503);
    console.error(e);
    return json({ error: "Something went wrong. Nothing was charged." }, 500);
  }
});
