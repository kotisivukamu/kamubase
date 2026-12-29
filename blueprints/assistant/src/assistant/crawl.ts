// Reads the business's website into the assistant's content: the pages the
// settings list, and those of its sitemap. Run only on demand (the tool
// assistant_pages_refresh): a price changed on the site is in the answers
// after the next refresh somebody asks for.
//
// Only the instance's trusted sites are read (KAMUBASE_TRUSTED_ORIGINS, set
// by the platform, the same list the widget is allowed on). The addresses
// come from settings an agent may write, so they are never enough by
// themselves: an address on any other host is refused, redirects are
// followed by hand and only within those hosts.
//
// A page that fails keeps its last text; the failure is recorded on its row
// (store.pageFailed) for the status tool, the admin page and the weekly mail.

import { sha256Hex } from "@kamubase/core";
import { type AssistantConfig, MAX_PAGES } from "./config.ts";
import { type Lang, LANGS } from "./search.ts";
import type { Store } from "./store.ts";

const PAGE_BYTES = 1_500_000;
const PAGE_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 3;
/** The most text kept of one page. */
const PAGE_CHARS = 60_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", auml: "ä", ouml: "ö", aring: "å", Auml: "Ä", Ouml: "Ö", Aring: "Å", euro: "€", ndash: "-", mdash: "-", hellip: "…", copy: "©" };
const decode = (text: string) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
    }
    return ENTITIES[e] ?? m;
  });

export interface PageText {
  title: string;
  /** The page's text as Markdown-like plain text: headings as "# ...", one block per paragraph. */
  body: string;
  /** From <html lang>, when it is one of the assistant's languages. */
  lang: Lang | "";
}

/**
 * The readable text of an HTML page: the <main> or <article> when there is
 * one, without scripts, styles, navigation, header, footer and forms. A
 * small extractor, not a browser: text a page builds with scripts is not seen.
 */
export function extractText(html: string): PageText {
  const title = decode((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim());
  const declared = (/<html[^>]*\blang=["']?([a-zA-Z]{2})/i.exec(html)?.[1] ?? "").toLowerCase();
  let text = html.replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style|noscript|svg|template|iframe|select|button)\b[\s\S]*?<\/\1>/gi, " ");
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(text)?.[1] ?? /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(text)?.[1];
  text = main ?? (/<body\b[^>]*>([\s\S]*)<\/body>/i.exec(text)?.[1] ?? text);
  text = text
    .replace(/<(nav|header|footer|form|aside)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level: string, inner: string) => `\n\n${"#".repeat(Number(level))} ${inner.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()}\n\n`)
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(br|\/tr)\b[^>]*>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " | ")
    .replace(/<\/?(p|div|section|ul|ol|table|blockquote|dl|dt|dd|figure|figcaption|address|pre)\b[^>]*>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ");
  const body = decode(text)
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, PAGE_CHARS);
  return { title, body, lang: LANGS.includes(declared as Lang) ? (declared as Lang) : "" };
}

export interface RefreshResult {
  pages: number;
  ok: number;
  changed: number;
  failed: { url: string; error: string }[];
  removed: number;
}

export interface Crawler {
  /** Reads every source page of the live version now. */
  refresh(signal?: AbortSignal): Promise<RefreshResult>;
}

export function createCrawler(deps: { store: Store; fetch: typeof fetch; trustedOrigins: readonly string[] }): Crawler {
  const { store } = deps;
  const allowed = (url: URL) => deps.trustedOrigins.includes(url.origin);

  /** A GET within the trusted sites, redirects followed by hand. Throws a short code. */
  const get = async (address: string, signal?: AbortSignal): Promise<{ text: string; type: string }> => {
    let url = new URL(address);
    for (let hop = 0; ; hop++) {
      if (!allowed(url)) throw new Error("NOT_A_TRUSTED_SITE");
      const timeout = AbortSignal.timeout(PAGE_TIMEOUT_MS);
      const res = await deps.fetch(url, { redirect: "manual", headers: { accept: "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }).catch((err: unknown) => {
        throw new Error(timeout.aborted ? "TIMEOUT" : signal?.aborted ? "STOPPED" : err instanceof Error && err.message === "NOT_A_TRUSTED_SITE" ? err.message : "NETWORK");
      });
      if (res.status >= 300 && res.status < 400) {
        await res.body?.cancel().catch(() => {});
        const next = res.headers.get("location");
        if (!next || hop >= MAX_REDIRECTS) throw new Error("TOO_MANY_REDIRECTS");
        url = new URL(next, url);
        continue;
      }
      if (!res.ok) {
        await res.body?.cancel().catch(() => {});
        throw new Error(`HTTP_${res.status}`);
      }
      // Read in pieces and given up on at the limit: a page is never held whole before its size is known.
      const pieces: Uint8Array[] = [];
      let size = 0;
      if (res.body) {
        for await (const piece of res.body as unknown as AsyncIterable<Uint8Array>) {
          size += piece.byteLength;
          if (size > PAGE_BYTES) {
            await res.body.cancel().catch(() => {});
            throw new Error("TOO_LARGE");
          }
          pieces.push(piece);
        }
      }
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const piece of pieces) {
        bytes.set(piece, at);
        at += piece.byteLength;
      }
      return { text: new TextDecoder().decode(bytes), type: (res.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() };
    }
  };

  const sourceUrls = async (config: AssistantConfig, signal: AbortSignal | undefined, failed: RefreshResult["failed"]): Promise<string[]> => {
    const urls = [...config.sources.urls];
    if (config.sources.sitemap) {
      try {
        const { text } = await get(config.sources.sitemap, signal);
        for (const m of text.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)) urls.push(decode(m[1]!));
      } catch (err) {
        failed.push({ url: config.sources.sitemap, error: (err as Error).message });
      }
    }
    const max = Math.min(config.sources.maxPages, MAX_PAGES);
    const unique: string[] = [];
    for (const raw of urls) {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        continue;
      }
      url.hash = "";
      if (allowed(url) && !unique.includes(url.href) && unique.length < max) unique.push(url.href);
    }
    return unique;
  };

  return {
    async refresh(signal) {
      const config = store.live().config;
      const failed: RefreshResult["failed"] = [];
      const urls = await sourceUrls(config, signal, failed);
      let ok = 0;
      let changed = 0;
      for (const url of urls) {
        if (signal?.aborted) break;
        try {
          const { text, type } = await get(url, signal);
          if (type !== "" && type !== "text/html" && type !== "application/xhtml+xml" && type !== "text/plain" && type !== "text/markdown") throw new Error("NOT_HTML");
          const page = type === "text/plain" || type === "text/markdown" ? { title: "", body: text.slice(0, PAGE_CHARS).trim(), lang: "" as const } : extractText(text);
          if (page.body.length < 20) throw new Error("NO_TEXT");
          if (store.pageFetched(url, { title: page.title || new URL(url).pathname, body: page.body, lang: page.lang, hash: await sha256Hex(page.body) })) changed += 1;
          ok += 1;
        } catch (err) {
          const error = (err as Error).message;
          store.pageFailed(url, /^[A-Z_0-9]+$/.test(error) ? error : "ERROR");
          failed.push({ url, error: /^[A-Z_0-9]+$/.test(error) ? error : "ERROR" });
        }
      }
      // A sitemap that failed says nothing about which pages are gone: keep them all then.
      const removed = signal?.aborted || failed.some((f) => f.url === config.sources.sitemap) ? 0 : store.keepPages(urls);
      store.ensureIndexed();
      return { pages: urls.length, ok, changed, failed, removed };
    },
  };
}
