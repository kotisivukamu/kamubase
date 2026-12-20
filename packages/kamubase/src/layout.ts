import { type Content, cx, Html, html, icon, type IconName, raw, render } from "./html.ts";
import { DOOR_ART, PANEL_ART } from "./doorart.ts";
import { iconLinks } from "./icons.ts";
import { type Dictionary, LANG_NAMES } from "./lang.ts";
import { endMarker, LIBRARY_NO_PREFETCH } from "./partial.ts";
import type { User } from "./pools.ts";
import { escapeHtml, type Site, type SiteLang, siteImageOrigins } from "./site.ts";
import type { Crumb, MenuItem, Ui } from "./ui.ts";

// The page shells (blueprints) every library and app page is rendered in:
//   page  - the site's top bar and one centred column: public pages
//           (a confirmation, an unsubscribe page), the default.
//   focus - no bar, the brand above one narrow card: sign-in, the front
//           door to someone signed out, short single-purpose pages.
//   door  - the front door: the drawn background (doorart.ts) under one
//           narrow column, no bar.
//   panel - the control panel's door (/_/ signed out, its code step): the
//           door's column on a background of its own (a cooler, darker
//           drawn grid), so a superadmin sees at once which door this is.
//   app   - the signed-in admin views: top bar with the user menu, a
//           sidebar of the app's places (a strip on phones), a page header
//           with title, description and actions, then the content.
// All of them: the library's ui.css (Tailwind and Basecoat, built with
// core), the accent theme, the page's own CSS, then the customer's /site.css
// (the repo's own Tailwind build, whose theme block restyles everything);
// theme-mode.js (html.dark, before the page is drawn), Basecoat's scripts,
// ui.js, then the page's scripts; no inline style or script anywhere, so
// the strict CSP below holds. (The one inline
// thing ui.js adds is a speculation rule, JSON that names a URL to
// prefetch; `'inline-speculation-rules'` allows exactly that and no script.)

/**
 * The body of a public page, drawn by the app (`createApp({ publicShell })`):
 * the app's repo owns its public look (header, footer, background), while
 * the document around it (head, CSP, styles, scripts) stays the library's.
 * Not used for the control plane, the agents' pages or the style guide.
 */
export interface PublicShellPage {
  /** `page` (header and a column), `focus` (one narrow card) or `door` (the front door). */
  layout: "page" | "focus" | "door";
  /** The page's content, already escaped. */
  main: Html;
  /** The language switch, empty for one language. */
  langSwitch: Html;
  /**
   * The person signed in on this request, or null: signed out, no user
   * pool, or a request that is not a page view (only GET and HEAD of a path
   * without a file extension look the session up for the shell).
   */
  user: User | null;
  /**
   * Whether `user` may open the admin area at `/admin`: they hold one of
   * the app's roles (the same test as the front door's button to /admin).
   */
  admin: boolean;
  site: Site;
  ui: Ui;
}
export type PublicShell = (page: PublicShellPage) => Content;

/** Path prefixes ui.js never prefetches and speculative requests are refused for, per app (`ui`). */
const noPrefetchLists = new WeakMap<Ui, readonly string[]>();
export const setNoPrefetch = (ui: Ui, prefixes: readonly string[]): void => void noPrefetchLists.set(ui, prefixes);

export interface PageOptions {
  /** `<title>`; default the site name. */
  title?: string;
  /**
   * The page's content. A string is trusted HTML as is (escape what you put
   * in it with `escapeHtml`); prefer `html`...`` and the `app.ui` helpers,
   * which escape for you.
   */
  main: Content;
  /** `page` (default: top bar and a centred column), `focus` (the brand above a narrow card), `door` (the front door: a narrow column on the drawn background) or `panel` (the control panel's door: the same column on its own background). */
  layout?: "page" | "focus" | "door" | "panel";
  /** Extra same-origin stylesheets, after the library's and before `/site.css`. */
  styles?: string[];
  /** Same-origin scripts, loaded with `defer` after `/_kamubase/ui.js`. */
  scripts?: string[];
  /** Same-origin ES modules (`<script type="module">`), after `scripts`. */
  modules?: string[];
  status?: 200 | 400 | 403 | 404 | 413 | 429 | 500 | 501;
  /** Adds `<meta name="robots" content="noindex">`. */
  noindex?: boolean;
  /** Origins this page may reach besides its own (see `AppPageOptions.allow`). */
  allow?: CspAllow;
}

export interface NavItem {
  label: string;
  href: string;
  icon?: IconName;
}

