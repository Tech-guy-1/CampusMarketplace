// Sign in, create account, forgot password, reset password. Email and password; Supabase Auth keeps the passwords (hashed).
import { state, loadMe, signUpWithEmail, signInWithEmail, resendVerification, sendPasswordReset, setNewPassword, SITE_NAME } from "../api.js";
import { html, raw, esc, icon, toast, busy, nav, setTitle } from "../ui.js";
import { alertBox } from "../components.js";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^(265\d{9}|0\d{9}|\d{9})$/;
const safeNext = (n) => (typeof n === "string" && n.startsWith("/") && !n.startsWith("//") ? n : "");

/** Two-column layout: a solid brand panel and the form. */
const shell = (headline, text, points, body) => html`<section class="auth"><div class="auth__card">
  <aside class="auth__panel"><a class="auth__brand" href="#/"><img src="img/logo.svg" alt="" width="32" height="32"><span>${SITE_NAME}</span></a>
    <div class="auth__pitch"><h2>${headline}</h2><p>${text}</p>${points.length ? html`<ul>${points.map((p) => html`<li>${icon("circle-check", 16)} ${p}</li>`)}</ul>` : ""}</div></aside>
  <div class="auth__form"><a class="auth__back" href="#/marketplace">${icon("arrow-left", 16)} Back to marketplace</a>${body}</div></div></section>`;

const input = (o) => html`<div class="field"><div style="display:flex;justify-content:space-between;gap:.75rem"><label class="label" for="${o.id}">${o.label}</label>${o.aside || ""}</div>
  <div class="search-field">${icon(o.icon, 18)}<input class="input" id="${o.id}" name="${o.id}" type="${o.type || "text"}" ${raw(o.attrs || "")} aria-describedby="${o.id}-msg" required>${o.toggle ? html`<button class="pw-toggle" type="button" data-toggle="${o.id}" aria-label="Show password" aria-pressed="false">${icon("eye", 18)}</button>` : ""}</div>
  <p class="error" id="${o.id}-msg" role="alert" hidden></p>${o.help ? html`<p class="help" style="margin:0">${o.help}</p>` : ""}</div>`;

function fail(form, id, msg) { const p = form.querySelector(`#${id}-msg`), i = form.querySelector(`#${id}`); p.textContent = msg; p.hidden = false; i.setAttribute("aria-invalid", "true"); return i; }
function clear(form) { form.querySelectorAll(".error").forEach((p) => { p.hidden = true; p.textContent = ""; }); form.querySelectorAll("[aria-invalid]").forEach((i) => i.removeAttribute("aria-invalid")); const t = form.querySelector("[data-top]"); if (t) t.innerHTML = ""; }
const top = (form, kind, ic, msg) => { form.querySelector("[data-top]").innerHTML = alertBox(kind, ic, msg).toString(); };
function wireToggles(root) {
  root.addEventListener("click", (e) => { const b = e.target.closest("[data-toggle]"); if (!b) return; const i = root.querySelector("#" + b.dataset.toggle), show = i.type === "password";
    i.type = show ? "text" : "password"; b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "Hide password" : "Show password"); b.innerHTML = icon(show ? "eye-off" : "eye", 18).toString(); });
}
/** A resend button that waits 60 seconds between sends. */
function resendButton(host, email) {
  host.innerHTML = html`<button class="btn btn--secondary btn--sm" type="button">Resend verification email</button>`.toString();
  const b = host.querySelector("button"); let t;
  b.addEventListener("click", async () => { try { await busy(b, () => resendVerification(email)); toast("We sent another email. Check your inbox and spam folder.", "success"); let s = 60; b.disabled = true; t = setInterval(() => { b.textContent = `Resend in ${--s}s`; if (s <= 0) { clearInterval(t); b.disabled = false; b.textContent = "Resend verification email"; } }, 1000); }
    catch (x) { toast(x.message, "error"); } });
}

