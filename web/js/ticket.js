// Draws a ticket as a real picture (canvas), so it can be shown, downloaded or screenshotted.
// Six layouts, all solid colours. Artwork and logo come from what the store owner uploaded.
import { imgUrl } from "./api.js";

export const W = 1500, H = 500;
export const ACCENTS = [["#b91c1c", "Red"], ["#1d4ed8", "Blue"], ["#15803d", "Green"], ["#ca8a04", "Gold"], ["#7e22ce", "Purple"], ["#0f766e", "Teal"], ["#ea580c", "Orange"], ["#111827", "Black"]];
/** key: [name, what it looks like, default accent, what to upload for it] */
export const DESIGNS = {
  movie:     { name: "Movie night", note: "Grey panel, red price badge, ticket type on a coloured strip (like the MSRC movie ticket).", accent: "#b91c1c",
    cover: "Artwork without people in it, tall or square: popcorn, a film reel, a cinema screen, a pattern. It fills the left edge.", logo: "Your club or school badge, square, ideally a PNG with a transparent background." },
  flyer:     { name: "Poster and stub", note: "Your poster fills the ticket, with a white tear-off stub carrying the QR code.", accent: "#dc2626",
    cover: "Your finished event poster (no pictures of people), wide, about 3:2 or 16:9, at least 1600 px wide. Keep the bottom 15% free of important text: the venue strip covers it.", logo: "Not used by this design." },
  nightlife: { name: "Show night", note: "Dark panel with a big title, your photo on the right and a bright price stub.", accent: "#f5c400",
    cover: "Artwork or an object picture without people: a speaker, instruments, a microphone, a venue, a pattern. At least 900 px tall. A PNG with a transparent background works well.", logo: "Your brand mark, small and square. Shown above the title." },
  bold:      { name: "Bold blue", note: "Big date on the left, a price tag and QR code on a white stub.", accent: "#1d6fe0",
    cover: "A square picture without people, such as artwork, a venue or an object, at least 800 x 800 px.", logo: "Your organisation badge, square. Shown top left." },
  boarding:  { name: "Boarding pass", note: "White pass with a coloured side panel holding the holder, date, ticket and QR code.", accent: "#7f1d1d",
    cover: "A drawing, landmark, object or pattern (no people), portrait or square, at least 800 px tall. It sits beside the title.", logo: "Not used by this design." },
  fair:      { name: "Fun fair", note: "Light and cheerful, a character on the left and a big TICKET price panel.", accent: "#15803d",
    cover: "A bright picture of objects such as balloons, balls, games or food (no people), at least 800 px tall. A PNG with a transparent background works well.", logo: "Your organiser logo, square. Shown beside the organiser name." },
};
export const accentOf = (d) => d.accent || (DESIGNS[d.design] || DESIGNS.flyer).accent;