export interface AppPageOptions {
  /** The page's h1, and the `<title>` before the site name. */
  title: string;
  /** One line under the title. */
  description?: Content;
  /** Buttons on the right of the title (`app.ui.button(...)`). */
  actions?: Content;
  /** Above the title. The last one is the current page. */
  breadcrumbs?: Crumb[];
  /** Everything under the page header. A string is trusted HTML, as in `renderPage`. */
  main: Content;
  /** The sidebar. Default: the front door, then every place with an `href` the user may see. */
  nav?: NavItem[];
  /** The nav item to mark current. Default the longest nav `href` the request path starts with. */
  current?: string;
  /** Content width: `default` (72rem), `narrow` (48rem, forms and settings) or `full`. */
  width?: "default" | "narrow" | "full";
  styles?: string[];
  scripts?: string[];
  status?: 200 | 400 | 403 | 404 | 500;
  /** Default true: admin views are not for search engines. */
  noindex?: boolean;
  /**
   * Origins this page may reach besides its own, e.g. the bucket a video is
   * uploaded to (`connect`) and played from (`media`). Origins only (`https://host`).
   */
  allow?: CspAllow;
}

/**
 * The app shell's options inside the library: an `aside` is a second
 * sidebar, full height next to the main one in the same look (the control
 * plane's SQL tables). Not part of the apps' `AppPageOptions`.
 */
export type ShellPageOptions = AppPageOptions & { aside?: Content };

export interface CspAllow {
  connect?: readonly string[];
  media?: readonly string[];
  /**
   * Where this page's forms may lead, redirects included (`form-action`):
   * an agent's approval page sends the browser back to the agent.
   */
  form?: readonly string[];
}

export interface ShellUser {
  email: string;
  name: string;
  /** The user menu's entries under the address. */
  menu: readonly (MenuItem | "separator")[];
}

/** The headers every library page carries: a strict CSP, the logo's and icon's origins allowed for images. */
export function pageHeaders(site: Site, allow: CspAllow = {}): Record<string, string> {
  const logoOrigin = siteImageOrigins(site);
  const extra = (list: readonly string[] | undefined) => {
    // A host name, an IPv4 address or a bracketed IPv6 one (an agent on http://[::1]:port), and an optional port.
    for (const o of list ?? []) if (!/^https?:\/\/([a-z0-9.-]+|\[[0-9a-f:.]+\])(:\d{1,5})?$/i.test(o)) throw new Error(`allow: ${o} is not an origin`);
    return (list ?? []).map((o) => ` ${o}`).join("");
  };
  return {
    "content-security-policy": [
      "default-src 'self'",
      "script-src 'self' 'inline-speculation-rules'",
      "style-src 'self'",
      `img-src 'self'${logoOrigin}`,
      ...(allow.media?.length ? [`media-src 'self'${extra(allow.media)}`] : []),
      `connect-src 'self'${extra(allow.connect)}`,
      "object-src 'none'",
      "base-uri 'none'",
      `form-action 'self'${extra(allow.form)}`,
      "frame-ancestors 'none'",
    ].join("; "),
    "x-content-type-options": "nosniff",
    "referrer-policy": "same-origin",
    "cache-control": "no-store",
  };
}

const mainHtml = (main: Content): string => (typeof main === "string" ? main : render(main));

/** The site's logo, or its initial on the accent, and its name; links to `href` (default `/`). */
export function brand(site: Site, className = "kb-brand", href = "/"): Html {
  const mark = site.logoUrl
    ? html`<img class="kb-logo" src="${site.logoUrl}" alt="" height="28">`
    : html`<span class="kb-brand-mark" aria-hidden="true">${[...site.name.trim()][0]?.toUpperCase() ?? "K"}</span>`;
  return html`<a class="${className}" href="${href}">${mark}<span class="kb-brand-name">${site.name}</span></a>`;
}

interface DocumentParts {
  site: Site;
  ui: Ui;
  title: string;
  bodyClass: string;
  body: string;
  styles?: string[];
  scripts?: string[];
  modules?: string[];
  noindex?: boolean;
}

