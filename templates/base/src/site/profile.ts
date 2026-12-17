import { type App, html } from "@kamubase/core";
import type { SiteLang } from "@kamubase/core";
import { brand } from "./shell.ts";

// The account page (/profile): a signed-in visitor's name and address, and
// deleting the account. Edit it freely. public/site/sign-in.js saves the
// name (<form data-kb="name">, POST /auth/update-user); the library deletes
// the account (POST /profile/delete with the typed address, which removes
// what the apps hooked in too) and sends the browser to /?deleted.

interface Texts {
  account: string;
  accountDescription: string;
  address: string;
  name: string;
  deleteTitle: string;
  deleteText: string;
  deleteConfirmLabel: string;
  deleteConfirmHint: string;
  deleteButton: string;
  deleteQuestion: string;
  deleteMismatch: string;
  back: string;
  save: string;
  nameSaved: string;
  nameHint: string;
  failed: string;
}

const TEXTS: Record<SiteLang, Texts> = {
  fi: {
    account: "Oma tili",
    accountDescription: "Tilisi tiedot tällä sivustolla.",
    address: "Sähköpostiosoite",
    name: "Nimi",
    deleteTitle: "Poista tili",
    deleteText: "Tili poistetaan pysyvästi, eikä sitä voi palauttaa. Voit myöhemmin luoda uuden tilin samalla osoitteella.",
    deleteConfirmLabel: "Kirjoita sähköpostiosoitteesi vahvistukseksi",
    deleteConfirmHint: "Näin tili ei poistu vahingossa.",
    deleteButton: "Poista tili pysyvästi",
    deleteQuestion: "Poistetaanko tilisi pysyvästi?",
    deleteMismatch: "Osoite ei vastaa tilisi osoitetta. Tiliä ei poistettu.",
    back: "Takaisin etusivulle",
    save: "Tallenna",
    nameSaved: "Nimi on tallennettu.",
    nameHint: "Näkyy muille esimerkiksi kommenttien yhteydessä.",
    failed: "Ei onnistunut. Yritä uudelleen.",
  },
  en: {
    account: "Your account",
    accountDescription: "Your account on this site.",
    address: "Email address",
    name: "Name",
    deleteTitle: "Delete account",
    deleteText: "The account is deleted for good and cannot be restored. You can make a new account with the same address later.",
    deleteConfirmLabel: "Type your email address to confirm",
    deleteConfirmHint: "So the account is never deleted by accident.",
    deleteButton: "Delete account for good",
    deleteQuestion: "Delete your account for good?",
    deleteMismatch: "That is not your account's address. Nothing was deleted.",
    back: "Back to the front page",
    save: "Save",
    nameSaved: "Your name is saved.",
    nameHint: "Others see it, for example with your comments.",
    failed: "That did not work. Try again.",
  },
  sv: {
    account: "Ditt konto",
    accountDescription: "Ditt konto på den här webbplatsen.",
    address: "E-postadress",
    name: "Namn",
    deleteTitle: "Ta bort kontot",
    deleteText: "Kontot tas bort permanent och kan inte återställas. Du kan senare skapa ett nytt konto med samma adress.",
    deleteConfirmLabel: "Skriv din e-postadress för att bekräfta",
    deleteConfirmHint: "Så att kontot aldrig tas bort av misstag.",
    deleteButton: "Ta bort kontot permanent",
    deleteQuestion: "Ta bort ditt konto permanent?",
    deleteMismatch: "Adressen stämmer inte med kontots. Inget togs bort.",
    back: "Tillbaka till startsidan",
    save: "Spara",
    nameSaved: "Namnet är sparat.",
    nameHint: "Andra ser det, till exempel vid dina kommentarer.",
    failed: "Det gick inte. Försök igen.",
  },
};

export const dataTexts = (lang: SiteLang): Texts => TEXTS[lang];

export function addProfilePage(app: App): void {
  if (!app.hasUserPool) return;
  const { site, ui } = app;
  app.pages.get("/profile", async (c) => {
    const t = TEXTS[app.lang(c)];
    const user = await app.getUser(c);
    if (!user) return c.redirect("/sign-in?next=%2Fprofile", 303);
    const error = c.req.query("error") === "confirm" ? ui.alert({ tone: "danger", text: t.deleteMismatch, role: "alert" }) : "";
    const notes = app.accountDeleteNotes(app.lang(c));
    const name = user.name || user.email;
    const head = brand(site, "kb-brand kb-profile-brand");
    const me = html`<section class="card kb-card-plain kb-door-card kb-profile">
<div class="kb-profile-head">${ui.avatar({ name, size: "lg" })}
<div class="kb-profile-who"><h1 class="kb-profile-name">${name}</h1><p class="text-muted-foreground kb-profile-email">${user.email}</p></div></div>
<form class="grid gap-4 kb-profile-form" data-kb="name" data-ok="${t.nameSaved}" data-failed="${t.failed}">
${ui.input({ label: t.name, name: "name", value: user.name, autocomplete: "name", required: true, hint: t.nameHint, attrs: { maxlength: 80 } })}
<div class="flex flex-wrap items-center gap-2">${ui.button({ label: t.save, type: "submit", variant: "secondary" })}</div>
<p class="kb-status" role="status" aria-live="polite" hidden></p>
</form>
</section>`;
    const remove = html`<details class="card kb-card-plain kb-door-card kb-profile-delete">
<summary>${t.deleteTitle}</summary>
<p class="text-muted-foreground">${t.deleteText}</p>
${notes.length ? html`<ul class="kb-notes">${notes.map((n) => html`<li>${n}</li>`)}</ul>` : ""}
<form class="grid gap-4" method="post" action="/profile/delete" data-kb-confirm="${t.deleteQuestion}" data-kb-confirm-danger data-kb-confirm-label="${t.deleteButton}">
${ui.input({ label: t.deleteConfirmLabel, name: "email", type: "email", autocomplete: "off", required: true, hint: t.deleteConfirmHint })}
${ui.button({ label: t.deleteButton, type: "submit", variant: "danger", icon: "trash", block: true })}
</form>
</details>`;
    const back = html`<p class="kb-profile-back">${ui.button({ label: t.back, href: "/", variant: "ghost", size: "sm", icon: "chevron-left" })}</p>`;
    return app.renderPage(c, {
      title: `${t.account} · ${site.name}`,
      noindex: true,
      layout: "door",
      scripts: ["/site/sign-in.js"],
      main: html`${head}${error}${me}${remove}${back}`,
    });
  });
}