const HEAD = '"Arial Black","Segoe UI Black","Helvetica Neue",Impact,Arial,sans-serif', BODY = 'system-ui,"Segoe UI",Roboto,Arial,sans-serif', MONO = 'ui-monospace,Menlo,Consolas,monospace';
const money = (n) => "MK" + Number(n).toLocaleString("en-US");
const dashed = (c) => String(c).match(/.{1,4}/g).join("-");
function when(iso, endIso) {
  const part = (v) => { const d = new Date(v), f = (o) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Blantyre", ...o }).format(d);
    return { dow: f({ weekday: "short" }).toUpperCase(), day: f({ day: "numeric" }), mon: f({ month: "short" }).toUpperCase(), year: f({ year: "numeric" }),
      time: new Intl.DateTimeFormat("en-US", { timeZone: "Africa/Blantyre", hour: "numeric", minute: "2-digit", hour12: true }).format(d) }; };
  const s = part(iso), e = endIso ? part(endIso) : null, same = e && e.day === s.day && e.mon === s.mon && e.year === s.year;
  // dates: "25 DEC 2026" or "25 DEC - 27 DEC 2026"; range: "6:00 PM - 11:00 PM" or "6:00 PM - 27 DEC 11:00 PM"
  return { ...s, dates: e && !same ? `${s.day} ${s.mon} - ${e.day} ${e.mon} ${e.year}` : `${s.day} ${s.mon} ${s.year}`,
    range: !e ? s.time : same ? `${s.time} - ${e.time}` : `${s.time} - ${e.day} ${e.mon} ${e.time}`,
    dm: e && !same ? `${s.day}-${e.day} ${e.mon}` : `${s.day} ${s.mon}` };
}
const lum = (hex) => { const n = parseInt(hex.slice(1), 16), c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const onColour = (hex) => (lum(hex) > 0.4 ? "#111111" : "#ffffff");

const font = (c, w, s, f = BODY) => { c.font = `${w} ${s}px ${f}`; };
function fitSize(c, text, maxW, size, w, f, min = 12) { let s = size; font(c, w, s, f); while (s > min && c.measureText(text).width > maxW) { s -= 2; font(c, w, s, f); } return s; }
function lines(c, text, maxW) {
  const out = []; let cur = "";
  for (const word of String(text).split(/\s+/).filter(Boolean)) { const t = cur ? cur + " " + word : word; if (cur && c.measureText(t).width > maxW) { out.push(cur); cur = word; } else cur = t; }
  if (cur) out.push(cur); return out;
}
/** Biggest text that fits a box: wraps, shrinks, draws. Returns the y below the last line. */
function block(c, text, x, y, maxW, maxH, color, start, w = 900, f = HEAD, gap = 1.08, align = "left") {
  for (let s = start; s >= 20; s -= 2) { font(c, w, s, f); const ls = lines(c, text, maxW);
    if (ls.length * s * gap <= maxH && ls.every((l) => c.measureText(l).width <= maxW)) { c.fillStyle = color; c.textAlign = align; c.textBaseline = "top"; ls.forEach((l, i) => c.fillText(l, x, y + i * s * gap)); return y + ls.length * s * gap; } }
  font(c, w, 20, f); const ls = lines(c, text, maxW).slice(0, Math.max(1, Math.floor(maxH / 22))); c.fillStyle = color; c.textAlign = align; c.textBaseline = "top"; ls.forEach((l, i) => c.fillText(l, x, y + i * 22)); return y + ls.length * 22;
}
function text(c, s, x, y, color, size, w = 700, f = BODY, align = "left", maxW = 0) {
  const sz = maxW ? fitSize(c, s, maxW, size, w, f) : size; font(c, w, sz, f); c.fillStyle = color; c.textAlign = align; c.textBaseline = "alphabetic"; c.fillText(s, x, y);
}
function vtext(c, s, cx, cy, maxLen, size, color, w = 800, f = BODY) {
  c.save(); c.translate(cx, cy); c.rotate(-Math.PI / 2); const sz = fitSize(c, s, maxLen, size, w, f); font(c, w, sz, f); c.fillStyle = color; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(s, 0, 0); c.restore();
}
const rr = (c, x, y, w, h, r) => { c.beginPath(); c.roundRect ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); };
function cover(c, img, x, y, w, h, ay = 0.5, r = 0) {
  if (!img) return; c.save(); rr(c, x, y, w, h, r); c.clip();
  const k = Math.max(w / img.width, h / img.height), dw = img.width * k, dh = img.height * k; c.drawImage(img, x + (w - dw) / 2, y + (h - dh) * ay, dw, dh); c.restore();
}
function pin(c, x, y, s, color) { c.save(); c.fillStyle = color; c.beginPath(); c.arc(x, y - s * 0.35, s * 0.42, Math.PI, 0); c.lineTo(x, y + s * 0.55); c.closePath(); c.fill(); c.fillStyle = "rgba(0,0,0,.35)"; c.beginPath(); c.arc(x, y - s * 0.35, s * 0.16, 0, 7); c.fill(); c.restore(); }
function qr(c, value, x, y, size, pad = 12) {
  c.fillStyle = "#fff"; rr(c, x, y, size, size, 10); c.fill();
  if (typeof qrcode !== "function") return;
  const q = qrcode(0, "M"); q.addData(value); q.make(); const n = q.getModuleCount(), cell = (size - pad * 2) / n; c.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let k = 0; k < n; k++) if (q.isDark(r, k)) c.fillRect(x + pad + k * cell, y + pad + r * cell, Math.ceil(cell), Math.ceil(cell));
}
const dashV = (c, x, y1, y2, color, w = 4) => { c.save(); c.strokeStyle = color; c.lineWidth = w; c.setLineDash([14, 12]); c.beginPath(); c.moveTo(x, y1); c.lineTo(x, y2); c.stroke(); c.restore(); };