function renderDocument(p: DocumentParts): string {
  const t = p.ui.texts;
  const styles = ["/_kamubase/ui.css", "/_kamubase/theme.css", ...(p.styles ?? []), "/site.css"];
  const scripts = ["/_kamubase/basecoat.js", "/_kamubase/ui.js", ...(p.scripts ?? [])];
  // The few words ui.js writes itself, in the page's language.
  const texts = `data-kb-copied="${escapeHtml(t.copied)}" data-kb-cancel="${escapeHtml(t.cancel)}" data-kb-confirm-label="${escapeHtml(t.confirm)}" data-kb-close="${escapeHtml(t.close)}" data-kb-updated="${escapeHtml(t.updated)}" data-kb-failed="${escapeHtml(t.failed)}"`;
  // Prefetch is on for the library's shells (their CSP allows the rule); these paths are never asked for ahead.
  const prefetch = `data-kb-prefetch="${escapeHtml(JSON.stringify(noPrefetchLists.get(p.ui) ?? LIBRARY_NO_PREFETCH))}"`;
  return `<!doctype html>
<html lang="${p.ui.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
${p.noindex ? '<meta name="robots" content="noindex">\n' : ""}<title>${escapeHtml(p.title)}</title>
${iconLinks(p.site)}
${styles.map((href) => `<link rel="stylesheet" href="${escapeHtml(href)}">`).join("\n")}
<script src="/_kamubase/theme-mode.js"></script>
${scripts.map((src) => `<script src="${escapeHtml(src)}" defer></script>`).join("\n")}
${(p.modules ?? []).map((src) => `<script type="module" src="${escapeHtml(src)}"></script>\n`).join("")}</head>
<body class="${p.bodyClass}" ${texts} ${prefetch}>
<a class="kb-skip" href="#main">${escapeHtml(t.skip)}</a>
${p.body}
<div class="kb-toaster" role="status" aria-live="polite"></div>
</body>
</html>
`;
}

/** Who the page is drawn for (`PublicShellPage.user` and `.admin`); `signIn`: the app has a user pool, so a sign-in to offer. */
export interface Viewer {
  user: User | null;
  admin: boolean;
  signIn: boolean;
}
const NOBODY: Viewer = { user: null, admin: false, signIn: false };

const ACCOUNT_TEXTS: Dictionary<{ signIn: string; account: string; admin: string; menu: string }, SiteLang> = {
  fi: { signIn: "Kirjaudu", account: "Oma tili", admin: "Hallinta", menu: "Tilivalikko" },
  en: { signIn: "Sign in", account: "Your account", admin: "Admin", menu: "Account menu" },
  sv: { signIn: "Logga in", account: "Ditt konto", admin: "Administration", menu: "Kontomeny" },
};

/**
 * The end of the `page` layout's header: signed out, the language switch
 * and a sign-in link; signed in, one menu with the account page, the admin
 * area for a role-holder, the languages and the sign-out.
 * (templates/base/src/site/shell.ts draws the same.)
 */
function accountArea(site: Site, ui: Ui, viewer: Viewer, langSwitch: string): string {
  const t = ACCOUNT_TEXTS[ui.lang];
  const { user } = viewer;
  if (!user) return `${langSwitch}${viewer.signIn ? render(ui.button({ label: t.signIn, href: "/sign-in", variant: "secondary", size: "sm" })) : ""}`;
  const name = user.name || user.email;
  const langs: (MenuItem | "separator" | { heading: Content })[] =
    site.langs.length > 1
      ? [
          { heading: ui.texts.language },
          ...site.langs.map((l) => ({ label: LANG_NAMES[l], attrs: { role: "menuitemradio", "aria-checked": l === ui.lang ? "true" : "false", lang: l, "data-kb-lang": l } })),
          "separator" as const,
        ]
      : [];
  return render(
    ui.menu({
      id: "kb-account",
      label: t.menu,
      trigger: html`${ui.avatar({ name, size: "sm" })}<span class="kb-account-name">${name}</span>${icon("chevron-down", { class: "kb-icon-sm" })}<span class="sr-only">${t.menu}</span>`,
      items: [
        { heading: html`${ui.texts.signedInAs}<br><strong>${user.email}</strong>` },
        "separator",
        { label: t.account, href: "/profile", icon: "user" },
        ...(viewer.admin ? [{ label: t.admin, href: "/admin", icon: "settings" as const }] : []),
        "separator",
        ...langs,
        { label: ui.texts.signOut, icon: "logout", attrs: { "data-kb": "sign-out" } },
      ],
      class: "kb-account-menu",
    }),
  );
}

/**
 * A `page`, `focus`, `door` or `panel` layout page. `langSwitch` (the
 * language switch, empty for one language) goes in the top corner of the
 * door and focus layouts; the `page` layout's header has the account area
 * instead (see `accountArea`), for `viewer`. With the app's `shell`, it
 * draws the body of every layout but `panel` (the control plane's door).
 */