// ---- sign in ------------------------------------------------------------------------------
function loginView(main, query) {
  setTitle("Sign in");
  main.innerHTML = shell("Welcome back.", "Manage your orders, keep track of what you saved and stay in touch with sellers.", [], html`
    <h1 class="auth__title">Sign in</h1><p class="muted">Access your ${SITE_NAME} account.</p>
    <form id="login" class="stack" novalidate><div data-top></div>
      ${input({ id: "email", label: "Email address", icon: "mail", type: "email", attrs: 'autocomplete="email" inputmode="email" placeholder="you@example.com" maxlength="254"' })}
      ${input({ id: "password", label: "Password", icon: "lock", type: "password", toggle: true, attrs: 'autocomplete="current-password" placeholder="Your password" maxlength="72"', aside: html`<a href="#/forgot-password">Forgot password?</a>` })}
      <button class="btn btn--lg btn--block" type="submit">Sign in</button><div data-resend></div></form>
    <p class="muted auth__switch">New to ${SITE_NAME}? <a href="#/signin?mode=signup${query.next ? "&next=" + encodeURIComponent(query.next) : ""}">Create an account</a></p>`);
  if (state.me) { nav(safeNext(query.next) || homeFor(state.me)); return; }
  const f = main.querySelector("#login"); wireToggles(f);
  f.addEventListener("submit", async (e) => { e.preventDefault(); clear(f); f.querySelector("[data-resend]").innerHTML = "";
    const email = f.email.value.trim().toLowerCase(), password = f.password.value; let bad = null;
    if (!EMAIL.test(email)) bad = fail(f, "email", "Enter a valid email address.");
    if (!password) { const i = fail(f, "password", "Enter your password."); bad = bad || i; }
    if (bad) return bad.focus();
    try { await busy(f.querySelector("button[type=submit]"), () => signInWithEmail({ email, password }));
      await loadMe();
      if (!state.me) { top(f, "error", "circle-alert", `You are signed in, but your account could not be loaded: ${state.meError}`); return; }
      toast("You are signed in.", "success"); nav(safeNext(query.next) || homeFor(state.me)); }
    catch (x) { top(f, "error", "circle-alert", x.message); if (x.code === "unconfirmed") resendButton(f.querySelector("[data-resend]"), email); } });
}

// ---- create account -----------------------------------------------------------------------
function signupView(main, query) {
  setTitle("Create your account");
  main.innerHTML = shell("Start buying and selling on campus.", "One account for browsing, ordering and, when you are ready, running your own store.",
    ["Browse listings from student-run stores", "Open a store when you want to sell", "Paid stores get a blue verified badge"], html`
    <h1 class="auth__title">Create your account</h1><p class="muted">It only takes a minute.</p>
    <form id="signup" class="stack" novalidate><div data-top></div>
      ${input({ id: "name", label: "Full name", icon: "user", attrs: 'autocomplete="name" placeholder="e.g. Chisomo Banda" maxlength="80"' })}
      ${input({ id: "email", label: "Email address", icon: "mail", type: "email", attrs: 'autocomplete="email" inputmode="email" placeholder="you@example.com" maxlength="254"', help: "We may ask you to verify this email before you sign in." })}
      ${input({ id: "whatsapp", label: "WhatsApp number", icon: "phone", type: "tel", attrs: 'autocomplete="tel" inputmode="tel" placeholder="0990063000 or 265990063000" maxlength="20"', help: "Used to contact you about orders. Only our team can see it." })}
      ${input({ id: "password", label: "Password", icon: "lock", type: "password", toggle: true, attrs: 'autocomplete="new-password" placeholder="Create a password" maxlength="72"', help: "At least 8 characters." })}
      ${input({ id: "confirm", label: "Confirm password", icon: "lock", type: "password", attrs: 'autocomplete="new-password" placeholder="Repeat your password" maxlength="72"' })}
      <button class="btn btn--lg btn--block" type="submit">Create account</button>
      <p class="help" style="margin:0">By creating an account you agree to the <a href="#/terms">Terms</a>, the <a href="#/privacy">Privacy Policy</a> and the <a href="#/refunds">Refund Policy</a>.</p></form>
    <p class="muted auth__switch">Already have an account? <a href="#/signin${query.next ? "?next=" + encodeURIComponent(query.next) : ""}">Sign in</a></p>`);
  const f = main.querySelector("#signup"); wireToggles(f);
  f.addEventListener("submit", async (e) => { e.preventDefault(); clear(f);
    const v = { name: f.name.value.trim().replace(/\s+/g, " "), email: f.email.value.trim().toLowerCase(), whatsapp: f.whatsapp.value.trim(), password: f.password.value }; let bad = null;
    const mark = (id, msg) => { const i = fail(f, id, msg); bad = bad || i; };
    if (v.name.length < 2 || v.name.length > 80) mark("name", "Enter your full name.");
    if (!EMAIL.test(v.email)) mark("email", "Enter a valid email address.");
    if (!PHONE.test(v.whatsapp.replace(/[\s()+-]/g, ""))) mark("whatsapp", "Enter a Malawi number, for example 0990063000.");
    if (v.password.length < 8) mark("password", "Use at least 8 characters.");
    if (f.confirm.value !== v.password) mark("confirm", "The passwords do not match.");
    if (bad) return bad.focus();
    try {
      const r = await busy(f.querySelector("button[type=submit]"), () => signUpWithEmail({ ...v, next: safeNext(query.next) }));
      if (r.signedIn) { await loadMe(); toast("Welcome! Your account is ready.", "success"); nav(safeNext(query.next) || homeFor(state.me)); return; }
      main.innerHTML = shell("Almost there.", "Verify your email to finish creating your account.", [], html`
        <div class="auth__done">${icon("mail", 40)}<h1 class="auth__title">Check your email</h1>
        <p>We sent a verification link to <strong>${v.email}</strong>. Open it to activate your account, then sign in.</p>
        <p class="help">Nothing there? Look in your spam folder. The link works best when opened on this same device and browser.</p><div data-resend></div>
        <a class="btn btn--secondary" href="#/signin">Go to sign in</a></div>`);
      resendButton(main.querySelector("[data-resend]"), v.email);
    } catch (x) { top(f, "error", "circle-alert", x.code === "exists" ? html`${x.message} <a href="#/signin">Sign in</a> or <a href="#/forgot-password">reset your password</a>.` : x.message); } });
}