function loadImage(id, thumb) {
  return new Promise((ok) => { if (!id) return ok(null); const i = new Image(); i.crossOrigin = "anonymous"; i.onload = () => ok(i); i.onerror = () => ok(null); i.src = imgUrl(id, thumb); });
}

// ------------------------------------------------------------------------------------ layouts
function movie(c, d, A, cv, lg, T, code) {
  c.fillStyle = "#7f7b79"; c.fillRect(0, 0, W, H);
  c.strokeStyle = "#1c1917"; c.lineWidth = 12; c.beginPath(); c.arc(640, 400, 270, Math.PI * 1.05, Math.PI * 1.75); c.stroke();
  if (cv) cover(c, cv, 0, 0, 330, H); else { c.fillStyle = A; c.fillRect(0, 0, 330, H); }
  if (lg) cover(c, lg, 370, 34, 66, 66, 0.5, 8);
  text(c, (d.organiser || d.store || "").toUpperCase(), lg ? 452 : 370, 80, "#f3f4f6", 26, 700, BODY, "left", 380);
  block(c, d.title.toUpperCase(), 370, 130, 450, 240, "#f4d58d", 120);
  pin(c, 380, 462, 30, "#e5e7eb"); text(c, `${d.venue}    ${T.range}`, 404, 458, "#f3f4f6", 28, 600, BODY, "left", 560);
  c.fillStyle = A; c.beginPath(); c.arc(925, 200, 90, 0, 7); c.fill(); text(c, money(d.price), 925, 212, onColour(A), 42, 900, HEAD, "center", 140);
  c.fillStyle = A; c.fillRect(1010, 50, 70, 400); vtext(c, d.type.toUpperCase() + (d.admits > 1 ? ` (ADMITS ${d.admits})` : ""), 1045, 250, 360, 38, onColour(A), 900, HEAD);
  c.fillStyle = A; c.fillRect(1120, 50, 350, 56); text(c, T.dates, 1295, 90, onColour(A), 32, 800, BODY, "center", 320);
  qr(c, d.code, 1120, 130, 160);
  text(c, "ADMITS", 1300, 165, "#e5e7eb", 20, 700); text(c, String(d.admits), 1300, 215, "#fff", 52, 900, HEAD);
  block(c, d.holder, 1300, 232, 170, 56, "#f3f4f6", 24, 700, BODY);
  if (d.extra) block(c, d.extra, 1120, 312, 350, 70, "#e5e7eb", 24, 600, BODY);
  c.fillStyle = "#0a0a0a"; c.fillRect(1120, 396, 350, 56); text(c, "CODE: " + code, 1295, 433, "#fff", 26, 700, MONO, "center", 330);
}
function flyer(c, d, A, cv, lg, T, code) {
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, H);
  if (cv) cover(c, cv, 0, 0, 1090, H); else { c.fillStyle = A; c.fillRect(0, 0, 1090, H); block(c, d.title.toUpperCase(), 50, 60, 760, 300, onColour(A), 130); text(c, (d.organiser || d.store || "").toUpperCase(), 50, 400, onColour(A), 28, 800); }
  c.fillStyle = "#fff"; c.fillRect(0, 425, 1090, 75); pin(c, 50, 475, 36, A); text(c, d.venue, 84, 466, "#111", 30, 800, BODY, "left", d.contact ? 560 : 900);
  if (d.contact) text(c, d.contact, 1060, 466, "#111", 28, 700, BODY, "right", 360);
  c.fillStyle = A; c.beginPath(); c.arc(960, 120, 88, 0, 7); c.fill(); const t = onColour(A);
  text(c, T.day, 960, 128, t, 60, 900, HEAD, "center"); text(c, `${T.mon} ${T.year}`, 960, 158, t, 24, 800, BODY, "center", 150); text(c, T.range, 960, 186, t, 20, 700, BODY, "center", 160);
  dashV(c, 1090, 0, H, "#6b7280"); qr(c, d.code, 1185, 36, 230, 14);
  text(c, "SCAN AT THE DOOR", 1300, 292, "#111", 24, 800, BODY, "center", 360); text(c, d.type + (d.admits > 1 ? ` (admits ${d.admits})` : ""), 1300, 336, "#111", 32, 800, BODY, "center", 380);
  text(c, money(d.price), 1300, 392, A, 50, 900, HEAD, "center", 380); text(c, d.holder, 1300, 436, "#374151", 24, 600, BODY, "center", 380); text(c, code, 1300, 474, "#111", 24, 700, MONO, "center");
}
function nightlife(c, d, A, cv, lg, T, code) {
  c.fillStyle = "#0d2b1d"; c.fillRect(0, 0, W, H); c.fillStyle = "rgba(255,255,255,.05)"; for (let x = 10; x < 1130; x += 22) for (let y = 10; y < H; y += 22) c.fillRect(x, y, 3, 3);
  if (cv) cover(c, cv, 560, 0, 570, H, 1);
  if (lg) cover(c, lg, 50, 28, 56, 56, 0.5, 8);
  text(c, (d.organiser || d.store || "").toUpperCase() + (d.organiser ? " PRESENTS" : ""), lg ? 122 : 50, 66, "#e5e7eb", 24, 700, BODY, "left", 400);
  block(c, d.title.toUpperCase(), 50, 96, 560, 220, "#fff", 120);
  c.fillStyle = "#22c55e"; c.fillRect(50, 334, 390, 46); text(c, `${T.dow} ${T.dates}  ${T.range}`, 245, 367, "#06210f", 26, 900, BODY, "center", 370);
  pin(c, 62, 438, 38, "#ef4444"); block(c, d.venue, 92, 408, 480, 60, "#fff", 34, 900, HEAD, 1.05);
  if (d.extra) text(c, d.extra, 50, 482, "#cbd5e1", 22, 600, BODY, "left", 560);
  c.fillStyle = A; c.fillRect(1130, 0, 370, H); const t = onColour(A);
  vtext(c, d.type.toUpperCase() + (d.admits > 1 ? ` (ADMITS ${d.admits})` : ""), 1168, 250, 440, 34, t, 800, BODY); vtext(c, money(d.price), 1236, 250, 440, 76, t, 900, HEAD);
  qr(c, d.code, 1286, 70, 180, 12); text(c, code, 1376, 288, t, 22, 700, MONO, "center", 190); block(c, d.holder, 1376, 312, 190, 60, t, 26, 800, BODY, 1.1, "center"); if (d.contact) text(c, d.contact, 1376, 430, t, 22, 700, BODY, "center", 190);
}
function bold(c, d, A, cv, lg, T, code) {
  c.fillStyle = A; c.fillRect(0, 0, W, H); const t = onColour(A);
  if (lg) cover(c, lg, 50, 28, 62, 62, 0.5, 10);
  text(c, T.day, 50, 250, t, 180, 900, HEAD); text(c, `${T.mon} ${T.year}`, 56, 304, t, 52, 900, HEAD, "left", 330);
  c.fillStyle = "#dc2626"; c.fillRect(56, 326, 220, 52); text(c, T.range, 166, 364, "#fff", 32, 900, BODY, "center", 200);
  block(c, d.venue.toUpperCase(), 56, 398, 380, 90, t, 28, 800, BODY, 1.15);
  text(c, (d.organiser || d.store || "").toUpperCase(), lg ? 130 : 480, lg ? 66 : 62, t, 24, 700, BODY, "left", 520);
  block(c, d.title.toUpperCase(), 480, 90, 590, 190, t, 120);
  if (cv) cover(c, cv, 790, 250, 280, 230, 0.5, 18);
  if (d.extra) block(c, d.extra, 480, 300, 290, 120, t, 24, 700, BODY);
  if (d.contact) text(c, d.contact, 480, 470, t, 26, 800, BODY, "left", 290);
  c.fillStyle = "#fff"; c.fillRect(1110, 0, 390, H); dashV(c, 1110, 0, H, "rgba(0,0,0,.25)");
  c.fillStyle = A; rr(c, 1150, 36, 310, 150, 24); c.fill();
  text(c, "TICKET", 1305, 78, t, 22, 800, BODY, "center"); text(c, money(d.price), 1305, 138, t, 56, 900, HEAD, "center", 280); text(c, d.type + (d.admits > 1 ? ` (admits ${d.admits})` : ""), 1305, 170, t, 24, 700, BODY, "center", 280);
  qr(c, d.code, 1220, 212, 170, 12); text(c, code, 1305, 424, "#111", 24, 700, MONO, "center"); text(c, d.holder, 1305, 462, "#374151", 24, 600, BODY, "center", 340);
}
function boarding(c, d, A, cv, lg, T, code) {
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); c.fillStyle = A; c.fillRect(1000, 0, 500, H);
  c.fillStyle = "#fff"; c.beginPath(); c.arc(1000, 0, 24, 0, 7); c.arc(1000, H, 24, 0, 7); c.fill();
  text(c, `ENTRY PASS${d.admits > 1 ? "  /  ADMITS " + d.admits : ""}`, 50, 62, A, 24, 800, BODY, "left", 600);
  block(c, d.title.toUpperCase(), 50, 90, cv ? 610 : 900, 230, A, 128);
  if (d.organiser || d.store) text(c, "Presented by " + (d.organiser || d.store), 50, 354, "#444", 26, 600, BODY, "left", 620);
  if (d.extra) text(c, d.extra, 50, 392, "#555", 22, 500, BODY, "left", 620);
  pin(c, 62, 462, 34, A); text(c, `${d.venue}   ${T.range}`, 90, 458, "#111", 28, 800, BODY, "left", 560);
  if (cv) cover(c, cv, 700, 70, 270, 340, 0.5, 14);
  const t = onColour(A), lab = (s, y) => text(c, s, 1050, y, t === "#fff" ? "rgba(255,255,255,.7)" : "rgba(0,0,0,.6)", 16, 800), val = (s, y, sz = 28) => text(c, s, 1050, y, t, sz, 800, BODY, "left", 210);
  lab("TICKET HOLDER", 70); val(d.holder, 102); lab("DATE", 150); val(T.dates, 182); lab("TICKET", 232); val(d.type, 264); lab("PRICE", 314); val(money(d.price), 346);
  qr(c, d.code, 1290, 60, 180, 12); text(c, code, 1380, 280, t, 22, 700, MONO, "center", 190); if (d.contact) text(c, d.contact, 1380, 318, t, 22, 700, BODY, "center", 190);
  text(c, "SCAN AT THE DOOR", 1050, 450, t, 22, 800, BODY, "left", 400);
}
function fair(c, d, A, cv, lg, T, code) {
  c.fillStyle = "#ecf8d9"; c.fillRect(0, 0, W, H);
  if (cv) cover(c, cv, 0, 0, 380, H, 0.2);
  if (lg) cover(c, lg, 410, 28, 58, 58, 0.5, 10);
  text(c, (d.organiser || d.store || "").toUpperCase(), lg ? 482 : 410, 66, "#166534", 24, 800, BODY, "left", 460);
  block(c, d.title.toUpperCase(), 410, 96, 640, 190, "#166534", 120);
  c.fillStyle = "#166534"; c.fillRect(410, 306, 270, 110); text(c, T.dm, 545, 366, "#fff", 54, 900, HEAD, "center", 250); text(c, `${T.year}  ${T.range}`, 545, 402, "#d9f99d", 26, 800, BODY, "center", 250);
  if (d.extra) block(c, d.extra, 710, 306, 340, 110, "#14532d", 22, 700, BODY);
  pin(c, 420, 466, 32, A); text(c, d.venue, 446, 462, "#14532d", 26, 800, BODY, "left", 600);
  c.fillStyle = A; c.fillRect(1090, 0, 410, H); const t = onColour(A);
  text(c, "TICKET", 1295, 100, t, 56, 900, HEAD, "center"); text(c, money(d.price), 1295, 200, t, 100, 900, HEAD, "center", 380);
  text(c, d.type + (d.admits > 1 ? ` (admits ${d.admits})` : ""), 1295, 250, t === "#fff" ? "#d9f99d" : t, 30, 800, BODY, "center", 380);
  qr(c, d.code, 1330, 296, 140, 10); text(c, d.holder, 1115, 336, t, 24, 800, BODY, "left", 200); text(c, code, 1115, 378, t, 21, 700, MONO, "left", 205); if (d.contact) text(c, d.contact, 1115, 416, t, 21, 700, BODY, "left", 205);
}
const LAYOUT = { movie, flyer, nightlife, bold, boarding, fair };

