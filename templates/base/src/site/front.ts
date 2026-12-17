import { type App, type Context, type Dictionary, type FrontDoor, html, type Html, type PageOptions, raw, type Site, type Ui } from "@kamubase/core";
import { legalLinks, legalTexts } from "./legal.ts";

// The front page (/) and the sign-in (/sign-in, where a page that needs a
// signed-in person sends them with ?next=): this app's own, edit them freely,
// texts and look alike. app.frontDoor(c) says what to show (who is signed
// in, whether they still accept the terms, which sign-ins are on); the
// library does the signing in. The sign-in email's own text is the library's.
//
// The forms are posted by the library's /_kamubase/front.js, which also
// steps through the states. Keep its hooks when you restyle:
//   <form data-kb="link|code|password|set-password|terms">  what the form does
//   data-kb="sign-out"            a sign-out button (ui.js)
//   .kb-signin > .kb-email-step, .kb-code-step   the two steps of the card
//   data-kb-code="back|resend"    the code step's buttons
//   [data-kb-email], .kb-status   where it writes the address and messages
//   data-next, data-then, data-ok, data-failed, data-too-many, data-wrong,
//   data-resent                   where to go next and the form's messages
// Change the markup around them as you like, then run `pnpm test`
// (test/boot.test.ts checks the sign-in still has them).

/** The library's public source, credited under the card. */
const KAMUBASE_REPO = "https://github.com/kotisivukamu/kamubase";

/** GitHub's mark, beside the credit: the link goes to the source. */
const GITHUB_MARK = raw(
  '<svg class="kb-door-gh" viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>',
);

interface Texts {
  signInTitle: string;
  signInOrJoin: string;
  email: string;
  sendLink: string;
  linkHelp: string;
  linkSent: string;
  withPassword: string;
  password: string;
  signIn: string;
  signedInAs: string;
  signOut: string;
  nothingHere: string;
  passwordTitle: string;
  passwordHelp: string;
  newPassword: string;
  setPassword: string;
  passwordSet: string;
  linkInvalid: string;
  failed: string;
  tooMany: string;
  panelLink: string;
  panelTitle: string;
  panelText: string;
  toAdmin: string;
  inviteOnly: string;
  account: string;
  deleted: string;
  codeHelp: string;
  next: string;
  codeTitle: string;
  codeSentTo: string;
  code: string;
  codeWrong: string;
  otherAddress: string;
  resend: string;
  resent: string;
  myAccount: string;
}

