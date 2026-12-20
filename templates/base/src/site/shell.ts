import { type Content, html, type Html, icon, LANG_NAMES, type MenuItem, type PublicShell, type PublicShellPage, raw, render, type Site, type SiteLang } from "@kamubase/core";
import { DOOR_ART } from "./art.ts";

// The body of every public page: this app's own header, footer and
// background, around what a page puts in `main`. createApp({ publicShell })
// in src/server.ts uses it for the front page, the sign-in, the account
// page, privacy and terms, the blueprints' public pages and the error
// pages. Change it freely. The document around it (<head>, the strict CSP,
// the library's ui.css, then /site.css) and the admin side (/admin, the
// control panel at /_/) stay the library's.
//
// The layouts a page asks for (`app.renderPage(c, { layout })`):
//   page  - a header with the site's name and the account area, and one
//           centred column (default)
//   focus - no header: the brand above one narrow card
//   door  - the front page: the drawn background under one narrow column
// The <body> has the class kb-page, kb-focus or kb-door to match.

/** The site's logo, or its initial on the accent, and its name; links to the front page. */
export function brand(site: Site, className = "kb-brand"): Html {
  const mark = site.logoUrl
    ? html`<img class="kb-logo" src="${site.logoUrl}" alt="" height="28">`
    : html`<span class="kb-brand-mark" aria-hidden="true">${[...site.name.trim()][0]?.toUpperCase() ?? "K"}</span>`;
  return html`<a class="${className}" href="/">${mark}<span class="kb-brand-name">${site.name}</span></a>`;
}

const TEXTS: Record<SiteLang, { signIn: string; account: string; admin: string; menu: string }> = {
  fi: { signIn: "Kirjaudu", account: "Oma tili", admin: "Hallinta", menu: "Tilivalikko" },
  en: { signIn: "Sign in", account: "Your account", admin: "Admin", menu: "Account menu" },
  sv: { signIn: "Logga in", account: "Ditt konto", admin: "Administration", menu: "Kontomeny" },
};

/**
 * The right end of the header. Signed out: the language switch and a link
 * to the sign-in. Signed in: one menu (Basecoat's dropdown) with the
 * account page, the admin area for someone holding a role, the languages
 * (when the site has several) and the sign-out (ui.js does
 * data-kb="sign-out").
 */
function account({ user, admin, langSwitch, site, ui }: PublicShellPage): Html {
  const t = TEXTS[ui.lang];
  if (!user) return html`${langSwitch}${ui.button({ label: t.signIn, href: "/sign-in", variant: "secondary", size: "sm" })}`;
  const name = user.name || user.email;
  const langs: (MenuItem | "separator" | { heading: Content })[] =
    site.langs.length > 1
      ? [
          { heading: ui.texts.language },
          ...site.langs.map((l) => ({ label: LANG_NAMES[l], attrs: { role: "menuitemradio", "aria-checked": l === ui.lang ? "true" : "false", lang: l, "data-kb-lang": l } })),
          "separator" as const,
        ]
      : [];
  return ui.menu({
    id: "kb-account",
    label: t.menu,
    trigger: html`${ui.avatar({ name, size: "sm" })}<span class="kb-account-name">${name}</span>${icon("chevron-down", { class: "kb-icon-sm" })}<span class="sr-only">${t.menu}</span>`,
    items: [
      { heading: html`${ui.texts.signedInAs}<br><strong>${user.email}</strong>` },
      "separator",
      { label: t.account, href: "/profile", icon: "user" },
      ...(admin ? [{ label: t.admin, href: "/admin", icon: "settings" as const }] : []),
      "separator",
      ...langs,
      { label: ui.texts.signOut, icon: "logout", attrs: { "data-kb": "sign-out" } },
    ],
    class: "kb-account-menu",
  });
}

export const publicShell: PublicShell = (page) => {
  const { layout, main, langSwitch, site } = page;
  const switcher = render(langSwitch) !== "";
  const corner = switcher ? html`<div class="kb-lang-corner">${langSwitch}</div>\n` : "";
  if (layout === "door") {
    return html`<div class="kb-door-art" aria-hidden="true">${raw(DOOR_ART)}</div>
${corner}<main class="kb-door-main" id="main">
${main}
</main>`;
  }
  if (layout === "focus") {
    return html`${corner}<main class="kb-focus-main" id="main">
${brand(site, "kb-brand kb-focus-brand")}
${main}
</main>`;
  }
  return html`<header class="kb-topbar"><div class="kb-topbar-inner">${brand(site)}<div class="kb-topbar-end">${account(page)}</div></div></header>
<main class="kb-page-main" id="main">
${main}
</main>`;
};