/** d: {design, accent, title, organiser, extra, contact, venue, starts_at, type, price, admits, holder, code, store, cover, logo} */
export async function drawTicket(canvas, d) {
  d = { ...d, contact: d.contact ? "Help: " + String(d.contact).replace(/^(help|support)\s*:?\s*/i, "") : "" };
  canvas.width = W; canvas.height = H;
  const c = canvas.getContext("2d"), [cv, lg] = await Promise.all([loadImage(d.cover), loadImage(d.logo)]);
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  const A = accentOf(d), layout = LAYOUT[d.design] || flyer;
  c.clearRect(0, 0, W, H); c.textBaseline = "alphabetic";
  layout(c, { ...d, title: d.title || "Your event", venue: d.venue || "Venue", type: d.type || "Ticket", holder: d.holder || "Ticket holder" }, A, cv, lg, when(d.starts_at || Date.now() + 864e6, d.ends_at), dashed(d.code || "ABCDEFGH1234"));
  return canvas;
}
/** Builds a ticket from a row returned by api_my_tickets. */
export const fromTicket = (t) => ({ design: t.event.design, accent: t.event.accent, title: t.event.title, organiser: t.event.organiser, extra: t.event.extra, contact: t.event.contact, venue: t.event.venue,
  starts_at: t.event.starts_at, ends_at: t.event.ends_at, type: t.type, price: t.price, admits: t.admits, holder: t.holder, code: t.code, store: t.store, cover: t.event.cover, logo: t.event.logo });
export const fileName = (d) => `Ticket ${d.title} ${dashed(d.code)}`.replace(/[^A-Za-z0-9 _.-]+/g, "").trim().replace(/\s+/g, " ") + ".png";
export function download(canvas, name) {
  canvas.toBlob((blob) => { if (!blob) return; const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, "image/png");
}