const TEXTS = {
  fi: {
    signInTitle: "Kirjaudu sisään",
    signInOrJoin: "Kirjaudu tai luo tili",
    email: "Sähköpostiosoite",
    sendLink: "Lähetä kirjautumislinkki",
    linkHelp: "Saat sähköpostiisi linkin, joka kirjaa sinut sisään. Salasanaa ei tarvita.",
    linkSent: "Kirjautumislinkki on lähetetty. Se toimii kerran ja on voimassa 5 minuuttia.",
    withPassword: "Kirjaudu salasanalla",
    password: "Salasana",
    signIn: "Kirjaudu",
    signedInAs: "Kirjautuneena",
    signOut: "Kirjaudu ulos",
    nothingHere: "Tällä tunnuksella ei ole täällä muuta.",
    passwordTitle: "Salasana (valinnainen)",
    passwordHelp: "Voit kirjautua jatkossakin sähköpostilinkillä. Jos haluat kirjautua myös salasanalla, aseta se tässä.",
    newPassword: "Uusi salasana, vähintään 8 merkkiä",
    setPassword: "Aseta salasana",
    passwordSet: "Salasana on asetettu.",
    linkInvalid: "Kirjautumislinkki ei ole voimassa. Se on voinut vanhentua tai olla jo käytetty. Pyydä uusi linkki.",
    failed: "Ei onnistunut. Yritä uudelleen.",
    tooMany: "Liian monta yritystä. Odota hetki ja yritä uudelleen.",
    panelLink: "Hallintapaneeli",
    panelTitle: "Pääkäyttäjille",
    panelText: "Palvelun pääkäyttäjät kirjautuvat hallintapaneeliin omalla tunnuksellaan.",
    toAdmin: "Siirry ylläpitoon",
    inviteOnly: "Kirjautuminen on vain kutsutuille. Saat linkin, jos osoitteesi on kutsuttu.",
    account: "Tilin tiedot ja poistaminen",
    deleted: "Tilisi on poistettu.",
    codeHelp: "Saat koodin sähköpostiisi.",
    next: "Jatka",
    codeTitle: "Tarkista sähköpostisi",
    codeSentTo: "Koodi lähti osoitteeseen",
    code: "Kirjautumiskoodi",
    codeWrong: "Koodi ei kelpaa. Tarkista se tai pyydä uusi.",
    otherAddress: "Vaihda osoite",
    resend: "Lähetä uusi koodi",
    resent: "Uusi koodi on lähetetty.",
    myAccount: "Oma tili",
  },
  en: {
    signInTitle: "Sign in",
    signInOrJoin: "Sign in or create an account",
    email: "Email address",
    sendLink: "Send sign-in link",
    linkHelp: "We email you a link that signs you in. No password needed.",
    linkSent: "The sign-in link is on its way. It works once and is valid for 5 minutes.",
    withPassword: "Sign in with a password",
    password: "Password",
    signIn: "Sign in",
    signedInAs: "Signed in as",
    signOut: "Sign out",
    nothingHere: "There is nothing else here for this account.",
    passwordTitle: "Password (optional)",
    passwordHelp: "You can keep signing in with an emailed link. To also sign in with a password, set one here.",
    newPassword: "New password, at least 8 characters",
    setPassword: "Set password",
    passwordSet: "Your password is set.",
    linkInvalid: "The sign-in link is not valid. It may have expired or been used already. Ask for a new one.",
    failed: "That did not work. Try again.",
    tooMany: "Too many attempts. Wait a moment and try again.",
    panelLink: "Control panel",
    panelTitle: "For superadmins",
    panelText: "The superadmins of this service sign in to the control panel with their own account.",
    toAdmin: "Go to admin",
    inviteOnly: "Sign-in is for invited people only. A link is sent if your address was invited.",
    account: "Account details and deletion",
    deleted: "Your account has been deleted.",
    codeHelp: "We email you a code.",
    next: "Continue",
    codeTitle: "Check your email",
    codeSentTo: "Code sent to",
    code: "Sign-in code",
    codeWrong: "That code does not work. Check it or ask for a new one.",
    otherAddress: "Use another address",
    resend: "Send a new code",
    resent: "A new code is on its way.",
    myAccount: "Your account",
  },
  sv: {
    signInTitle: "Logga in",
    signInOrJoin: "Logga in eller skapa ett konto",
    email: "E-postadress",
    sendLink: "Skicka inloggningslänk",
    linkHelp: "Du får en länk per e-post som loggar in dig. Inget lösenord behövs.",
    linkSent: "Inloggningslänken är skickad. Den fungerar en gång och gäller i 5 minuter.",
    withPassword: "Logga in med lösenord",
    password: "Lösenord",
    signIn: "Logga in",
    signedInAs: "Inloggad som",
    signOut: "Logga ut",
    nothingHere: "Det finns inget mer här för det här kontot.",
    passwordTitle: "Lösenord (valfritt)",
    passwordHelp: "Du kan fortsätta logga in med en e-postlänk. Om du också vill logga in med lösenord, ange ett här.",
    newPassword: "Nytt lösenord, minst 8 tecken",
    setPassword: "Spara lösenord",
    passwordSet: "Lösenordet är sparat.",
    linkInvalid: "Inloggningslänken gäller inte. Den kan ha gått ut eller redan använts. Be om en ny länk.",
    failed: "Det gick inte. Försök igen.",
    tooMany: "För många försök. Vänta en stund och försök igen.",
    panelLink: "Kontrollpanel",
    panelTitle: "För superadministratörer",
    panelText: "Tjänstens superadministratörer loggar in i kontrollpanelen med sitt eget konto.",
    toAdmin: "Till administrationen",
    inviteOnly: "Inloggning är bara för inbjudna. En länk skickas om din adress är inbjuden.",
    account: "Kontouppgifter och borttagning",
    deleted: "Ditt konto har tagits bort.",
    codeHelp: "Du får en kod per e-post.",
    next: "Fortsätt",
    codeTitle: "Kolla din e-post",
    codeSentTo: "Koden skickades till",
    code: "Inloggningskod",
    codeWrong: "Koden fungerar inte. Kontrollera den eller be om en ny.",
    otherAddress: "Byt adress",
    resend: "Skicka en ny kod",
    resent: "En ny kod är på väg.",
    myAccount: "Ditt konto",
  },
} satisfies Dictionary<Texts>;

