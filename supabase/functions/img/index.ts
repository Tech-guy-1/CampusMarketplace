// Serves a stored picture. The id never changes what it shows, so browsers may keep it for a year.
import { admin } from "../_shared/common.ts";

const UUID = /^[0-9a-f-]{36}$/;
const HEADERS = { "Cache-Control": "public, max-age=31536000, immutable", "X-Content-Type-Options": "nosniff", "Access-Control-Allow-Origin": "*" };

Deno.serve(async (req) => {
  const url = new URL(req.url);
  const id = url.searchParams.get("id") ?? "";
  const thumb = url.searchParams.get("v") === "t";
  if (!UUID.test(id)) return new Response("Not found", { status: 404 });
  const etag = `"${id}${thumb ? "t" : ""}"`;
  // A repeat visit is answered without touching the database.
  if (req.headers.get("If-None-Match") === etag) return new Response(null, { status: 304, headers: { ...HEADERS, ETag: etag } });
  const { data } = await admin().from("images").select(thumb ? "thumb, content_type" : "data, content_type").eq("id", id).maybeSingle();
  if (!data) return new Response("Not found", { status: 404 });
  const bytes = Uint8Array.from(atob((thumb ? (data as any).thumb : (data as any).data) as string), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { ...HEADERS, ETag: etag, "Content-Type": (data as any).content_type } });
});
