// All talking to Supabase. The site never reads or writes tables: it calls api_* functions, and the
// database decides what the caller may do. Payments and pictures go through Edge Functions.
const C = window.CAMPUS_CONFIG;
export const SITE_NAME = C.SITE_NAME;
export const sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
  auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

export class ApiError extends Error { constructor(message, status, code = "") { super(message); this.status = status; this.code = code; } }

const FRIENDLY = { 401: "Please sign in to continue.", 403: "You are not allowed to do that.", 429: "You are doing that too quickly. Please wait a moment and try again." };

/** Never wait forever: a request that does not finish in time becomes a clear error. */
const withTimeout = (promise, ms, what) => Promise.race([promise, new Promise((_, no) => setTimeout(() => no(new ApiError(`${what} is taking too long. Check your internet connection and try again.`, 504)), ms))]);

// Public lists that are the same for everyone are fetched once and shared for a short while, so they can start loading early.
const SHARED = new Set(["api_home", "api_trending", "api_categories"]), shared = new Map();
export function rpc(name, args = {}) {
  if (!SHARED.has(name) || Object.keys(args).length) return rpcNow(name, args);
  const uid = state.me?.id || state.guest?.id || "", hit = shared.get(name);
  if (hit && hit.uid === uid && Date.now() - hit.at < (name === "api_categories" ? 600000 : 20000)) return hit.p;
  const p = rpcNow(name, args); shared.set(name, { at: Date.now(), p, uid });
  p.catch(() => shared.delete(name));
  return p;
}
async function rpcNow(name, args = {}) {
  const { data, error, status } = await withTimeout(sb.rpc(name, args), name === "api_upload_image" ? 60000 : 25000, "The server");
  if (error) {
    const code = Number(status) || 400;
    const known = error.message && !/^(permission denied|JWT|new row|duplicate key|invalid input)/i.test(error.message);
    throw new ApiError(code === 429 ? FRIENDLY[429] : known && code < 500 ? error.message : FRIENDLY[code] || "Something went wrong. Please try again.", code);
  }
  return data;
}

/** Call an Edge Function as the signed-in user. */
export async function fn(name, body) {
  const { data, error } = await withTimeout(sb.functions.invoke(name, { body }), 40000, "The payment service");
  if (error) {
    let msg = "Something went wrong. Please try again.", status = 500;
    try { const r = error.context; status = r.status; msg = (await r.json()).error || msg; } catch { /* keep default */ }
    throw new ApiError(status === 429 ? FRIENDLY[429] : msg, status);
  }
  return data;
}

/** Pictures come from the "img" Edge Function, which sends them with a one-year cache header. */
export const imgUrl = (id, thumb = false) => `${C.SUPABASE_URL}/functions/v1/img?id=${id}${thumb ? "&v=t" : ""}`;