const paragraphs = (text: string): Html[] =>
  text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => html`<p>${p}</p>`);

/** Messages the script shows, carried on the form so the page needs no inline script. */
const messages = (t: Texts, ok: string) =>
  raw(`data-ok="${html`${ok}`}" data-failed="${html`${t.failed}`}" data-too-many="${html`${t.tooMany}`}"`);

const status = raw('<p class="kb-status" role="status" aria-live="polite" hidden></p>');

/** The front door, in the `door` layout: the drawn background, the site's name and a sign-in or the signed-in person's card. */
function frontPage(site: Site, ui: Ui, state: FrontDoor): PageOptions {
  const t = TEXTS[ui.lang];
  const intro = state.intro ? html`<div class="kb-intro">${raw(paragraphs(state.intro).join("\n"))}</div>` : "";
  const mark = site.logoUrl
    ? html`<img class="kb-logo" src="${site.logoUrl}" alt="" height="40">`
    : html`<span class="kb-brand-mark" aria-hidden="true">${[...site.name.trim()][0]?.toUpperCase() ?? "K"}</span>`;
  const hero = html`<header class="kb-hero">
<span class="kb-door-mark">${mark}</span>
<h1>${site.name}</h1>${intro}</header>`;
  const links = legalLinks(site);
  const lt = legalTexts(ui.lang);
  const external = (href: string) => (href.startsWith("/") ? "" : raw(' target="_blank" rel="noopener"'));
  // In every card's foot: the privacy policy and the terms.
  const foot = html`<footer class="kb-door-foot"><a href="${links.privacy}"${external(links.privacy)}>${lt.privacy}</a><a href="${links.terms}"${external(links.terms)}>${lt.terms}</a></footer>`;
  const credit = html`<p class="kb-door-credit"><a href="${KAMUBASE_REPO}" target="_blank" rel="noopener">${GITHUB_MARK}<span>Kamubase</span></a></p>`;
  const next = state.next ? raw(` data-next="${html`${state.next}`}"`) : "";
  const page = (main: Html): PageOptions => ({ main: html`${main}${credit}`, layout: "door", scripts: ["/_kamubase/front.js"] });
  if (!state.userPool) {
    return page(html`${hero}<section class="card kb-card-plain kb-door-card kb-door-staff"><h2 class="kb-card-title">${t.panelTitle}</h2><p class="text-muted-foreground">${t.panelText}</p>${ui.button({ label: t.panelLink, href: "/_/", variant: "primary", block: true, icon: "lock" })}${foot}</section>`);
  }
  if (!state.user) {
    const error = state.linkError
      ? ui.alert({ tone: "danger", text: t.linkInvalid, role: "alert" })
      : state.deleted
        ? ui.alert({ tone: "success", text: t.deleted })
        : "";
    const codes = state.codes === true;
    // Before the address is given: what is sent to it, and where the privacy
    // policy tells how the data is handled (information, not consent; the
    // terms are accepted once an account is made).
    const notice = html`<p class="kb-door-notice">${codes ? lt.notice.code : lt.notice.link} ${lt.notice.before}<a href="${links.privacy}" target="_blank" rel="noopener">${lt.privacyFrom}</a>${lt.notice.after}</p>`;
    // With codes: step one asks the address, step two (shown by front.js
    // once the email is sent) the code; the link in the same email works too.
    const codeStep = codes
      ? html`<div class="kb-code-step" hidden>
<h2 class="kb-card-title kb-door-title">${t.codeTitle}</h2>
<p class="text-muted-foreground kb-code-to">${t.codeSentTo} <strong data-kb-email></strong></p>
<form class="grid gap-4" data-kb="code"${next} ${messages(t, "")} data-wrong="${t.codeWrong}" data-resent="${t.resent}">
<input type="email" name="email" autocomplete="username" hidden>
<div class="field">
<label for="kb-otp">${t.code}</label>
<div class="kb-otp">
<input id="kb-otp" class="kb-otp-input" name="otp" type="text" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" spellcheck="false" required>
<div class="kb-otp-slots" aria-hidden="true">${raw('<span class="kb-otp-slot"></span>'.repeat(6))}</div>
</div>
</div>
${ui.button({ label: t.signIn, type: "submit", variant: "primary", block: true })}
${status}
</form>
<div class="kb-code-actions">
${ui.button({ label: t.otherAddress, variant: "ghost", size: "sm", icon: "chevron-left", class: "kb-code-link", attrs: { "data-kb-code": "back" } })}
${ui.button({ label: t.resend, variant: "ghost", size: "sm", icon: "mail", class: "kb-code-link", attrs: { "data-kb-code": "resend" } })}
</div>
</div>`
      : "";
    return page(html`${hero}
<section class="card kb-card-plain kb-door-card kb-signin" aria-labelledby="kb-signin">
<div class="kb-email-step">
<h2 class="kb-card-title kb-door-title" id="kb-signin">${state.inviteOnly ? t.signInTitle : t.signInOrJoin}</h2>
${error}
<form class="grid gap-4" data-kb="link"${next}${codes ? raw(' data-then="code"') : ""} ${messages(t, codes ? "" : t.linkSent)}>
${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "email", required: true, hint: state.inviteOnly ? t.inviteOnly : undefined })}
${ui.button({ label: codes ? t.next : t.sendLink, type: "submit", variant: "primary", block: true })}
${status}
${notice}
</form>
</div>
${codeStep}
${foot}
</section>`);
  }

  const user = state.user;
  const name = user.name || user.email;
  if (state.termsPending) {
    return page(html`${hero}<section class="card kb-card-plain kb-door-card kb-terms" aria-labelledby="kb-terms">
<h2 class="kb-card-title kb-door-title" id="kb-terms">${lt.termsTitle}</h2>
<p class="text-muted-foreground kb-code-to">${user.email}</p>
<form class="grid gap-4" data-kb="terms"${next} ${messages(t, "")}>
<p class="kb-door-notice">${lt.termsText.before}<a href="${links.privacy}" target="_blank" rel="noopener">${lt.privacyFrom}</a>${lt.termsText.after}</p>
<label class="kb-consent"><input type="checkbox" name="accept" required><span>${lt.termsCheck.before}<a href="${links.terms}" target="_blank" rel="noopener">${lt.termsInSentence}</a>${lt.termsCheck.after}</span></label>
${ui.button({ label: lt.termsAccept, type: "submit", variant: "primary", block: true })}
${status}
</form>
<div class="kb-code-actions">${ui.button({ label: t.signOut, variant: "ghost", size: "sm", icon: "logout", class: "kb-code-link", attrs: { "data-kb": "sign-out" } })}</div>
${foot}
</section>`);
  }
  return page(html`${hero}<section class="card kb-card-plain kb-door-card kb-profile">
<div class="kb-profile-head">${ui.avatar({ name, size: "lg" })}
<div class="kb-profile-who"><p class="kb-profile-name">${name}</p>${user.name ? html`<p class="text-muted-foreground kb-profile-email">${user.email}</p>` : ""}</div></div>
<div class="kb-profile-actions">
${state.hasRole ? ui.button({ label: t.toAdmin, href: "/admin", variant: "primary", icon: "settings", block: true }) : ""}
${ui.button({ label: t.myAccount, href: "/profile", icon: "user", block: true })}
${ui.button({ label: t.signOut, icon: "logout", variant: "ghost", block: true, attrs: { "data-kb": "sign-out" } })}
</div>
${foot}
</section>`);
}

export function addFrontPages(app: App): void {
  const show = async (c: Context) => {
    const state = await app.frontDoor(c);
    if (state instanceof Response) return state;
    return app.renderPage(c, frontPage(app.site, app.ui, state));
  };
  app.pages.get("/", show);
  app.pages.get("/sign-in", show);
}
