// PayChangu -> "this charge changed". We trust nothing in the body: the signature must match, and then
// we ask PayChangu for the charge itself before changing anything.
import { admin, json } from "../_shared/common.ts";
import { hmacHex, ProviderUnavailable, safeEqual } from "../_shared/paychangu.ts";
import { settle } from "../_shared/settle.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const secret = Deno.env.get("PAYCHANGU_WEBHOOK_SECRET");
  const raw = await req.text();
  const sent = req.headers.get("Signature") ?? "";
  if (!secret || !sent || !safeEqual(sent, await hmacHex(secret, raw))) return json({ error: "invalid" }, 400); // fail closed
  let body: any;
  try { body = JSON.parse(raw); } catch { return json({ error: "invalid" }, 400); }
  const db = admin();
  const charge = String(body.charge_id ?? "");
  const { data: payment } = charge ? await db.rpc("svc_payment_by_charge", { p_charge: charge }) : { data: null };
  if (!payment) return json({ ok: true, outcome: "unknown_charge" }); // acknowledge so PayChangu stops retrying
  try {
    const result = await settle(payment, "webhook");
    await db.rpc("svc_event", { p_event: `${charge}:${result.status}`, p_reference: payment.reference, p_status: result.status, p_outcome: result.outcome, p_raw: body });
    return json({ ok: true, outcome: result.outcome });
  } catch (e) {
    if (e instanceof ProviderUnavailable) return json({ error: "try again" }, 503); // PayChangu will retry
    console.error(e);
    return json({ error: "try again" }, 500);
  }
});
