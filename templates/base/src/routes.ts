import { type App, html, loadAssets, type SiteLang } from "@kamubase/core";

// The words of this app's own pages, one set per site language
// (KAMUBASE_SITE_LANG).
const TEXTS: Record<SiteLang, { signedInAs: string; signedOut: string; signIn: string; account: string; admin: string }> = {
  fi: { signedInAs: "Kirjautuneena:", signedOut: "Et ole kirjautunut.", signIn: "Kirjaudu", account: "Oma tili", admin: "Hallinta" },
  en: { signedInAs: "Signed in as", signedOut: "You are not signed in.", signIn: "Sign in", account: "Your account", admin: "Admin" },
  sv: { signedInAs: "Inloggad som", signedOut: "Du är inte inloggad.", signIn: "Logga in", account: "Ditt konto", admin: "Administration" },
};

export async function addRoutes(app: App): Promise<void> {
  const { routes, site, ui } = app;
  const t = TEXTS[site.lang];
  const files = await loadAssets(new URL("../public", import.meta.url));

  // This site's look: public/site.css, loaded last by every page.
  routes.get("/site.css", () => files.response("site.css")!);

  // The front page: what this is, and who is signed in. Sign-in itself is
  // the library's page at /sign-in, the account page /auth-account.
  routes.get("/", async (c) => {
    const user = await app.getUser(c);
    const intro = site.intro.split(/\n\s*\n/).map((p) => html`<p>${p}</p>`);
    const state = user
      ? html`<p>${t.signedInAs} <strong>${user.email}</strong></p>
          <div class="kb-row">
            ${ui.button({ label: t.account, href: "/auth-account", icon: "user" })}
            ${app.roles.of(user).length > 0 ? ui.button({ label: t.admin, href: "/admin", icon: "settings" }) : ""}
          </div>`
      : html`<p>${t.signedOut}</p>
          <div class="kb-row">${ui.button({ label: t.signIn, href: "/sign-in", variant: "primary" })}</div>`;
    return app.renderPage(c, { title: site.name, main: ui.card({ title: site.name, body: html`${intro}${state}` }) });
  });
}
