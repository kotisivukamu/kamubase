import { type App, type Context, type Dictionary, escapeHtml, iconLinks, loadAssets, type SiteLang, siteImageOrigins, themeCss } from "@kamubase/core";
import type { Lang } from "./text.ts";
import { type Embed, EMBED_ORIGINS, embedSrc } from "./embed.ts";

// The student pages: one HTML shell, static ES modules from
// public/, the library's design system (/_kamubase/ui.css: tokens and the
// shared components the views use), the site's theme.css and GET /api/site. Routing happens in the
// browser, so every page path answers with the same shell. The site's name,
// logo and accent are the library's site settings (KAMUBASE_SITE_*), the
// same ones every app's front door uses. The shell's <html lang> is the
// request's language (app.lang), and the client's texts follow it.

// Paths that belong to the API or the library. They never get the shell, so a
// wrong API path still answers with a JSON error.
const NOT_PAGES = /^\/(api|auth|auth-password|profile|admin|_|_kamubase|_files|hooks|assets)(\/|$)/;

export async function addPages(app: App): Promise<void> {
  const { routes, pages, config, site } = app;

  // Videos play from, and uploads go to, presigned bucket URLs. That host is
  // derived the same way the storage builds its URLs.
  let storageOrigin = "";
  if (config.s3) {
    const endpoint = new URL(config.s3.endpoint);
    storageOrigin = ` ${endpoint.protocol}//${config.s3.bucket}.${endpoint.host}`;
  }
  const logoOrigin = siteImageOrigins(site);
  const csp = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self'",
    `img-src 'self'${logoOrigin}`,
    `media-src 'self'${storageOrigin}`,
    `connect-src 'self'${storageOrigin}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
  const security = {
    "content-security-policy": csp,
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
  };

  // /site.css is the customer's override (empty unless their repo serves
  // one), last so it wins, as on the library's own pages. theme-mode.js
  // sets html.dark from the system's scheme before the page is drawn.
  const shell = (lang: SiteLang) => `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(site.name)}</title>
${iconLinks(site)}
<meta name="color-scheme" content="light dark">
<link rel="stylesheet" href="/_kamubase/ui.css">
<link rel="stylesheet" href="/theme.css">
<link rel="stylesheet" href="/assets/app.css">
<link rel="stylesheet" href="/site.css">
<script src="/_kamubase/theme-mode.js"></script>
<script src="/_kamubase/basecoat.js" defer></script>
<script type="module" src="/assets/app.js"></script>
</head>
<body class="kb">
<div id="app"></div>
</body>
</html>
`;
  const theme = themeCss(site);

  const assets = await loadAssets(new URL("../../public/courses", import.meta.url));

  const page = (c: Context, status: 200 | 404 = 200) =>
    c.html(shell(app.lang(c)), status, { ...security, "cache-control": "no-cache" });

  // `lang` is this request's; `langs` every language the instance speaks (the header's switch).
  routes.get("/api/site", (c) => c.json({ name: site.name, lang: app.lang(c), langs: site.langs, logo_url: site.logoUrl }));
  routes.get("/theme.css", (c) =>
    c.body(theme, 200, { ...security, "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" }),
  );
  routes.get("/assets/:file", (c) => assets.response(c.req.param("file"), security, c.req.raw) ?? c.json({ error: "Not found" }, 404));
  // Default pages: a customer repo's own route for one of these paths wins.
  for (const path of ["/", "/sign-in", "/courses/*"]) pages.get(path, (c) => page(c));

  // Anything else: the shell for a browser asking for a page (the client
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
