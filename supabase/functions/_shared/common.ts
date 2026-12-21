// Shared helpers for the Edge Functions.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

export const ALLOWED_ORIGIN = Deno.env.get("SITE_ORIGIN") ?? "*"; // e.g. https://yourname.github.io

export const cors = {
  "Access-Control-Allow-Origin": ALLOWED_ORIGIN,
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
  "Vary": "Origin",
};

export function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", ...extra } });
}

// Service-role client: can call the svc_* settlement functions and read images. Never sent to a browser.
export function admin() {
  return createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
}

// Who is calling? Ask Supabase Auth to check the browser's token.
export async function currentUser(req: Request): Promise<string | null> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const { data, error } = await admin().auth.getUser(token);
  return error || !data.user ? null : data.user.id;
}

// The database raises PTnnn codes; turn them into an HTTP answer.
export function dbError(error: { code?: string; message?: string }) {
  const m = /^PT(\d{3})$/.exec(error.code ?? "");
  return json({ error: error.message ?? "Something went wrong." }, m ? Number(m[1]) : 500);
}
