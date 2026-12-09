import type { Env } from "./env.ts";

// How an instance names and themes itself: one set of settings for every app
// on the library, read from env (they are not secret). The front door at `/`,
// the library's page shell and an app's own pages (the LMS) all use them.

export type SiteLang = "fi" | "en" | "sv";

export interface Site {
  /** In the header, the `<title>` and sign-in emails. */
  name: string;
  /** A short paragraph under the name on the front door. Plain text; blank lines start a new paragraph. */
  intro: string;
  /** An `https:` image shown before the name. Its origin is added to the pages' `img-src`. */
  logoUrl: string | null;
  /** The default language (`KAMUBASE_SITE_LANG`): for a visitor whose language nothing else tells, and mail to someone with no saved language. One of `langs`. */
  lang: SiteLang;
  /** Every language the app speaks (`KAMUBASE_SITE_LANGS`, default fi and en), the default among them. Each request is answered in one of them (lang.ts). */
  langs: readonly SiteLang[];
  /** `#rrggbb`. Buttons and marks; served as `--primary` and `--primary-foreground` (theme.css). */
  accent: string;
  /**
   * An `https:` icon (favicon, home screen) in place of the generated one
   * (the site's initial on the accent). Its origin is added to `img-src`.
   */
  iconUrl: string | null;
  /** Who runs the service and how to reach them (name, address, email), plain text: the controller on the privacy page, the provider in the terms. */
  operator: string;
  /** An `https:` privacy policy elsewhere (the customer's own site); else the library's default at /privacy. */
  privacyUrl: string | null;
  /** An `https:` terms of use elsewhere; else the library's default at /terms. */
  termsUrl: string | null;
}

export const SITE_LANGS: readonly SiteLang[] = ["fi", "en", "sv"];
/** The languages of an app that names none (`KAMUBASE_SITE_LANGS` unset): Finnish and English, and the default if it is another. */
export const DEFAULT_LANGS: readonly SiteLang[] = ["fi", "en"];
export const DEFAULT_ACCENT = "#1f3a5f";
const ACCENT = /^#[0-9a-fA-F]{6}$/;
const MAX_NAME = 80;
const MAX_INTRO = 1000;
const MAX_OPERATOR = 300;

/**
 * The site settings from `KAMUBASE_SITE_NAME`, `KAMUBASE_SITE_INTRO`,
 * `KAMUBASE_SITE_LOGO_URL`, `KAMUBASE_SITE_LANG`, `KAMUBASE_SITE_LANGS`, `KAMUBASE_SITE_ACCENT`,
 * `KAMUBASE_SITE_OPERATOR`, `KAMUBASE_PRIVACY_URL` and `KAMUBASE_TERMS_URL`.
 * `defaults` are the app's (e.g. the LMS's name "Kurssit"); env wins. Without
 * either, the name is the instance's hostname. A bad value stops the boot.
 */
export function loadSite(env: Env, baseUrl: string, defaults: Partial<Site> = {}): Site {
  const name = (env.KAMUBASE_SITE_NAME ?? "").trim() || defaults.name || new URL(baseUrl).hostname;
  if (name.length > MAX_NAME) throw new Error(`KAMUBASE_SITE_NAME must be at most ${MAX_NAME} characters`);
  const intro = (env.KAMUBASE_SITE_INTRO ?? "").trim() || defaults.intro || "";
  if (intro.length > MAX_INTRO) throw new Error(`KAMUBASE_SITE_INTRO must be at most ${MAX_INTRO} characters`);
  const accent = env.KAMUBASE_SITE_ACCENT || defaults.accent || DEFAULT_ACCENT;
  if (!ACCENT.test(accent)) throw new Error("KAMUBASE_SITE_ACCENT must be a colour like #1f3a5f");
  const lang = env.KAMUBASE_SITE_LANG || defaults.lang || "fi";
  if (!SITE_LANGS.includes(lang as SiteLang)) throw new Error(`KAMUBASE_SITE_LANG must be fi, en or sv, not ${lang}`);
  const langs = siteLangs(env.KAMUBASE_SITE_LANGS, defaults.langs, lang as SiteLang);
  const logoUrl = httpsUrl("KAMUBASE_SITE_LOGO_URL", env.KAMUBASE_SITE_LOGO_URL || defaults.logoUrl || "");
  const iconUrl = httpsUrl("KAMUBASE_SITE_ICON_URL", env.KAMUBASE_SITE_ICON_URL || defaults.iconUrl || "");
  const operator = (env.KAMUBASE_SITE_OPERATOR ?? "").trim() || defaults.operator || "";
  if (operator.length > MAX_OPERATOR) throw new Error(`KAMUBASE_SITE_OPERATOR must be at most ${MAX_OPERATOR} characters`);
  const privacyUrl = httpsUrl("KAMUBASE_PRIVACY_URL", env.KAMUBASE_PRIVACY_URL || defaults.privacyUrl || "");
  const termsUrl = httpsUrl("KAMUBASE_TERMS_URL", env.KAMUBASE_TERMS_URL || defaults.termsUrl || "");
  return { name, intro, logoUrl, lang: lang as SiteLang, langs, accent, iconUrl, operator, privacyUrl, termsUrl };
}

/**
 * `KAMUBASE_SITE_LANGS` (a comma list, e.g. `fi,en,sv`), else the app's
 * default, else fi and en with the default language added. The default
 * language must be one of them. In the order given (the switch's order).
 */
