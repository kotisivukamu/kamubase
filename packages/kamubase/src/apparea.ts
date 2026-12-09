import type { Context, Hono } from "hono";
import { type Content, html } from "./html.ts";
import type { AppPageOptions, PageOptions } from "./layout.ts";
import type { User } from "./pools.ts";
import { roleText, type RoleStore } from "./roles.ts";
import { inRequestLang } from "./lang.ts";
import type { Site, SiteLang } from "./site.ts";
import type { Ui } from "./ui.ts";

// The app's admin area at /admin, for role-holders: ordinary user accounts
// with a role (moderator, teacher, editor), signed in on the front page like
// everyone. `/admin` is their home: who they are, their roles, the app's
// first-run steps and the places their roles may open. The app's own pages
// under /admin/ use `app.renderAppPage` (the same shell) and check with
// `app.requireRole`. Superadmins have their own control plane at /_/; a
// superadmin session never counts here.

export interface AreaPlace {
  label: string;
  href?: string;
  text?: string;
  code?: string;
  icon?: Parameters<Ui["icon"]>[0];
}

interface AreaTexts {
  home: string;
  signedInAs: string;
  roles: string;
  account: string;
  publicSite: string;
  nothingHere: string;
  setupTitle: string;
  setupProgress(done: number, all: number): string;
  stepDone: string;
  stepTodo: string;
  noAccessTitle: string;
  noAccessText(email: string): string;
  unverifiedText: string;
  signOut: string;
  frontPage: string;
  staleTitle: string;
  mailPasswordSignIn(site: string, when: string, url: string): { subject: string; text: string };
}

const TEXTS: Record<SiteLang, AreaTexts> = {
  fi: {
    home: "Ylläpito",
    signedInAs: "Kirjautuneena",
    roles: "Roolit",
    account: "Oma tili",
    publicSite: "Julkinen etusivu",
    nothingHere: "Roolillasi ei ole tällä sivustolla muuta ylläpidettävää.",
    setupTitle: "Aloita näistä",
    setupProgress: (d, n) => `${d} / ${n} tehty`,
    stepDone: "tehty",
    stepTodo: "tekemättä",
    noAccessTitle: "Ei ylläpito-oikeutta",
    noAccessText: (email) => `Tunnuksella ${email} ei ole tällä sivustolla roolia. Roolin antaa sivuston pääkäyttäjä.`,
    unverifiedText: "Roolit tulevat voimaan, kun kirjaudut sähköpostilinkillä.",
    signOut: "Kirjaudu ulos",
    frontPage: "Etusivulle",
    staleTitle: "Kirjaudu uudelleen",
    mailPasswordSignIn: (site, when, url) => ({
      subject: `Uusi kirjautuminen: ${site}`,
      text: `Tunnuksellasi, jolla on ylläpitorooli, kirjauduttiin salasanalla ${when}.\n\nJos se et ollut sinä, kirjaudu sähköpostilinkillä osoitteessa ${url}, vaihda salasana ja kerro asiasta sivuston pääkäyttäjälle.\n`,
    }),
  },
  en: {
    home: "Admin",
    signedInAs: "Signed in as",
    roles: "Roles",
    account: "Your account",
    publicSite: "Public front page",
    nothingHere: "There is nothing else here for your role.",
    setupTitle: "Get started",
    setupProgress: (d, n) => `${d} of ${n} done`,
    stepDone: "done",
    stepTodo: "to do",
    noAccessTitle: "No admin access",
    noAccessText: (email) => `${email} has no role on this site. A superadmin of the site gives roles.`,
    unverifiedText: "Roles take effect once you sign in with an emailed link.",
    signOut: "Sign out",
    frontPage: "To the front page",
    staleTitle: "Sign in again",
    mailPasswordSignIn: (site, when, url) => ({
      subject: `New sign-in: ${site}`,
      text: `Someone signed in to your account, which has an admin role, with its password at ${when}.\n\nIf that was not you, sign in by emailed link at ${url}, change the password, and tell the site's superadmin.\n`,
    }),
  },
  sv: {
    home: "Administration",
    signedInAs: "Inloggad som",
    roles: "Roller",
    account: "Ditt konto",
    publicSite: "Offentlig startsida",
    nothingHere: "Det finns inget mer här för din roll.",
    setupTitle: "Kom igång",
    setupProgress: (d, n) => `${d} av ${n} klara`,
    stepDone: "klar",
    stepTodo: "att göra",
    noAccessTitle: "Ingen administratörsbehörighet",
    noAccessText: (email) => `${email} har ingen roll på den här webbplatsen. En superadministratör ger roller.`,
    unverifiedText: "Roller gäller när du loggar in med en e-postlänk.",
    signOut: "Logga ut",
    frontPage: "Till startsidan",
    staleTitle: "Logga in igen",
    mailPasswordSignIn: (site, when, url) => ({
      subject: `Ny inloggning: ${site}`,
      text: `Någon loggade in på ditt konto, som har en administratörsroll, med lösenord ${when}.\n\nOm det inte var du, logga in med e-postlänk på ${url}, byt lösenord och berätta det för webbplatsens superadministratör.\n`,
    }),
  },
};
export const areaTexts = (lang: SiteLang): AreaTexts => TEXTS[lang];

