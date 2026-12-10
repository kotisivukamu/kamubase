import { host } from "./host.ts";
import { escapeHtml, type Site, themeColors } from "./site.ts";

// The site's icons, made from its settings so every app has one without doing
// anything: the site's initial on its accent colour, like the brand square in
// the top bar. /icon.svg (linked from every page shell; follows dark mode),
// /favicon.ico (a 32px PNG in an ICO, for whatever asks for that path) and
// /apple-touch-icon.png (180px, the home screen). No request leaves the
// instance. KAMUBASE_SITE_ICON_URL replaces all three; a customer route for
// any of the paths wins over the default.

/** The initial shown: the name's first letter or digit, accents dropped (Ä → A). */
export function initialOf(name: string): string {
  const ch = [...name.trim().normalize("NFD").replace(/[̀-ͯ]/g, "")].find((c) => /[\p{L}\p{N}]/u.test(c));
  return (ch ?? "K").toUpperCase();
}

export function iconSvg(site: Site): string {
  const c = themeColors(site);
  const letter = escapeHtml([...site.name.trim()].find((ch) => /[\p{L}\p{N}]/u.test(ch))?.toUpperCase() ?? "K");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<style>rect{fill:${c.accent}}text{fill:${c.onAccent}}@media (prefers-color-scheme:dark){rect{fill:${c.darkAccent}}text{fill:${c.onDarkAccent}}}</style>
<rect width="64" height="64" rx="14"/>
<text x="32" y="45" text-anchor="middle" font-family="system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif" font-size="38" font-weight="700">${letter}</text>
</svg>
`;
}

// A 5x7 pixel font for the raster icons (no font files, no rasteriser): the
// letter is drawn in crisp blocks, which reads well at favicon sizes.
const FONT: Record<string, string> = {
  A: "01110100011000111111100011000110001",
  B: "11110100011000111110100011000111110",
  C: "01110100011000010000100001000101110",
  D: "11110100011000110001100011000111110",
  E: "11111100001000011110100001000011111",
  F: "11111100001000011110100001000010000",
  G: "01110100011000010111100011000101111",
  H: "10001100011000111111100011000110001",
  I: "01110001000010000100001000010001110",
  J: "00111000100001000010000101001001100",
  K: "10001100101010011000101001001010001",
  L: "10000100001000010000100001000011111",
  M: "10001110111010110101100011000110001",
  N: "10001100011100110101100111000110001",
  O: "01110100011000110001100011000101110",
  P: "11110100011000111110100001000010000",
  Q: "01110100011000110001101011001001101",
  R: "11110100011000111110101001001010001",
  S: "01111100001000001110000010000111110",
  T: "11111001000010000100001000010000100",
  U: "10001100011000110001100011000101110",
  V: "10001100011000110001100010101000100",
  W: "10001100011000110101101011010101010",
  X: "10001100010101000100010101000110001",
  Y: "10001100010101000100001000010000100",
  Z: "11111000010001000100010001000011111",
  "0": "01110100011001110101110011000101110",
  "1": "00100011000010000100001000010001110",
  "2": "01110100010000100010001000100011111",
  "3": "11111000100010000010000011000101110",
  "4": "00010001100101010010111110001000010",
  "5": "11111100001111000001000011000101110",
  "6": "00110010001000011110100011000101110",
  "7": "11111000010001000100010000100001000",
  "8": "01110100011000101110100011000101110",
  "9": "01110100011000101111000010001001100",
};

/** CRC-32 (ISO 3309, as PNG chunks carry it). */
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const rgb = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** A square RGBA PNG: the accent (corners rounded by `radius`, anti-aliased) with the initial in blocks. */
export function iconPng(site: Site, size: number, radius = 0): Uint8Array {
  const c = themeColors(site);
  const [br, bg, bb] = rgb(c.accent);
  const [fr, fg, fb] = rgb(c.onAccent);
  const glyph = FONT[initialOf(site.name)] ?? "";
  const on = (col: number, row: number) => col >= 0 && col < 5 && row >= 0 && row < 7 && glyph[row * 5 + col] === "1";
  // Small sizes draw the 5x7 cells as they are (crisp at 32 px). Larger ones
  // draw the same letter as round strokes through the cells' centres,
  // antialiased, so a 180 px touch icon is smooth instead of blocky.
  const smooth = size >= 64;
  const scale = smooth ? (size * 0.6) / 7 : Math.max(1, Math.round((size * 0.6) / 7));
  const gx = smooth ? (size - 5 * scale) / 2 : Math.floor((size - 5 * scale) / 2);
  const gy = smooth ? (size - 7 * scale) / 2 : Math.floor((size - 7 * scale) / 2);
  const segments: [number, number, number, number][] = [];
  for (let row = 0; row < 7; row++) {
    for (let col = 0; col < 5; col++) {
      if (!on(col, row)) continue;
      segments.push([col, row, col, row]);
      if (on(col + 1, row)) segments.push([col, row, col + 1, row]);
      if (on(col, row + 1)) segments.push([col, row, col, row + 1]);
      // A diagonal step only where no square corner already joins the two.
      if (on(col + 1, row + 1) && !on(col + 1, row) && !on(col, row + 1)) segments.push([col, row, col + 1, row + 1]);
      if (on(col - 1, row + 1) && !on(col - 1, row) && !on(col, row + 1)) segments.push([col, row, col - 1, row + 1]);
    }
  }
  const HALF = 0.56;
  const nearStroke = (cx: number, cy: number) => {
    for (const [x1, y1, x2, y2] of segments) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = dx * dx + dy * dy;
      const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((cx - x1) * dx + (cy - y1) * dy) / len));
      const ex = cx - (x1 + t * dx);
      const ey = cy - (y1 + t * dy);
      if (ex * ex + ey * ey <= HALF * HALF) return true;
    }
    return false;
  };
  /** How much of the pixel the letter covers: whole cells when small, 4x4 samples of the strokes when large. */
  const ink = (x: number, y: number) => {
    if (!smooth) return on(Math.floor((x - gx) / scale), Math.floor((y - gy) / scale)) ? 1 : 0;
    let inside = 0;
    for (let sy = 0; sy < 4; sy++) {
      for (let sx = 0; sx < 4; sx++) {
        if (nearStroke((x + (sx + 0.5) / 4 - gx) / scale - 0.5, (y + (sy + 0.5) / 4 - gy) / scale - 0.5)) inside++;
      }
    }
    return inside / 16;
  };
  /** How much of the pixel is inside the rounded square, 4x4 samples. */
  const coverage = (x: number, y: number) => {
    if (radius === 0) return 1;
    let inside = 0;
    for (let sy = 0; sy < 4; sy++) {
      for (let sx = 0; sx < 4; sx++) {
        const px = x + (sx + 0.5) / 4;
        const py = y + (sy + 0.5) / 4;
        const dx = Math.max(radius - px, px - (size - radius), 0);
        const dy = Math.max(radius - py, py - (size - radius), 0);
        if (dx * dx + dy * dy <= radius * radius) inside++;
      }
    }
    return inside / 16;
  };
  const raw = new Uint8Array(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) {
    const row = y * (size * 4 + 1);
    raw[row] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      const i = row + 1 + x * 4;
      const a = ink(x, y);
      raw[i] = Math.round(br + (fr - br) * a);
      raw[i + 1] = Math.round(bg + (fg - bg) * a);
      raw[i + 2] = Math.round(bb + (fb - bb) * a);
      raw[i + 3] = Math.round(255 * coverage(x, y));
    }
  }
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, size);
  hv.setUint32(4, size);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", host().deflate(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** An ICO holding one PNG image (every current browser reads PNG-in-ICO). */
export function iconIco(site: Site): Uint8Array {
  const png = iconPng(site, 32, 7);
  const out = new Uint8Array(22 + png.length);
  const v = new DataView(out.buffer);
  v.setUint16(2, 1, true); // type: icon
  v.setUint16(4, 1, true); // one image
  out[6] = 32;
  out[7] = 32;
  v.setUint16(10, 1, true); // planes
  v.setUint16(12, 32, true); // bits per pixel
  v.setUint32(14, png.length, true);
  v.setUint32(18, 22, true);
  out.set(png, 22);
  return out;
}

/** The `<head>` tags for the icons and the browser's theme colour; every page shell writes these. */
export function iconLinks(site: Site): string {
  const c = themeColors(site);
  const theme = `<meta name="theme-color" content="${c.accent}" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="${c.darkAccent}" media="(prefers-color-scheme: dark)">`;
  if (site.iconUrl) {
    const href = escapeHtml(site.iconUrl);
    return `<link rel="icon" href="${href}">\n<link rel="apple-touch-icon" href="${href}">\n${theme}`;
  }
  return `<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
${theme}`;
}
