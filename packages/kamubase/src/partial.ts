import type { Context, MiddlewareHandler } from "hono";

// Partial page updates and prefetch, the server's half (ui.js is the other).
//
// A form or link marked `data-kb-target="name"` (ui.partial / ui.form /
// the `target` options of the helpers) is sent by ui.js in the background
// with the header `KB-Partial: name [name ...]`. The handler is the same one
// a plain form post reaches: it does its work and redirects (303), or
// renders the page again with an error (4xx). Three things happen here so
// the handler never has to know:
//   - a redirect back to the page the request came from (`KB-From`) is
//     followed on the server, so the answer arrives in one round trip;
//   - a redirect anywhere else becomes `200` + `KB-Redirect: <url>`, which
//     ui.js follows as a full navigation (fetch cannot see a redirect);
//   - the page shells answer only the named regions (`ui.region`) instead
//     of the whole document, when they are all on the page.
// Without JavaScript the same form posts, redirects and loads the page.
//
// Prefetch: ui.js prefetches same-origin links on hover, touch and focus
// (Speculation Rules), so a GET must never do anything. Paths that do
// (sign-in links, downloads that are audited) are listed here: speculative
// requests to them are refused, and the same list goes to ui.js on every
// page (`data-kb-no-prefetch`), which never asks for them.

export const PARTIAL_HEADER = "kb-partial";
const FROM_HEADER = "kb-from";
export const REDIRECT_HEADER = "kb-redirect";
export const LOCATION_HEADER = "kb-location";

const REGION_NAME = /^[a-z][a-z0-9-]{0,40}$/;
export const isRegionName = (name: string): boolean => REGION_NAME.test(name);

/** The regions a partial request asks for, or null for an ordinary request. */
export function partialTargets(c: Context | Request): string[] | null {
  const headers = c instanceof Request ? c.headers : c.req.raw.headers;
  const value = headers.get(PARTIAL_HEADER);
  if (value === null) return null;
  const names = value.split(/\s+/).filter(isRegionName);
  return names.length ? names.slice(0, 8) : null;
}

/** A request the browser made ahead of a click (Speculation Rules or `<link rel=prefetch>`), not a navigation. */
export function isSpeculative(c: Context | Request): boolean {
  const headers = c instanceof Request ? c.headers : c.req.raw.headers;
  return /prefetch|prerender/i.test(`${headers.get("sec-purpose") ?? ""} ${headers.get("purpose") ?? ""} ${headers.get("x-moz") ?? ""}`);
}

/**
 * Library GET paths that do something: an emailed sign-in link (`/auth/`,
 * `/_/auth/`: the verify step uses the token up), files on signed URLs,
 * the snapshot and CSV exports (audited, and the snapshot is heavy).
 * Prefixes of the path.
 */
export const LIBRARY_NO_PREFETCH = ["/auth/", "/_/auth/", "/_files/", "/_/backup/snapshot", "/_/export/", "/_/sql/csv"] as const;

export const noPrefetchMatch = (prefixes: readonly string[], path: string): boolean => prefixes.some((p) => path.startsWith(p));

/** Refuses speculative requests for the listed paths; the click that may follow is an ordinary request. */
export function refuseSpeculative(prefixes: () => readonly string[]): MiddlewareHandler {
  return async (c, next) => {
    if (c.req.method === "GET" && isSpeculative(c) && noPrefetchMatch(prefixes(), c.req.path)) {
      return c.body(null, 503, { "cache-control": "no-store", "retry-after": "0" });
    }
    await next();
  };
}

const startMarker = (name: string) => `data-kb-region="${name}"`;
export const endMarker = (name: string) => `<!--/kb-region:${name}-->`;

/**
 * The named regions cut out of a rendered page, with its `<title>`, or null
 * when one of them is not on it. `ui.region` writes the start attribute and
 * an end comment, so no parsing is needed (text in a region is escaped, so
 * neither can come from content).
 */
export function extractRegions(page: string, names: readonly string[]): string | null {
  const parts: string[] = [];
  const title = /<title>[^<]*<\/title>/.exec(page)?.[0];
  if (title) parts.push(title);
  for (const name of names) {
    const at = page.indexOf(startMarker(name));
    if (at < 0) return null;
    const open = page.lastIndexOf("<", at);
    const end = page.indexOf(endMarker(name), at);
    if (open < 0 || end < 0) return null;
    parts.push(page.slice(open, end));
  }
  return parts.join("\n");
}

/** A page, or for a partial request only its asked-for regions (the whole page when one is missing). */
export function pageResponse(c: Context, page: string, status: number, headers: Record<string, string>): Response {
  const names = partialTargets(c);
  const body = names ? (extractRegions(page, names) ?? page) : page;
  return c.html(body, status as 200, names ? { ...headers, vary: "KB-Partial" } : headers);
}

/**
 * For partial requests: a redirect back to the page the request came from
 * is followed here (an internal GET with the same cookies), anything else
 * becomes `200` + `KB-Redirect` for ui.js to follow as a navigation.
 */
export function partialRedirects(dispatch: (request: Request, env: unknown) => Response | Promise<Response>): MiddlewareHandler {
  return async (c, next) => {
    await next();
    if (!partialTargets(c)) return;
    const res = c.res;
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) return;
    const here = new URL(c.req.url);
    const target = new URL(location, here);
    const from = c.req.header(FROM_HEADER) ?? "";
    const sameOrigin = target.origin === here.origin;
    // Set-Cookie on the redirect would be missing from the internal request: let the browser go there itself.
    if (sameOrigin && target.pathname === from && !res.headers.has("set-cookie")) {
      const headers = new Headers(c.req.raw.headers);
      for (const h of ["content-type", "content-length", "transfer-encoding"]) headers.delete(h);
      const followed = await dispatch(new Request(target, { method: "GET", headers }), c.env);
      if (!(followed.status >= 300 && followed.status < 400)) {
        const out = new Response(followed.body, followed);
        out.headers.set(LOCATION_HEADER, target.pathname + target.search);
        return replace(c, out);
      }
      const again = followed.headers.get("location");
      if (again) return replace(c, redirectAnswer(new URL(again, target).href, here, followed.headers));
    }
    replace(c, redirectAnswer(target.href, here, res.headers));
  };
}

/** Replaces the response outright (assigning c.res merges the old one's headers into the new). */
function replace(c: Context, res: Response): void {
  c.res = undefined;
  c.res = res;
}

function redirectAnswer(to: string, here: URL, from?: Headers): Response {
  const target = new URL(to);
  const headers = new Headers({ "cache-control": "no-store", [REDIRECT_HEADER]: target.origin === here.origin ? target.pathname + target.search + target.hash : target.href });
  for (const cookie of from?.getSetCookie() ?? []) headers.append("set-cookie", cookie);
  return new Response(null, { status: 200, headers });
}