export function renderShell(site: Site, ui: Ui, page: PageOptions, langSwitch: Content = "", shell?: PublicShell, viewer: Viewer = NOBODY): string {
  const layout = page.layout ?? "page";
  const switcher = render(langSwitch);
  const corner = switcher ? `<div class="kb-lang-corner">${switcher}</div>\n` : "";
  const body =
    shell && layout !== "panel"
      ? render(shell({ layout, main: raw(mainHtml(page.main)), langSwitch: raw(switcher), user: viewer.user, admin: viewer.admin, site, ui }))
      : layout === "door" || layout === "panel"
      ? `<div class="kb-door-art" aria-hidden="true">${layout === "panel" ? PANEL_ART : DOOR_ART}</div>
${corner}<main class="kb-door-main" id="main">
${mainHtml(page.main)}
</main>`
      : layout === "focus"
      ? `${corner}<main class="kb-focus-main" id="main">
${brand(site, "kb-brand kb-focus-brand")}
${mainHtml(page.main)}
</main>`
      : `<header class="kb-topbar"><div class="kb-topbar-inner">${brand(site)}<div class="kb-topbar-end">${accountArea(site, ui, viewer, switcher)}</div></div></header>
<main class="kb-page-main" id="main">
${mainHtml(page.main)}
</main>`;
  return renderDocument({
    site,
    ui,
    title: page.title ?? site.name,
    bodyClass: cx("kb", layout === "focus" ? "kb-focus" : layout === "door" ? "kb-door" : layout === "panel" ? "kb-door kb-panel" : "kb-page"),
    body,
    styles: page.styles,
    scripts: page.scripts,
    modules: page.modules,
    noindex: page.noindex,
  });
}

/** Which nav item is current: the longest href the path is under (`/` only for `/` itself). */
export function currentNav(nav: readonly NavItem[], path: string): string | undefined {
  let best: string | undefined;
  for (const item of nav) {
    const href = item.href.split(/[?#]/)[0]!;
    const under = href === "/" ? path === "/" : path === href || path.startsWith(href.endsWith("/") ? href : `${href}/`);
    if (under && (best === undefined || href.length > best.length)) best = item.href;
  }
  return best;
}

/** The `app` layout: top bar, sidebar, page header, content. */
export function renderAppShell(
  site: Site,
  ui: Ui,
  user: ShellUser | null,
  path: string,
  page: ShellPageOptions & { nav: NavItem[] },
  brandHref = "/",
  /** A label next to the brand (the control plane's). */
  badge?: Content,
  /** The language switch (ui.langSwitch), in the top bar before the user menu. */
  langSwitch: Content = "",
): string {
  const t = ui.texts;
  const current = page.current ?? currentNav(page.nav, path);
  const nav = html`<nav class="kb-sidebar" aria-label="${t.mainNav}"><ul class="kb-nav">${page.nav.map(
    (item) =>
      html`<li><a class="kb-nav-link" href="${item.href}"${raw(item.href === current ? ' aria-current="page"' : "")}>${icon(item.icon ?? "chevron-right")}<span>${item.label}</span></a></li>`,
  )}</ul></nav>`;
  const userMenu = user
    ? ui.menu({
        label: t.account,
        trigger: html`${ui.avatar({ name: user.name || user.email, size: "sm" })}<span class="kb-user-email">${user.email}</span>${icon("chevron-down", { class: "kb-icon-sm" })}<span class="sr-only">${t.account}</span>`,
        items: [{ heading: html`${t.signedInAs}<br><strong>${user.email}</strong>` }, "separator", ...user.menu],
        class: "kb-user-menu",
      })
    : "";
  const header =
    page.breadcrumbs || page.description || page.actions || page.title
      ? html`${page.breadcrumbs ? ui.breadcrumbs(page.breadcrumbs) : ""}<header class="kb-page-header" data-kb-region="kb-page-header"><div class="kb-page-heading"><h1 class="kb-page-title">${page.title}</h1>${page.description ? html`<p class="kb-page-description">${page.description}</p>` : ""}</div>${page.actions ? html`<div class="kb-page-actions">${page.actions}</div>` : ""}</header>${raw(endMarker("kb-page-header"))}`
      : "";
  const width = page.width === "narrow" ? "kb-content-narrow" : page.width === "full" ? "kb-content-full" : "";
  const body = `<header class="kb-topbar kb-topbar-app"><div class="kb-topbar-inner">${brand(site, "kb-brand", brandHref)}${badge ? render(html`<span class="kb-topbar-badge">${badge}</span>`) : ""}<div class="kb-topbar-end">${render(langSwitch)}${render(userMenu)}</div></div></header>
<div class="${page.aside ? "kb-frame kb-frame-aside" : "kb-frame"}">
${nav}
${page.aside ? render(page.aside) : ""}
<main class="kb-content" id="main"><div class="${cx("kb-content-inner", width)}">
${render(header)}
${mainHtml(page.main)}
</div></main>
</div>`;
  return renderDocument({
    site,
    ui,
    title: page.title === site.name ? site.name : `${page.title} · ${site.name}`,
    bodyClass: badge ? "kb kb-app kb-cp" : "kb kb-app",
    body,
    styles: page.styles,
    scripts: page.scripts,
    noindex: page.noindex ?? true,
  });
}