function siteLangs(raw: string | undefined, appDefault: readonly SiteLang[] | undefined, lang: SiteLang): readonly SiteLang[] {
  const given = (raw ?? "").trim();
  let langs: string[];
  if (given) {
    langs = given.split(",").map((l) => l.trim().toLowerCase()).filter(Boolean);
    for (const l of langs) if (!SITE_LANGS.includes(l as SiteLang)) throw new Error(`KAMUBASE_SITE_LANGS: ${l} is not a language the library has (fi, en, sv)`);
    if (!langs.includes(lang)) throw new Error(`KAMUBASE_SITE_LANG ${lang} must be one of KAMUBASE_SITE_LANGS (${langs.join(", ")})`);
  } else {
    langs = [...(appDefault?.length ? appDefault : DEFAULT_LANGS)];
    for (const l of langs) if (!SITE_LANGS.includes(l as SiteLang)) throw new Error(`createApp({ site: { langs } }): ${l} is not a language the library has (fi, en, sv)`);
    if (!langs.includes(lang)) langs.push(lang);
  }
  return [...new Set(langs)] as SiteLang[];
}

function httpsUrl(name: string, raw: string): string | null {
  if (!raw) return null;
  let url: URL | null = null;
  try {
    url = new URL(raw);
  } catch {}
  if (!url || url.protocol !== "https:") throw new Error(`${name} must be an https URL`);
  return url.href;
}

/** The origins a page's `img-src` must allow for the site's own images (logo, icon). */
export function siteImageOrigins(site: Site): string {
  const origins = new Set([site.logoUrl, site.iconUrl].filter((u): u is string => u !== null).map((u) => new URL(u).origin));
  return [...origins].map((o) => ` ${o}`).join("");
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

// ---------- Colour arithmetic for the theme (WCAG 2 relative luminance) ----------

type Rgb = [number, number, number];
const parseHex = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
const toHex = (rgb: Rgb): string => `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast ratio of two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
function toHsl([r, g, b]: Rgb): Rgb {
  const [rn, gn, bn] = [r / 255, g / 255, b / 255];
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === rn ? (gn - bn) / d + (gn < bn ? 6 : 0) : max === gn ? (bn - rn) / d + 2 : (rn - gn) / d + 4;
  return [h / 6, sat, l];
}
function fromHsl([h, sat, l]: Rgb): Rgb {
  if (sat === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + sat) : l + sat - l * sat;
  const p = 2 * l - q;
  const channel = (t: number) => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    const v = u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
    return v * 255;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}
/**
 * Moves `hex`'s lightness (HSL, so the hue keeps its colour rather than
 * greying out) up or down in small steps until it reaches `ratio` against
 * `against`.
 */
function untilContrast(hex: string, direction: "lighter" | "darker", against: string, ratio: number): string {
  const [h, sat, l] = toHsl(parseHex(hex));
  for (let step = 0; step <= 50; step++) {
    const lightness = direction === "lighter" ? l + ((1 - l) * step) / 50 : l - (l * step) / 50;
    const c = toHex(fromHsl([h, sat, lightness]));
    if (contrast(c, against) >= ratio) return c;
  }
  return direction === "lighter" ? "#ffffff" : "#000000";
}

/** White or near-black text on the accent, whichever has more contrast. */
function textOn(hex: string): string {
  return contrast(hex, "#ffffff") >= contrast(hex, "#111111") ? "#ffffff" : "#111111";
}

// The page and card backgrounds of the default theme (Basecoat's neutral, light and dark).
const LIGHT_BG = "#ffffff";
const DARK_SURFACE = "#171717";
const DARK_BG = "#0a0a0a";

/**
 * The site's accent as shadcn/ui's primary colour, served at
 * `/_kamubase/theme.css` (after ui.css, before the customer's /site.css,
 * whose own theme block wins). Besides `--primary` and
 * `--primary-foreground` (text on it): `--ring` and `--kb-primary-text` (the
 * accent as text or a focus ring, at least 4.5:1 on the page), and in dark
 * mode (`.dark`) an accent lightened until it stands out from the dark
 * surface (3:1, like any control).
 */
export function themeColors(site: Site): { accent: string; onAccent: string; darkAccent: string; onDarkAccent: string } {
  const darkAccent = contrast(site.accent, DARK_SURFACE) >= 3 ? site.accent : untilContrast(site.accent, "lighter", DARK_SURFACE, 3);
  return { accent: site.accent, onAccent: textOn(site.accent), darkAccent, onDarkAccent: textOn(darkAccent) };
}

export function themeCss(site: Site): string {
  const { accent, onAccent, darkAccent, onDarkAccent } = themeColors(site);
  const lightText = untilContrast(accent, "darker", LIGHT_BG, 4.6);
  const darkText = untilContrast(accent, "lighter", DARK_BG, 5.5);
  const block = (sel: string, bg: string, fg: string, text: string) =>
    `${sel} {\n  --primary: ${bg};\n  --primary-foreground: ${fg};\n  --ring: ${text};\n  --kb-primary-text: ${text};\n  --sidebar-primary: ${bg};\n  --sidebar-primary-foreground: ${fg};\n  --sidebar-ring: ${text};\n}\n`;
  return block(":root", accent, onAccent, lightText) + block(".dark", darkAccent, onDarkAccent, darkText);
}
