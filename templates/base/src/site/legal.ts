import { type App, html, type Html, type PageOptions, type Site, type SiteLang } from "@kamubase/core";

// The privacy policy (/privacy) and terms of use (/terms): this app's own,
// edit them freely. They say what the library keeps of a person (the user
// pool, sessions, sign-in days, the role-holders' audit); say here what
// this app keeps besides. Without KAMUBASE_SITE_OPERATOR both pages say
// they are defaults and name no one: the operator fills in who they are.
// A site with its own pages elsewhere sets KAMUBASE_PRIVACY_URL or
// KAMUBASE_TERMS_URL, and these paths redirect there.

interface Section {
  title: string;
  body: string[];
}

interface LegalTexts {
  privacy: string;
  terms: string;
  /** The privacy policy inside a sentence ("...and have read the privacy policy"). */
  privacyPolicy: string;
  /** The privacy policy as the notice's link ("Lue tietosuojaselosteesta, miten..."). */
  privacyFrom: string;
  consent: { before: string; middle: string; after: string };
  /** Under the email field, before anything is sent: what happens to the address, and where to read more (Art. 13 information, not consent). */
  notice: { code: string; link: string; before: string; after: string };
  termsInSentence: string;
  /** The door's one-time step after the first sign-in. */
  termsTitle: string;
  termsText: { before: string; after: string };
  termsCheck: { before: string; after: string };
  termsAccept: string;
  defaultNote: string;
  operatorFallback(site: string): string;
  privacySections(o: { site: string; operator: string }): Section[];
  termsSections(o: { site: string; operator: string }): Section[];
}

