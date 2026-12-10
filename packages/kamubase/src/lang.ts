import { host, type RequestContext } from "./host.ts";
import type { SiteLang } from "./site.ts";

// The language of a request. An app speaks every language in
// `site.langs` (KAMUBASE_SITE_LANGS, default fi and en); each request is
// answered in one of them, chosen by `resolveLang` (first that applies):
//   1. a client script's own `KB-Lang` header (the comments' widget says
//      the language of the page it is embedded in);
//   2. the visitor's explicit choice, the `kb_lang` cookie the language
//      switch sets (POST /_kamubase/lang);
//   3. the signed-in person's saved language (the user's, or under /_/ the
//      superadmin's), saved when they switch and when a user account is made;
//   4. the browser's Accept-Language, its best supported match;
//   5. the default, `site.lang` (KAMUBASE_SITE_LANG).
// A value that is not one of the site's languages is passed over. The
// library keeps the request's language for the length of the request, so
// its own pages and `app.ui` follow it; app code asks `app.lang(c)`.

/** Every language the library has texts in. */
export const LANGS: readonly SiteLang[] = ["fi", "en", "sv"];
/** Each language's name in itself, for the language switch. */
export const LANG_NAMES: Readonly<Record<SiteLang, string>> = { fi: "Suomi", en: "English", sv: "Svenska" };
/** The locale for dates and numbers (`Intl`) in each language. */
export const LANG_LOCALES: Readonly<Record<SiteLang, string>> = { fi: "fi-FI", en: "en-GB", sv: "sv-FI" };
/** The language switch's endpoint (a POST from the instance's own pages). */
export const LANG_PATH = "/_kamubase/lang";
/** The explicit choice's cookie: `__Host-kb_lang` on https, `kb_lang` on http. */
export const LANG_COOKIE = "kb_lang";
/** A client script's own say (the comments' widget), first in the order. */
export const LANG_HEADER = "kb-lang";

/**
 * A text dictionary: the same texts in each language. Typing one with
 * `satisfies Dictionary<Texts>` (or `Dictionary<Texts, "fi" | "en">` for
 * fewer languages) makes a key missing in one language a type error.
 */
export type Dictionary<T, L extends SiteLang = SiteLang> = { readonly [K in L]: T };

export const isLang = (v: unknown, langs: readonly SiteLang[] = LANGS): v is SiteLang => typeof v === "string" && (langs as readonly string[]).includes(v);

/**
 * The best of `langs` for an Accept-Language header (`fi-FI,fi;q=0.9,en;q=0.8`),
 * by quality, then order; a region (`en-US`) counts as its language. Null
 * when none fits (or no header).
 */
export function acceptLanguage(header: string | null | undefined, langs: readonly SiteLang[]): SiteLang | null {
  if (!header) return null;
  const wanted = header
    .split(",")
    .slice(0, 30)
    .map((part, i) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const quality = q === undefined ? 1 : Number(q.slice(2));
      return { lang: tag.trim().toLowerCase().split("-")[0]!, q: Number.isFinite(quality) ? quality : 0, i };
    })
    .filter((w) => w.q > 0 && w.lang !== "*")
    .sort((a, b) => b.q - a.q || a.i - b.i);
  return wanted.find((w) => isLang(w.lang, langs))?.lang as SiteLang | undefined ?? null;
}

/** Where a request's language came from. */
export type LangSource = "header" | "cookie" | "account" | "browser" | "default";

export interface LangInputs {
  /** The `KB-Lang` header of a client script. */
  header?: string | null;
  /** The language switch's cookie. */
  cookie?: string | null;
  /** The signed-in person's saved language. Asked only when nothing before it applies. */
  account?: string | null | (() => string | null | undefined);
  /** The Accept-Language header. */
  acceptLanguage?: string | null;
  /** The site's languages. */
  langs: readonly SiteLang[];
  /** The default (`site.lang`). */
  fallback: SiteLang;
}

/** The request's language, first that applies: KB-Lang header, cookie, account, Accept-Language, default. */
export function resolveLang(i: LangInputs): { lang: SiteLang; source: LangSource } {
  const header = i.header?.trim().toLowerCase();
  if (isLang(header, i.langs)) return { lang: header, source: "header" };
  if (isLang(i.cookie, i.langs)) return { lang: i.cookie, source: "cookie" };
  const account = typeof i.account === "function" ? i.account() : i.account;
  if (isLang(account, i.langs)) return { lang: account, source: "account" };
  const browser = acceptLanguage(i.acceptLanguage, i.langs);
  if (browser) return { lang: browser, source: "browser" };
  return { lang: i.fallback, source: "default" };
}

/** A cookie's value from a Cookie header, or null. */
export function cookieOf(header: string | null | undefined, name: string): string | null {
  for (const part of (header ?? "").split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

// Made at first use, not at load: the browser runtime installs its host after its modules load.
let current: RequestContext<SiteLang> | undefined;
const context = () => (current ??= host().requestContext<SiteLang>());

/** Runs `fn` with `lang` as the request's language. */
export const runInLang = <T>(lang: SiteLang, fn: () => T): T => context().run(lang, fn);

/** The language of the request being served, or `fallback` outside one (a scheduled job, the boot). */
export const requestLang = (fallback: SiteLang): SiteLang => context().get() ?? fallback;

/**
 * A view of a dictionary in the request's language (the library's own
 * texts): each property is read from the current request's language when
 * it is read. Read it inside the request, never keep a part of it.
 */
export function inRequestLang<T extends object>(texts: Dictionary<T> | ((lang: SiteLang) => T), fallback: () => SiteLang): T {
  const now = (): T => {
    const lang = requestLang(fallback());
    return typeof texts === "function" ? texts(lang) : texts[lang];
  };
  return new Proxy({} as T, {
    get: (_, key) => Reflect.get(now(), key),
    has: (_, key) => Reflect.has(now(), key),
    ownKeys: () => Reflect.ownKeys(now()),
    getOwnPropertyDescriptor: (_, key) => {
      const d = Reflect.getOwnPropertyDescriptor(now(), key);
      return d ? { ...d, configurable: true } : undefined;
    },
  });
}

/** A text per language, or one for all (labels an app gives the library: places, steps, exports, audit words). */
export type Localized = string | Partial<Record<SiteLang, string>>;

/** A `Localized` in `lang`: that language's, else English, else Finnish, else any. */
export const textOf = (v: Localized | undefined, lang: SiteLang): string =>
  v === undefined ? "" : typeof v === "string" ? v : (v[lang] ?? v.en ?? v.fi ?? Object.values(v)[0] ?? "");

/**
 * One text in every language of a dictionary, for a label the library shows
 * (`app.addPlace({ label: localized(TEXTS, (t) => t.moderate) })`).
 */
export function localized<T>(texts: Partial<Dictionary<T>>, pick: (t: T) => string): Partial<Record<SiteLang, string>> {
  return Object.fromEntries(Object.entries(texts).map(([lang, t]) => [lang, pick(t as T)]));
}

/** Audit words of every language (`app.addAuditLabels`) from per-language maps of action to word. */
export function localizedRecord<T>(texts: Partial<Dictionary<T>>, pick: (t: T) => Record<string, string>): Record<string, Partial<Record<SiteLang, string>>> {
  const out: Record<string, Partial<Record<SiteLang, string>>> = {};
  for (const [lang, t] of Object.entries(texts)) for (const [key, text] of Object.entries(pick(t as T))) (out[key] ??= {})[lang as SiteLang] = text;
  return out;
}
