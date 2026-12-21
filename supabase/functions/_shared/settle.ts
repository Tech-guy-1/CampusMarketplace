// Settle one payment from what PayChangu says about its charge. Used by the status poll and the webhook.
import { admin } from "./common.ts";
import { readCharge } from "./paychangu.ts";

export async function settle(payment: { reference: string; amount: number; currency: string; charge_id: string }, via: string) {
  const db = admin();
  const charge = await readCharge(payment.charge_id, payment);
  if (charge.status === "successful") {
    const { data } = await db.rpc("svc_confirm_payment", { p_reference: payment.reference, p_txref: charge.txref, p_via: via });
    return { status: "successful", outcome: data?.outcome ?? "confirmed" };
  }
  if (charge.status === "failed" || charge.status === "cancelled") {
    await db.rpc("svc_close_payment", { p_reference: payment.reference, p_status: charge.status });
  }
  return { status: charge.status, outcome: charge.status };
}
