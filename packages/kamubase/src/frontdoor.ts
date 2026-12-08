import { html, type Html, type IconName, raw } from "./html.ts";
import type { PageOptions } from "./layout.ts";
import type { User } from "./pools.ts";
import type { Site, SiteLang } from "./site.ts";
import type { Ui } from "./ui.ts";

// The front door: every instance answers `/` with the site's name and intro.
// With an audience (a user pool) it is their sign-in: an emailed link, a
// password where the app allows one, and, signed in, the address, a
// sign-out and an optional password. Without one it is only the landing.
// Role-holders (moderators, teachers, editors) sign in here too and go on to
// /admin; `?next=` brings them back where a role page sent them. A quiet link
// leads superadmins to the control plane at /_/, a separate sign-in for
// separate accounts. Rendered on the server with no inline style
// or script, so it works under the strict CSP; /_kamubase/front.js does the
// form posts.

/** A place in the app's admin area: on the role-holders' home at /admin and, with an `href`, in the admin shell's sidebar. */
export interface Place {
  label: string;
  /** Where the label links to. Without it the label is a heading. */
  href?: string;
  /** One line under the label, plain text. */
  text?: string;
  /** A snippet to copy, shown as code with a copy button. */
  code?: string;
  /** Its icon in the sidebar and on the admin home (see `ICON_NAMES`). */
  icon?: IconName;
  /** Which roles see it. Default every role-holder. */
  roles?: readonly string[];
  /** A further check for a role-holder. */
  show?: (user: User) => boolean | Promise<boolean>;
}

interface Texts {
  signInTitle: string;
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
  placeholder: string;
  codeHelp: string;
  next: string;
  codeTitle: string;
  codeSentTo: string;
  code: string;
  codeWrong: string;
  otherAddress: string;
  resend: string;
  resent: string;
  welcome: string;
  myAccount: string;
  mail(site: string, url: string, code: string | null): { subject: string; text: string };
}

const TEXTS: Record<SiteLang, Texts> = {
  fi: {
    signInTitle: "Kirjaudu sisään",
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
    placeholder: "Oletusetusivu",
    codeHelp: "Lähetämme sähköpostiisi kirjautumiskoodin ja linkin. Uusi tili syntyy samalla.",
    next: "Jatka",
    codeTitle: "Tarkista sähköpostisi",
    codeSentTo: "Kuusinumeroinen koodi on matkalla osoitteeseen",
    code: "Kirjautumiskoodi",
    codeWrong: "Koodi ei kelpaa. Tarkista se tai pyydä uusi.",
    otherAddress: "Vaihda osoite",
    resend: "Lähetä uusi koodi",
    resent: "Uusi koodi on lähetetty.",
    welcome: "Tervetuloa",
    myAccount: "Oma tili",
    mail: (site, url, code) => ({
      subject: code ? `Kirjautumiskoodi ${code}: ${site}` : `Kirjautumislinkki: ${site}`,
      text:
        (code ? `Kirjautumiskoodisi palveluun ${site}:\n\n    ${code}\n\nKirjoita koodi sivulle, jolla pyysit sitä, tai kirjaudu tästä linkistä:\n\n${url}\n\n` : `Kirjaudu palveluun ${site} tästä linkistä:\n\n${url}\n\n`) +
        (code ? "Koodi ja linkki ovat voimassa 5 minuuttia." : "Linkki on voimassa 5 minuuttia ja toimii kerran.") +
        " Jos et pyytänyt tätä, voit jättää viestin huomiotta.\n",
    }),
  },
  en: {
    signInTitle: "Sign in",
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
    placeholder: "Default front page",
    codeHelp: "We email you a sign-in code and a link. New here? Your account is made as you sign in.",
    next: "Continue",
    codeTitle: "Check your email",
    codeSentTo: "A six-digit code is on its way to",
    code: "Sign-in code",
    codeWrong: "That code does not work. Check it or ask for a new one.",
    otherAddress: "Use another address",
    resend: "Send a new code",
    resent: "A new code is on its way.",
    welcome: "Welcome",
    myAccount: "Your account",
    mail: (site, url, code) => ({
      subject: code ? `Sign-in code ${code}: ${site}` : `Sign-in link: ${site}`,
      text:
        (code ? `Your sign-in code for ${site}:\n\n    ${code}\n\nType it on the page where you asked for it, or sign in with this link:\n\n${url}\n\n` : `Sign in to ${site} with this link:\n\n${url}\n\n`) +
        (code ? "The code and the link are valid for 5 minutes." : "The link is valid for 5 minutes and works once.") +
        " If you did not ask for this, you can ignore this message.\n",
    }),
  },
  sv: {
    signInTitle: "Logga in",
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
    placeholder: "Standardstartsida",
    codeHelp: "Vi skickar en inloggningskod och en länk till din e-post. Ett nytt konto skapas samtidigt.",
    next: "Fortsätt",
    codeTitle: "Kolla din e-post",
    codeSentTo: "En sexsiffrig kod är på väg till",
    code: "Inloggningskod",
    codeWrong: "Koden fungerar inte. Kontrollera den eller be om en ny.",
    otherAddress: "Byt adress",
    resend: "Skicka en ny kod",
    resent: "En ny kod är på väg.",
    welcome: "Välkommen",
    myAccount: "Ditt konto",
    mail: (site, url, code) => ({
      subject: code ? `Inloggningskod ${code}: ${site}` : `Inloggningslänk: ${site}`,
      text:
        (code ? `Din inloggningskod till ${site}:\n\n    ${code}\n\nSkriv den på sidan där du bad om den, eller logga in med den här länken:\n\n${url}\n\n` : `Logga in på ${site} med den här länken:\n\n${url}\n\n`) +
        (code ? "Koden och länken gäller i 5 minuter." : "Länken gäller i 5 minuter och fungerar en gång.") +
        " Om du inte bad om det här kan du strunta i meddelandet.\n",
    }),
  },
};