interface Deps {
  site: Site;
  ui: Ui;
  roles: RoleStore;
  signInPath: string;
  renderPage(c: Context, page: PageOptions): Response;
  renderAppPage(c: Context, page: AppPageOptions): Promise<Response>;
  getUser(c: Context): Promise<User | null>;
  /** The user holding any of the app's roles, as `requireRole` decides; throws as it does. */
  requireAnyRole(c: Context): Promise<User>;
  places(user: User): Promise<AreaPlace[]>;
  setupSteps(user: User): Promise<{ label: string; text?: string; href?: string; done: boolean }[]>;
}

export function mountAppArea(root: Hono, d: Deps): void {
  const { site, ui, roles } = d;
  const t = inRequestLang(TEXTS, () => site.lang);

  root.get("/admin", async (c) => {
    const user = await d.getUser(c);
    if (!user) return c.redirect(`${d.signInPath}?next=%2Fadmin`, 303);
    // No role at all (or only on an unproven address): say so. Otherwise the
    // role check decides (a stale sign-in is sent to sign in again).
    if (roles.of(user).length === 0) {
      const unverified = !user.emailVerified && roles.grantsOf(user.id).length > 0;
      return d.renderPage(c, {
        layout: "focus",
        status: 403,
        noindex: true,
        title: `${t.noAccessTitle} · ${site.name}`,
        main: ui.result({
          tone: "warning",
          icon: "lock",
          title: t.noAccessTitle,
          text: unverified ? t.unverifiedText : t.noAccessText(user.email),
          actions: html`${ui.button({ label: t.frontPage, href: "/" })}${ui.button({ label: t.signOut, variant: "ghost", icon: "logout", attrs: { "data-kb": "sign-out" } })}`,
        }),
      });
    }
    const holder = await d.requireAnyRole(c);
    const mine = roles.of(holder).filter((r) => roles.isRole(r));
    const label = (name: string) => roleText(roles.definitions().find((r) => r.name === name)?.label, ui.lang) || name;
    const account = html`<div class="kb-account">${ui.avatar({ name: holder.name || holder.email })}<p class="kb-who">${t.signedInAs} <strong>${holder.email}</strong> ${mine.map((r) => html`${ui.badge(label(r), "accent")} `)}</p>${ui.button({ label: t.account, icon: "user", size: "sm", href: "/profile" })}</div>`;
    const places = await d.places(holder);
    const list: Content =
      places.length === 0
        ? html`<p class="text-muted-foreground kb-nothing">${t.nothingHere}</p>`
        : html`<ul class="kb-places">${places.map((p) => {
            const name: Content = p.href ? html`<a class="kb-place-link" href="${p.href}">${p.label}</a>` : html`<span class="kb-place-label">${p.label}</span>`;
            return html`<li class="${p.href ? "card kb-card-plain kb-place kb-place-linked" : "card kb-card-plain kb-place"}"><div class="kb-place-head"><span class="kb-place-icon">${ui.icon(p.icon ?? (p.href ? "chevron-right" : "code"))}</span>${name}</div>${p.text ? html`<p class="kb-place-text">${p.text}</p>` : ""}${p.code ? ui.code(p.code) : ""}</li>`;
          })}</ul>`;
    const steps = await d.setupSteps(holder);
    const todo = steps.filter((s) => !s.done).length;
    const setup =
      todo === 0
        ? ""
        : ui.card({
            title: t.setupTitle,
            description: t.setupProgress(steps.length - todo, steps.length),
            class: "kb-setup",
            body: html`<ol class="kb-steps">${steps.map(
              (s) =>
                html`<li class="${s.done ? "kb-step kb-step-done" : "kb-step"}"><span class="kb-step-mark" aria-hidden="true">${s.done ? ui.icon("check") : ""}</span><div class="kb-step-body"><p class="kb-step-label">${s.href && !s.done ? html`<a href="${s.href}">${s.label}</a>` : s.label}<span class="sr-only"> (${s.done ? t.stepDone : t.stepTodo})</span></p>${s.text && !s.done ? html`<p class="kb-step-text">${s.text}</p>` : ""}</div></li>`,
            )}</ol>`,
          });
    return d.renderAppPage(c, { title: site.name, main: html`<section class="card kb-card-plain kb-account-card">${account}</section>${setup}${list}` });
  });
}