const TEXTS: Record<SiteLang, LegalTexts> = {
  fi: {
    privacy: "Tietosuoja",
    terms: "Käyttöehdot",
    privacyPolicy: "tietosuojaselosteen",
    privacyFrom: "tietosuojaselosteesta",
    consent: { before: "Hyväksyn ", middle: " ja olen lukenut ", after: "." },
    notice: { code: "Lähetämme osoitteeseen kirjautumiskoodin.", link: "Lähetämme osoitteeseen kirjautumislinkin.", before: "Lue ", after: ", miten käsittelemme antamiasi tietoja." },
    termsInSentence: "käyttöehdot",
    termsTitle: "Vielä yksi asia",
    termsText: { before: "Lue ", after: ", miten käsittelemme tietojasi." },
    termsCheck: { before: "Hyväksyn ", after: "." },
    termsAccept: "Hyväksy ja jatka",
    defaultNote: "Tämä on palvelun oletusteksti. Palvelun ylläpitäjä täydentää siihen omat tietonsa.",
    operatorFallback: (site) => `Palvelun ${site} ylläpitäjä`,
    privacySections: ({ site, operator }) => [
      { title: "Rekisterinpitäjä", body: [operator] },
      {
        title: "Mitä tietoja käsitellään",
        body: [
          "Sähköpostiosoite ja nimi, joilla kirjaudut.",
          "Salasana, jos asetat sellaisen. Se tallennetaan tiivisteenä, ei sellaisenaan.",
          "Kirjautumisistunnot: IP-osoite ja selaimen tiedot. Istunto on voimassa enintään 7 päivää.",
          "Viimeisin kirjautumisaika ja päivät, joina olet ollut kirjautuneena. Päivät säilyvät 90 päivää.",
          `Tiedot, jotka itse lisäät palveluun ${site}, esimerkiksi kommentit tai kurssisuoritukset.`,
        ],
      },
      {
        title: "Miksi tietoja käsitellään",
        body: [
          "Kirjautuminen ja palvelun tarjoaminen sinulle. Peruste on käyttösopimus.",
          "Palvelun turvallisuus ja väärinkäytösten estäminen. Peruste on rekisterinpitäjän oikeutettu etu.",
        ],
      },
      { title: "Evästeet", body: ["Palvelu käyttää vain kirjautumiseen tarvittavaa istuntoevästettä. Seurantaa tai mainontaa ei ole."] },
      {
        title: "Säilytys ja vastaanottajat",
        body: [
          "Tiedot säilyvät, kunnes poistat tilisi. Varmuuskopioista ne poistuvat varmuuskopioiden säilytysajan kuluttua.",
          "Palvelimet ja sähköpostin lähetys hankitaan palveluntarjoajilta, jotka käsittelevät tietoja vain rekisterinpitäjän lukuun. Tietoja ei myydä eikä luovuteta markkinointiin.",
        ],
      },
      {
        title: "Oikeutesi",
        body: [
          "Voit katsoa tietosi ja poistaa tilisi Oma tili -sivulla. Muissa asioissa ota yhteyttä rekisterinpitäjään.",
          "Sinulla on oikeus tehdä valitus tietosuojavaltuutetulle.",
        ],
      },
    ],
    termsSections: ({ operator }) => [
      { title: "Palvelu", body: [`Palvelun tarjoaa ${operator}. Kun luot tilin tai käytät palvelua, hyväksyt nämä ehdot.`] },
      { title: "Tili", body: ["Tili on henkilökohtainen. Vastaat siitä, mitä tililläsi tehdään."] },
      {
        title: "Sisältö",
        body: [
          "Vastaat palveluun lisäämästäsi sisällöstä. Lainvastaista tai toisten oikeuksia loukkaavaa sisältöä ei saa lisätä.",
          "Ylläpitäjä voi poistaa sisältöä ja sulkea tilin, jos näitä ehtoja rikotaan.",
        ],
      },
      { title: "Palvelun saatavuus", body: ["Palvelu tarjotaan sellaisenaan. Ylläpitäjä voi muuttaa palvelua tai lopettaa sen."] },
      { title: "Tilin poistaminen", body: ["Voit poistaa tilisi milloin tahansa Oma tili -sivulla."] },
      { title: "Muutokset", body: ["Ehtoja voidaan muuttaa. Olennaisista muutoksista kerrotaan palvelussa."] },
    ],
  },
  en: {
    privacy: "Privacy",
    terms: "Terms",
    privacyPolicy: "privacy policy",
    privacyFrom: "privacy policy",
    consent: { before: "I accept the ", middle: " and have read the ", after: "." },
    notice: { code: "We send a sign-in code to this address.", link: "We send a sign-in link to this address.", before: "Read in the ", after: " how we handle the information you give." },
    termsInSentence: "terms",
    termsTitle: "One more thing",
    termsText: { before: "Read in the ", after: " how we handle your data." },
    termsCheck: { before: "I accept the ", after: "." },
    termsAccept: "Accept and continue",
    defaultNote: "This is the service's default text. The operator of the service adds their own details to it.",
    operatorFallback: (site) => `The operator of ${site}`,
    privacySections: ({ site, operator }) => [
      { title: "Controller", body: [operator] },
      {
        title: "What is processed",
        body: [
          "The email address and name you sign in with.",
          "A password, if you set one. It is stored as a hash, never as such.",
          "Sign-in sessions: IP address and browser details. A session lasts at most 7 days.",
          "Your last sign-in time and the days you were signed in. The days are kept for 90 days.",
          `What you add to ${site} yourself, such as comments or course progress.`,
        ],
      },
      {
        title: "Why",
        body: [
          "To sign you in and provide the service to you. The basis is the user agreement.",
          "To keep the service secure and prevent misuse. The basis is the controller's legitimate interest.",
        ],
      },
      { title: "Cookies", body: ["The service uses only the session cookie needed for signing in. There is no tracking or advertising."] },
      {
        title: "Retention and recipients",
        body: [
          "Data is kept until you delete your account. It leaves the backups when their retention period ends.",
          "Servers and email delivery are bought from providers who process the data only on the controller's behalf. Data is not sold or given out for marketing.",
        ],
      },
      {
        title: "Your rights",
        body: [
          "You can see your data and delete your account on the Your account page. For anything else, contact the controller.",
          "You have the right to lodge a complaint with a data protection authority.",
        ],
      },
    ],
    termsSections: ({ operator }) => [
      { title: "The service", body: [`The service is provided by ${operator}. By creating an account or using the service you accept these terms.`] },
      { title: "Your account", body: ["Your account is personal. You are responsible for what is done with it."] },
      {
        title: "Content",
        body: [
          "You are responsible for the content you add. Do not add anything unlawful or anything that infringes the rights of others.",
          "The operator may remove content and close an account that breaks these terms.",
        ],
      },
      { title: "Availability", body: ["The service is provided as is. The operator may change or end it."] },
      { title: "Deleting your account", body: ["You can delete your account at any time on the Your account page."] },
      { title: "Changes", body: ["These terms may change. Material changes are announced in the service."] },
    ],
  },
  sv: {
    privacy: "Integritet",
    terms: "Villkor",
    privacyPolicy: "integritetspolicyn",
    privacyFrom: "integritetspolicyn",
    consent: { before: "Jag godkänner ", middle: " och har läst ", after: "." },
    notice: { code: "Vi skickar en inloggningskod till adressen.", link: "Vi skickar en inloggningslänk till adressen.", before: "Läs i ", after: " hur vi hanterar uppgifterna du lämnar." },
    termsInSentence: "villkoren",
    termsTitle: "En sak till",
    termsText: { before: "Läs i ", after: " hur vi hanterar dina uppgifter." },
    termsCheck: { before: "Jag godkänner ", after: "." },
    termsAccept: "Godkänn och fortsätt",
    defaultNote: "Det här är tjänstens standardtext. Tjänstens operatör fyller i sina egna uppgifter.",
    operatorFallback: (site) => `Operatören av ${site}`,
    privacySections: ({ site, operator }) => [
      { title: "Personuppgiftsansvarig", body: [operator] },
      {
        title: "Vilka uppgifter som behandlas",
        body: [
          "E-postadressen och namnet du loggar in med.",
          "Ett lösenord, om du anger ett. Det sparas som en hash, aldrig som sådant.",
          "Inloggningssessioner: IP-adress och uppgifter om webbläsaren. En session gäller i högst 7 dagar.",
          "Senaste inloggning och de dagar du varit inloggad. Dagarna sparas i 90 dagar.",
          `Det du själv lägger till i ${site}, till exempel kommentarer eller kursframsteg.`,
        ],
      },
      {
        title: "Varför",
        body: [
          "För att logga in dig och tillhandahålla tjänsten. Grunden är användaravtalet.",
          "För tjänstens säkerhet och för att förhindra missbruk. Grunden är den personuppgiftsansvariges berättigade intresse.",
        ],
      },
      { title: "Kakor", body: ["Tjänsten använder bara den sessionskaka som behövs för inloggningen. Ingen spårning eller reklam."] },
      {
        title: "Lagring och mottagare",
        body: [
          "Uppgifterna sparas tills du tar bort ditt konto. Ur säkerhetskopiorna försvinner de när deras lagringstid går ut.",
          "Servrar och e-postutskick köps av leverantörer som behandlar uppgifterna bara för den personuppgiftsansvariges räkning. Uppgifterna säljs inte och lämnas inte ut för marknadsföring.",
        ],
      },
      {
        title: "Dina rättigheter",
        body: [
          "Du kan se dina uppgifter och ta bort ditt konto på sidan Ditt konto. I andra frågor kontaktar du den personuppgiftsansvarige.",
          "Du har rätt att lämna in klagomål till en dataskyddsmyndighet.",
        ],
      },
    ],
    termsSections: ({ operator }) => [
      { title: "Tjänsten", body: [`Tjänsten tillhandahålls av ${operator}. Genom att skapa ett konto eller använda tjänsten godkänner du dessa villkor.`] },
      { title: "Ditt konto", body: ["Kontot är personligt. Du ansvarar för det som görs med ditt konto."] },
      {
        title: "Innehåll",
        body: [
          "Du ansvarar för innehållet du lägger till. Lägg inte till något olagligt eller något som kränker andras rättigheter.",
          "Operatören kan ta bort innehåll och stänga ett konto som bryter mot villkoren.",
        ],
      },
      { title: "Tillgänglighet", body: ["Tjänsten tillhandahålls i befintligt skick. Operatören kan ändra eller avsluta den."] },
      { title: "Ta bort kontot", body: ["Du kan när som helst ta bort ditt konto på sidan Ditt konto."] },
      { title: "Ändringar", body: ["Villkoren kan ändras. Väsentliga ändringar meddelas i tjänsten."] },
    ],
  },
};

