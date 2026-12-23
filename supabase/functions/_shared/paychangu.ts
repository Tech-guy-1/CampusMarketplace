// PayChangu mobile money "direct charge" (STK push). All calls use the secret key, which lives only
// in Supabase secrets (`supabase secrets set PAYCHANGU_SECRET_KEY=...`), never in the website.

const BASE = Deno.env.get("PAYCHANGU_API_BASE") ?? "https://api.paychangu.com";
export const OPERATORS: Record<string, string> = { airtel: "Airtel Money", tnm: "TNM Mpamba" };

export class ProviderError extends Error {}        // refused by PayChangu; message is safe to show
export class ProviderUnavailable extends Error {}  // could not be reached; try again later

async function call(method: string, path: string, body?: unknown): Promise<{ code: number; body: any }> {
  const key = Deno.env.get("PAYCHANGU_SECRET_KEY");
  if (!key) throw new ProviderUnavailable("Payments are not switched on yet.");
  let res: Response;
  try {
    res = await fetch(BASE + path, {
      method, headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
    });
  } catch { throw new ProviderUnavailable("Could not reach the payment provider."); }
  if (res.status >= 500) throw new ProviderUnavailable("The payment provider had a problem.");
  let parsed: any = {};
  try { parsed = await res.json(); } catch { /* empty body */ }
  return { code: res.status, body: parsed };
}

/** 0991234567, 991234567, 265991234567 or +265 99 123 4567 all become 0991234567. */
export function normaliseMobile(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.startsWith("265")) d = d.slice(3);
  if (d.startsWith("0")) d = d.slice(1);
  if (d.length !== 9 || !"89".includes(d[0])) throw new ProviderError("Enter a valid Airtel or TNM number, for example 0991 234 567.");
  return "0" + d;
}
export const maskMobile = (m: string) => m.slice(0, 3) + "****" + m.slice(-3);

const operatorCache = new Map<string, string>();
async function operatorId(key: string): Promise<string> {
  const pinned = (Deno.env.get("PAYCHANGU_OPERATOR_IDS") ?? "").split(",").map((p) => p.split("=")).find((p) => p[0]?.trim() === key);
  if (pinned?.[1]) return pinned[1].trim();
  if (operatorCache.has(key)) return operatorCache.get(key)!;
  const { body } = await call("GET", "/mobile-money");
  for (const row of Array.isArray(body?.data) ? body.data : []) {
    const label = `${row.name ?? ""} ${row.short_code ?? ""}`.toLowerCase();
    if ((key === "airtel" && label.includes("airtel")) || (key === "tnm" && (label.includes("tnm") || label.includes("mpamba")))) {
      const id = row.ref_id ?? row.id;
      if (id) { operatorCache.set(key, id); return id; }
    }
  }
  throw new ProviderError(`${OPERATORS[key]} is not available right now.`);
}

/** Send the PIN prompt to the customer's phone. Returns the charge id. */
export async function initiate(reference: string, amount: number, mobileLocal: string, operator: string): Promise<string> {
  if (!OPERATORS[operator]) throw new ProviderError("Choose Airtel Money or TNM Mpamba.");
  const chargeId = `${reference}-${crypto.randomUUID().slice(0, 6)}`.slice(0, 40);
  const { code, body } = await call("POST", "/mobile-money/payments/initialize", {
    mobile_money_operator_ref_id: await operatorId(operator), mobile: mobileLocal, amount: String(amount), charge_id: chargeId,
  });
  if (code >= 400 || body?.status !== "success") {
    console.warn("PayChangu refused charge", chargeId, code, body?.message);
    throw new ProviderError("The payment request was declined. Check the number and the network, then try again.");
  }
  return body?.data?.charge_id ?? chargeId;
}

export type Charge = { status: "pending" | "successful" | "failed" | "cancelled"; txref: string };

/** Read the charge back from PayChangu. Money counts only if amount and currency match what we asked for. */
export async function readCharge(chargeId: string, expected: { amount: number; currency: string }): Promise<Charge> {
  const { code, body } = await call("GET", `/mobile-money/payments/${encodeURIComponent(chargeId)}/verify`);
  if (code === 404) return { status: "pending", txref: "" };
  const data = body?.data ?? {};
  const remote = String(data.status ?? "").toLowerCase();
  if (["success", "successful", "completed", "paid"].includes(remote)) {
    // PayChangu writes the Malawi kwacha as "MK" in its replies (we send and store "MWK"), so both mean the same thing.
    const money = (c: unknown) => { const u = String(c ?? "").trim().toUpperCase(); return u === "MK" || u === "" ? "MWK" : u; };
    const same = Number(data.amount) === Number(expected.amount) && money(data.currency) === money(expected.currency);
    if (!same) { console.error("Amount or currency mismatch for", chargeId, "asked:", expected.amount, expected.currency, "got:", data.amount, data.currency); return { status: "pending", txref: "" }; }
    return { status: "successful", txref: String(data.trans_id ?? data.ref_id ?? chargeId) };
  }
  if (["failed", "fail", "declined", "rejected", "expired", "error"].includes(remote)) return { status: "failed", txref: "" };
  if (["cancelled", "canceled"].includes(remote)) return { status: "cancelled", txref: "" };
  return { status: "pending", txref: "" };
}

export async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
  return [...sig].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
