import { type App, type Context, type Dictionary, escapeHtml, html, loadAssets, type SiteLang } from "@kamubase/core";
import type { Lang } from "./text.ts";
import { type Embed, EMBED_ORIGINS, embedSrc } from "./embed.ts";

// The student pages: one page from app.renderPage (so the header, footer
// and background are the repo's public shell, src/site/shell.ts, the same
// as on the front page and the account page) with an empty #app that the
// static ES modules in public/ fill, on the library's design system
// (/_kamubase/ui.css). The account area is in that header, drawn by the
// server; the client renders the views only. Routing happens in the
// browser, so every page path answers with the same page. The site's
// name, logo and accent are the library's site settings (KAMUBASE_SITE_*).
// The page's <html lang> is the request's language (app.lang), and the
// client's texts follow it.

// Paths that belong to the API or the library. They never get the page, so a
// wrong API path still answers with a JSON error.
const NOT_PAGES = /^\/(api|auth|auth-password|profile|admin|_|_kamubase|_files|hooks|assets)(\/|$)/;

export async function addPages(app: App): Promise<void> {
  const { routes, pages, config, site } = app;

  // Videos play from, and uploads go to, presigned bucket URLs. That host is
  // derived the same way the storage builds its URLs.
  const storage: string[] = [];
  if (config.s3) {
    const endpoint = new URL(config.s3.endpoint);
    storage.push(`${endpoint.protocol}//${config.s3.bucket}.${endpoint.host}`);
  }
  const security = { "x-content-type-options": "nosniff", "referrer-policy": "same-origin" };
  const assets = await loadAssets(new URL("../../public/courses", import.meta.url));

  // data-no-prefetch: the views' links are this page again, routed in the browser.
  const page = (c: Context, status: 200 | 404 = 200) =>
    app.renderPage(c, {
      status,
      main: html`<div id="app" class="lms-app" data-no-prefetch></div>`,
      styles: ["/assets/app.css"],
      modules: ["/assets/app.js"],
      allow: { media: storage, connect: storage },
    });

  // `lang` is this request's; `langs` every language the instance speaks.
  routes.get("/api/site", (c) => c.json({ name: site.name, lang: app.lang(c), langs: site.langs, logo_url: site.logoUrl }));
  routes.get("/assets/:file", (c) => assets.response(c.req.param("file"), security, c.req.raw) ?? c.json({ error: "Not found" }, 404));
  // Default pages: a customer repo's own route for one of these paths wins.
  for (const path of ["/", "/sign-in", "/courses/*"]) pages.get(path, (c) => page(c));

  // Anything else: the page for a browser asking for one (the client
  // shows "not found"), a JSON error for everything else.
  routes.notFound((c) => {
    const path = new URL(c.req.url).pathname;
    const wantsPage = c.req.method === "GET" && !NOT_PAGES.test(path) && (c.req.header("accept") ?? "").includes("text/html");
    return wantsPage ? page(c, 404) : c.json({ error: "Not found" }, 404);
  });
}

const PLAYER_TEXT = {
  fi: { video: "Video", unavailable: "Video ei ole saatavilla." },
  en: { video: "Video", unavailable: "The video is not available." },
} satisfies Dictionary<{ video: string; unavailable: string }, Lang>;

/**
 * The player page of an embedded video (GET /lessons/:id/player), framed by
 * the lesson page and the teacher's lesson page. The students' shell keeps
 * its strict CSP with no third-party frames; this page alone allows the one
 * origin its player comes from (frame-src), may be framed by the instance's
 * own pages only (frame-ancestors 'self'), and sends the provider only the
 * instance's origin as the referrer (YouTube's embed refuses to play
 * without one). Without an embed (locked, missing) it is a short notice with
 * no frame at all.
 */
export function playerPage(c: Context, lang: SiteLang, p: { status: 200 | 401 | 403 | 404; embed?: Embed; title?: string }): Response {
  const t = lang === "en" ? PLAYER_TEXT.en : PLAYER_TEXT.fi;
  const frame = p.embed ? ` ${EMBED_ORIGINS[p.embed.provider]}` : "";
  const csp = [
    "default-src 'none'",
    "style-src 'self'",
    ...(frame ? [`frame-src${frame}`] : []),
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
  const body = p.embed
    ? `<iframe src="${escapeHtml(embedSrc(p.embed))}" title="${escapeHtml(p.title ?? t.video)}" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
    : `<p>${escapeHtml(t.unavailable)}</p>`;
  const page = `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(p.title ?? t.video)}</title>
<link rel="stylesheet" href="/assets/player.css">
</head>
<body>
${body}
</body>
</html>
`;
  return c.html(page, p.status, {
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "cache-control": "no-store",
  });
}
