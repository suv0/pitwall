// Makes the home-screen app icons the server serves (server/static/), from app/icons/icon.png.
// No packages: the source PNG is decoded with zlib, scaled with area averaging, written back as PNG.
// Run: node scripts/make-web-icons.mjs   (run make-icons.mjs first if you changed the drawing)
//
//   favicon.png 32            icon-192.png, icon-512.png (transparent corners, as drawn)
//   apple-touch-icon.png 180  opaque, full square: iOS rounds the corners itself and paints transparency black
//   icon-maskable-512.png     opaque, full square: Android crops it to a circle or squircle; the watch
//                             sits well inside the 80% safe zone
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { inflateSync, deflateSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "server", "static");
const BG_TOP = [26, 36, 50], BG_BOT = [12, 16, 22]; // the icon's own background gradient (make-icons.mjs)

// ---- PNG in: 8-bit RGBA, not interlaced (what make-icons.mjs writes) ----------------------------
function decode(buf) {
  let p = 8, w = 0, h = 0; const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("latin1", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); if (d[8] !== 8 || d[9] !== 6 || d[12] !== 0) throw new Error("source icon must be 8-bit RGBA, not interlaced"); }
    if (type === "IDAT") idat.push(d);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * 4, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? px[y * stride + x - 4] : 0, b = y ? px[(y - 1) * stride + x] : 0, c = x >= 4 && y ? px[(y - 1) * stride + x - 4] : 0;
      const pr = f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : (() => { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; })();
      px[y * stride + x] = (row[x] + pr) & 255;
    }
  }
  return { w, h, px };
}

// ---- scale: each destination pixel averages the source area it covers (alpha weighted) -----------
function scale({ w, h, px }, size) {
  const out = Buffer.alloc(size * size * 4), k = w / size;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0, wt = 0;
    const y0 = y * k, y1 = (y + 1) * k, x0 = x * k, x1 = (x + 1) * k;
    for (let sy = Math.floor(y0); sy < Math.min(h, Math.ceil(y1)); sy++) for (let sx = Math.floor(x0); sx < Math.min(w, Math.ceil(x1)); sx++) {
      const m = (Math.min(sy + 1, y1) - Math.max(sy, y0)) * (Math.min(sx + 1, x1) - Math.max(sx, x0)), i = (sy * w + sx) * 4, al = px[i + 3] / 255;
      r += px[i] * al * m; g += px[i + 1] * al * m; b += px[i + 2] * al * m; a += al * m; wt += m;
    }
    const i = (y * size + x) * 4;
    if (a > 0) { out[i] = r / a; out[i + 1] = g / a; out[i + 2] = b / a; out[i + 3] = (a / wt) * 255; }
  }
  return { w: size, h: size, px: out };
}

// Lays the image over the dark gradient, so no pixel is transparent.
function opaque({ w, h, px }) {
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, al = px[i + 3] / 255, t = y / (h - 1);
    for (let c = 0; c < 3; c++) out[i + c] = px[i + c] * al + (BG_TOP[c] + (BG_BOT[c] - BG_TOP[c]) * t) * (1 - al);
    out[i + 3] = 255;
  }
  return { w, h, px: out };
}

// ---- PNG out -------------------------------------------------------------------------------------
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function encode({ w, h, px }) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ih), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

const src = decode(readFileSync(join(ROOT, "app", "icons", "icon.png")));
mkdirSync(OUT, { recursive: true });
const files = {
  "favicon.png": scale(src, 32),
  "icon-192.png": scale(src, 192),
  "icon-512.png": src.w === 512 ? src : scale(src, 512),
  "icon-maskable-512.png": opaque(src.w === 512 ? src : scale(src, 512)),
  "apple-touch-icon.png": opaque(scale(src, 180)),
};
for (const [name, img] of Object.entries(files)) writeFileSync(join(OUT, name), encode(img));
console.log("web icons written to", OUT);
