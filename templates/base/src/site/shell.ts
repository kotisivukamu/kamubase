import { html, type Html, type PublicShell, raw, render, type Site } from "@kamubase/core";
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
//   page  - a header with the site's name and one centred column (default)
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

export const publicShell: PublicShell = ({ layout, main, langSwitch, site }) => {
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
  return html`<header class="kb-topbar"><div class="kb-topbar-inner">${brand(site)}${switcher ? html`<div class="kb-topbar-end">${langSwitch}</div>` : ""}</div></header>
<main class="kb-page-main" id="main">
${main}
</main>`;
};