export const frontDoorTexts = (lang: SiteLang): Texts => TEXTS[lang];

export interface FrontDoorState {
  /** The app has an audience to sign in. Without one the door is only the landing. */
  userPool: boolean;
  user: { email: string; name: string } | null;
  /** Email and password sign-in is on, so the form offers it and a signed-in user may set a password. */
  passwords: boolean;
  /** The signed-in user already has a password. */
  hasPassword: boolean;
  /** The magic link came back with an error (`?error=` from Better Auth). */
  linkError: boolean;
  /** The visitor just deleted their account (`?deleted`). */
  deleted?: boolean;
  /** Only invited addresses may sign in (the newsletter's editors): no password, no sign-up. */
  inviteOnly?: boolean;
  /** Where a link sign-in comes back to (`?next=`, this instance's own path). */
  next?: string;
  /** The signed-in user holds an app role: the door leads on to /admin. */
  hasRole?: boolean;
  /** The sign-in email carries a code too (the library's own link): the door asks for it after sending. */
  codes?: boolean;
}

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
export function frontDoorPage(site: Site, ui: Ui, state: FrontDoorState): PageOptions {
  const t = TEXTS[site.lang];
  const intro = site.intro ? html`<div class="kb-intro">${raw(paragraphs(site.intro).join("\n"))}</div>` : "";
  const mark = site.logoUrl
    ? html`<img class="kb-logo" src="${site.logoUrl}" alt="" height="40">`
    : html`<span class="kb-brand-mark" aria-hidden="true">${[...site.name.trim()][0]?.toUpperCase() ?? "K"}</span>`;
  const hero = html`<header class="kb-hero">
<span class="kb-door-mark">${mark}</span>
<p class="kb-door-pill"><span class="kb-door-pulse" aria-hidden="true"></span>${t.placeholder}</p>
<h1>${site.name}</h1>${intro}</header>`;
  // The people who run the service always find their door: a quiet link
  // under the audience's sign-in, the page's one button when there is no
  // audience to sign in.
  const panel = state.userPool
    ? html`<p class="kb-door-other">${ui.button({ label: t.panelLink, href: "/_/", variant: "ghost", size: "sm", icon: "lock" })}</p>`
    : html`<section class="kb-card kb-door-card kb-door-staff"><h2 class="kb-card-title">${t.panelTitle}</h2><p class="kb-muted">${t.panelText}</p>${ui.button({ label: t.panelLink, href: "/_/", variant: "primary", block: true, icon: "lock" })}</section>`;
  const next = state.next ? raw(` data-next="${html`${state.next}`}"`) : "";
  const page = (main: Html): PageOptions => ({ main, layout: "door", scripts: ["/_kamubase/front.js"] });
  if (!state.userPool) return page(html`${hero}${panel}`);
  if (!state.user) {
    const error = state.linkError
      ? ui.alert({ tone: "danger", text: t.linkInvalid, role: "alert" })
      : state.deleted
        ? ui.alert({ tone: "success", text: t.deleted })
        : "";
    const password = state.passwords && !state.inviteOnly
      ? html`<details class="kb-details">
<summary>${t.withPassword}</summary>
<form class="kb-form" data-kb="password"${next} ${messages(t, "")}>
${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "username", required: true })}
${ui.input({ label: t.password, name: "password", type: "password", autocomplete: "current-password", required: true, attrs: { minlength: 8 } })}
${ui.button({ label: t.signIn, type: "submit", variant: "secondary", block: true })}
${status}
</form>
</details>`
      : "";
    const codes = state.codes === true;
    // With codes: step one asks the address, step two (shown by front.js
    // once the email is sent) the code; the link in the same email works too.
    const codeStep = codes
      ? html`<div class="kb-code-step" hidden>
<h2 class="kb-card-title">${t.codeTitle}</h2>
<p class="kb-muted kb-code-to">${t.codeSentTo} <strong data-kb-email></strong></p>
<form class="kb-form" data-kb="code"${next} ${messages(t, "")} data-wrong="${t.codeWrong}" data-resent="${t.resent}">
<input type="email" name="email" autocomplete="username" hidden>
${ui.input({ label: t.code, name: "otp", type: "text", autocomplete: "one-time-code", required: true, attrs: { inputmode: "numeric", pattern: "[0-9]{6}", maxlength: 6, minlength: 6, spellcheck: "false" } })}
${ui.button({ label: t.signIn, type: "submit", variant: "primary", block: true })}
${status}
</form>
<div class="kb-code-actions">
${ui.button({ label: t.otherAddress, variant: "ghost", size: "sm", attrs: { "data-kb-code": "back" } })}
${ui.button({ label: t.resend, variant: "ghost", size: "sm", attrs: { "data-kb-code": "resend" } })}
</div>
</div>`
      : "";
    return page(html`${hero}
<section class="kb-card kb-door-card kb-signin" aria-labelledby="kb-signin">
<div class="kb-email-step">
<h2 class="kb-card-title" id="kb-signin">${t.signInTitle}</h2>
${error}
<form class="kb-form" data-kb="link"${next}${codes ? raw(' data-then="code"') : ""} ${messages(t, codes ? "" : t.linkSent)}>
${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "email", required: true, hint: state.inviteOnly ? t.inviteOnly : codes ? t.codeHelp : t.linkHelp })}
${ui.button({ label: codes ? t.next : t.sendLink, type: "submit", variant: "primary", block: true })}
${status}
</form>
${password}
</div>
${codeStep}
</section>
${panel}`);
  }

  const user = state.user;
  const name = user.name || user.email;
  const setPassword =
    state.passwords && !state.inviteOnly && !state.hasPassword
      ? html`<details class="kb-details">
<summary>${t.passwordTitle}</summary>
<p class="kb-hint">${t.passwordHelp}</p>
<form class="kb-form" data-kb="set-password" ${messages(t, t.passwordSet)}>
<input type="email" name="email" autocomplete="username" value="${user.email}" hidden>
${ui.input({ label: t.newPassword, name: "password", type: "password", autocomplete: "new-password", required: true, attrs: { minlength: 8 } })}
<div class="kb-row">${ui.button({ label: t.setPassword, type: "submit", variant: "secondary" })}</div>
${status}
</form>
</details>`
      : "";
  return page(html`${hero}<section class="kb-card kb-door-card kb-profile">
<div class="kb-profile-head">${ui.avatar({ name, size: "lg" })}
<div class="kb-profile-who"><p class="kb-profile-hello">${t.welcome}</p><p class="kb-profile-name">${name}</p>${user.name ? html`<p class="kb-muted kb-profile-email">${user.email}</p>` : ""}</div></div>
<div class="kb-profile-actions">
${state.hasRole ? ui.button({ label: t.toAdmin, href: "/admin", variant: "primary", icon: "settings", block: true }) : ""}
${ui.button({ label: t.myAccount, href: "/auth-account", icon: "user", block: true })}
${ui.button({ label: t.signOut, icon: "logout", variant: "ghost", block: true, attrs: { "data-kb": "sign-out" } })}
</div>
${setPassword}
</section>${panel}`);
}
