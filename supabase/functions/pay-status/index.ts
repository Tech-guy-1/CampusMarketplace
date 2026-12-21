// The pay page asks this every few seconds while the customer approves on their phone.
import { admin, cors, currentUser, json } from "../_shared/common.ts";
import { ProviderUnavailable } from "../_shared/paychangu.ts";
import { settle } from "../_shared/settle.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const user = await currentUser(req);
  if (!user) return json({ error: "Please sign in." }, 401);
  let input: { reference?: string };
  try { input = await req.json(); } catch { return json({ error: "Bad request." }, 400); }
  const db = admin();
  const { data: ok } = await db.rpc("svc_rate_limit", { p_bucket: "pay_status", p_ident: user, p_limit: 60, p_seconds: 60 });
  if (!ok) return json({ error: "Too many requests." }, 429);
  const { data: payment } = await db.rpc("svc_payment", { p_user: user, p_reference: input.reference ?? "" });
  if (!payment) return json({ error: "Payment not found." }, 404);
  if (payment.status !== "pending" || !payment.charge_id) return json({ status: payment.status });
  try {
    return json({ status: (await settle(payment, "verification")).status });
  } catch (e) {
    if (e instanceof ProviderUnavailable) return json({ status: "pending" }); // try again on the next poll
    console.error(e);
    return json({ status: "pending" });
  }
});