// ---- pictures: shrink in the browser, then store as text ----------------------------------
function loadBitmap(file) {
  return createImageBitmap(file).catch(() => new Promise((ok, bad) => {
    const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That file is not a picture.")); i.src = URL.createObjectURL(file);
  }));
}
async function encode(bitmap, side, quality) {
  const w = bitmap.width || bitmap.naturalWidth, h = bitmap.height || bitmap.naturalHeight, k = Math.min(1, side / Math.max(w, h));
  const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  c.getContext("2d").drawImage(bitmap, 0, 0, c.width, c.height);
  let blob = await new Promise((r) => c.toBlob(r, "image/webp", quality));
  if (!blob || blob.type !== "image/webp") blob = await new Promise((r) => c.toBlob(r, "image/jpeg", Math.min(quality, 0.75))); // browsers without WebP encoding
  const bytes = new Uint8Array(await blob.arrayBuffer()); let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
export async function uploadPicture(file, { side = 1000, thumb = 360 } = {}) {
  if (!file || !/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new ApiError("Choose a JPEG, PNG or WebP picture.", 400);
  if (file.size > 12 * 1024 * 1024) throw new ApiError("That picture is too large. Choose one under 12 MB.", 400);
  const bitmap = await loadBitmap(file);
  const [data, small] = [await encode(bitmap, side, 0.7), await encode(bitmap, thumb, 0.6)];
  return (await rpc("api_upload_image", { p_data: data, p_thumb: small })).id;
}

// ---- session ------------------------------------------------------------------------------
export const state = { me: null, guest: null, meError: "" };
export async function loadMe() {
  const { data } = await sb.auth.getSession();
  if (!data.session) { state.me = null; state.guest = null; state.meError = ""; return null; }
  let me = null, err = "";
  for (let i = 0; i < 2 && !me; i++) {                 // one retry: the first call right after sign-in can fail
    try { me = await rpc("api_me"); if (!me) err = "Your account record was not found."; } catch (e) { err = e.message || "Could not reach the server."; if (i === 0) await new Promise((r) => setTimeout(r, 700)); }
  }
  // A guest is someone who paid for a ticket without an account. They keep the public site, not the app frame.
  if (me && me.is_guest) { state.guest = me; state.me = null; state.meError = ""; return null; }
  state.guest = null;
  state.me = me; state.meError = me ? "" : err;       // only replaced at the end, so other pages never see a gap
  return me;
}
/** Lets a visitor buy a ticket without an account: Supabase gives them a private guest session in this browser. */
export async function ensureSession() {
  const { data } = await sb.auth.getSession();
  if (data.session) return;
  state.starting = true;
  try {
    const { error } = await sb.auth.signInAnonymously();
    if (error) throw new ApiError(/anonymous|disabled|not enabled/i.test(error.message || "") ? "Buying without an account is not switched on yet. Please sign in or create an account to buy a ticket." : `Could not start your guest purchase: ${error.message || "unknown error"}. Please try again, or sign in to buy.`, 400);
    await loadMe();
  } finally { setTimeout(() => { state.starting = false; }, 500); }
}
export async function signInWithGoogle(next) {
  try { sessionStorage.setItem("campus.next", next || "/"); } catch { /* private mode */ }
  const { error } = await sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin + location.pathname } });
  if (error) throw new ApiError("Google sign-in is not available right now.", 500);
}
// ---- email and password accounts (Supabase Auth). Passwords never touch our code or database: Supabase stores them hashed. ----
const back = () => location.origin + location.pathname;
function authError(e) {
  const m = String(e?.message || ""), status = Number(e?.status) || 400;
  if (status === 429 || /rate limit|too many|security purposes/i.test(m)) return new ApiError("Too many attempts. Please wait a few minutes and try again.", 429);
  if (/invalid login credentials/i.test(m)) return new ApiError("The email or password is not correct.", 400);
  if (/email not confirmed/i.test(m)) return new ApiError("Please verify your email first. Open the link we sent you.", 400, "unconfirmed");
  if (/already registered|already been registered/i.test(m)) return new ApiError("That email already has an account. Sign in instead.", 400, "exists");
  if (/password/i.test(m) && /(short|least|weak|characters|should)/i.test(m)) return new ApiError(m, 400);
  if (/valid email|invalid.*email|email.*invalid/i.test(m)) return new ApiError("Enter a valid email address.", 400);
  if (/same.*password|different from the old/i.test(m)) return new ApiError("Choose a password you have not used before.", 400);
  if (/session|jwt|expired|not authenticated|missing/i.test(m)) return new ApiError("This link has expired. Please request a new one.", 401);
  return new ApiError("Something went wrong. Please try again.", status >= 500 ? status : 500);
}
/** Creates an account. Returns {signedIn} when the project does not require email verification, otherwise {verify:true}. */
export async function signUpWithEmail({ name, email, whatsapp, password, next }) {
  try { sessionStorage.setItem("campus.next", next || "/"); } catch { /* private mode */ }
  const { data, error } = await sb.auth.signUp({ email, password, options: { data: { full_name: name, whatsapp }, emailRedirectTo: back() } });
  if (error) throw authError(error);
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new ApiError("That email already has an account. Sign in instead.", 400, "exists");
  return data.session ? { signedIn: true } : { verify: true };
}
export async function signInWithEmail({ email, password }) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw authError(error);
  await loadMe();
}
export async function resendVerification(email) {
  const { error } = await sb.auth.resend({ type: "signup", email, options: { emailRedirectTo: back() } });
  if (error) throw authError(error);
}
export async function sendPasswordReset(email) {
  try { sessionStorage.setItem("campus.recovery", String(Date.now())); } catch { /* private mode */ }
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: back() });
  if (error && Number(error.status) !== 400) throw authError(error); // never reveal whether the email has an account
}
export async function setNewPassword(password) {
  const { error } = await sb.auth.updateUser({ password });
  if (error) throw authError(error);
  try { sessionStorage.removeItem("campus.recovery"); } catch { /* ignore */ }
}

export async function signOut() { await sb.auth.signOut(); state.me = null; }