export const legalTexts = (lang: SiteLang): LegalTexts => TEXTS[lang];

/** Where the privacy policy and the terms are: the site's own pages elsewhere (KAMUBASE_PRIVACY_URL, KAMUBASE_TERMS_URL), else these. */
export const legalLinks = (site: Site): { privacy: string; terms: string } => ({
  privacy: site.privacyUrl ?? "/privacy",
  terms: site.termsUrl ?? "/terms",
});

/** The privacy policy or the terms as a `page` layout page. */
function legalPage(site: Site, which: "privacy" | "terms", lang: SiteLang): PageOptions {
  const t = TEXTS[lang];
  const operator = site.operator || t.operatorFallback(site.name);
  const sections = (which === "privacy" ? t.privacySections : t.termsSections)({ site: site.name, operator });
  const title = which === "privacy" ? t.privacy : t.terms;
  const section = (s: Section): Html =>
    html`<section><h2>${s.title}</h2>${s.body.length > 1 ? html`<ul>${s.body.map((p) => html`<li>${p}</li>`)}</ul>` : html`<p>${s.body[0] ?? ""}</p>`}</section>`;
  const note = site.operator ? "" : html`<p class="kb-legal-note">${t.defaultNote}</p>`;
  return {
    title: `${title} · ${site.name}`,
    main: html`<article class="card kb-card-plain kb-legal"><h1>${title}</h1><p class="text-muted-foreground">${site.name}</p>${note}${sections.map(section)}</article>`,
  };
}

export function addLegalPages(app: App): void {
  app.pages.get("/privacy", (c) => (app.site.privacyUrl ? c.redirect(app.site.privacyUrl, 302) : app.renderPage(c, legalPage(app.site, "privacy", app.lang(c)))));
  app.pages.get("/terms", (c) => (app.site.termsUrl ? c.redirect(app.site.termsUrl, 302) : app.renderPage(c, legalPage(app.site, "terms", app.lang(c)))));
}