async function signin({ main, query }) {
  if (state.me) return nav(safeNext(query.next) || "/");
  return query.mode === "signup" ? signupView(main, query) : loginView(main, query);
}

// ---- forgot / reset password --------------------------------------------------------------
async function forgot({ main }) {
  setTitle("Forgot password");
  main.innerHTML = shell("Locked out?", "Enter your email and we will send you a link to choose a new password.", [], html`
    <h1 class="auth__title">Forgot your password?</h1><p class="muted">We will email you a reset link.</p>
    <form id="forgot" class="stack" novalidate><div data-top></div>
      ${input({ id: "email", label: "Email address", icon: "mail", type: "email", attrs: 'autocomplete="email" inputmode="email" placeholder="you@example.com" maxlength="254"' })}
      <button class="btn btn--lg btn--block" type="submit">Send reset link</button></form>
    <p class="muted auth__switch"><a href="#/signin">Back to sign in</a></p>`);
  const f = main.querySelector("#forgot");
  f.addEventListener("submit", async (e) => { e.preventDefault(); clear(f); const email = f.email.value.trim().toLowerCase();
    if (!EMAIL.test(email)) return fail(f, "email", "Enter a valid email address.").focus();
    try { await busy(f.querySelector("button[type=submit]"), () => sendPasswordReset(email));
      f.innerHTML = alertBox("success", "circle-check", html`If an account exists for <strong>${email}</strong>, we have sent a reset link. It works best when opened on this same device and browser.`).toString(); }
    catch (x) { top(f, "error", "circle-alert", x.message); } });
}

async function reset({ main }) {
  setTitle("Choose a new password");
  if (!state.me) { main.innerHTML = shell("Link problem.", "Reset links expire and can be used once.", [], html`<h1 class="auth__title">This link has expired</h1><p class="muted">Request a new reset link and open it in the same browser you used to ask for it.</p><a class="btn" href="#/forgot-password">Request a new link</a>`); return; }
  main.innerHTML = shell("Choose a new password.", "Pick something you have not used on other sites.", [], html`
    <h1 class="auth__title">New password</h1><p class="muted">For ${state.me.email}</p>
    <form id="reset" class="stack" novalidate><div data-top></div>
      ${input({ id: "password", label: "New password", icon: "lock", type: "password", toggle: true, attrs: 'autocomplete="new-password" placeholder="At least 8 characters" maxlength="72"' })}
      ${input({ id: "confirm", label: "Confirm new password", icon: "lock", type: "password", attrs: 'autocomplete="new-password" placeholder="Repeat your password" maxlength="72"' })}
      <button class="btn btn--lg btn--block" type="submit">Save password</button></form>`);
  const f = main.querySelector("#reset"); wireToggles(f);
  f.addEventListener("submit", async (e) => { e.preventDefault(); clear(f); let bad = null;
    if (f.password.value.length < 8) bad = fail(f, "password", "Use at least 8 characters.");
    if (f.confirm.value !== f.password.value) { const i = fail(f, "confirm", "The passwords do not match."); bad = bad || i; }
    if (bad) return bad.focus();
    try { await busy(f.querySelector("button[type=submit]"), () => setNewPassword(f.password.value)); toast("Your password has been changed.", "success"); nav("/account"); }
    catch (x) { top(f, "error", "circle-alert", x.message); } });
}

const homeFor = (me) => (!me ? "/" : me.is_admin ? "/manage" : me.role === "seller" ? "/seller" : "/account");
export function register(route) { route("/signin", signin); route("/forgot-password", forgot); route("/reset-password", reset); }
