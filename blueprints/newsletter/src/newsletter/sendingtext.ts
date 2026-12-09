import type { Dictionary, SiteLang } from "@kamubase/core";
import type { NewsLang } from "./text.ts";

// The sending settings page and the send gate, in Finnish or English, by
// the request's language.
// Plain and dry, like the rest of the editors' pages.

export type Transport = "" | "smtp" | "ses" | "platform";

export interface SendingTexts {
  place: string;
  placeText: string;
  title: string;
  description: string;

  readyTitle: string;
  ready(provider: string, from: string, when: string): string;
  notReadyTitle: string;
  gateText: string;
  providerNames: Record<Exclude<Transport, "">, string>;
  reasons: {
    notChosen: string;
    from: string;
    host: string;
    port: string;
    region: string;
    secrets(names: string[]): string;
    notTested: string;
    unconfirmed(server: string, user: string): string;
    other(text: string): string;
  };

  providerTitle: string;
  providerDescription: string;
  providerLegend: string;
  providerHints: Record<Exclude<Transport, "">, string>;
  fromAddress: string;
  fromAddressHint: string;
  smtpTitle: string;
  smtpDescription: string;
  host: string;
  hostHint: string;
  port: string;
  security: string;
  securityOptions: { starttls: string; tls: string };
  username: string;
  usernameHint: string;
  sesTitle: string;
  sesDescription: string;
  region: string;
  regionHint: string;
  topicArn: string;
  topicArnHint: string;
  saveResets: string;
  save: string;
  invalid: Record<"from" | "host" | "port" | "region" | "topic" | "transport", string>;

  secretsTitle: string;
  secretsDescription: string;
  secretName: string;
  secretState: string;
  secretSet: string;
  secretMissing: string;
  secretsNone: string;
  secretFor: Record<string, string>;

  testTitle: string;
  testDescription(email: string): string;
  testButton: string;
  testOk(to: string, when: string): string;
  testFailed(error: string, when: string): string;
  testStale: string;
  testNeedsSettings: string;

  throttleTitle: string;
  throttleDescription: string;
  perSecond: string;
  perSecondHint: string;
  perBatch: string;
  perBatchHint: string;
  throttleInvalid: string;

  dnsTitle: string;
  dnsDescription: string;
  dnsSelector: string;
  dnsSelectorHint: string;
  dnsButton: string;
  dnsNeedsFrom: string;
  dnsFailed(error: string): string;
  dnsSpf: string;
  dnsDmarc: string;
  dnsDkim: string;
  dnsFound: string;
  dnsMissing: string;
  dnsDkimFound(selectors: string[]): string;
  dnsDkimMissing: string;
  dnsHelp: { spf: string; dmarc: string; dkim: string };

  bouncesTitle: string;
  bouncesSmtp: string;
  bouncesSes(url: string): string[];
  bouncesSesIntro: string;
  bouncesPlatform: string;
  bouncesNone: string;

  saved: string;
  tested: string;
  testFailedFlash: string;
  throttleSaved: string;

  checkSending: string;
  needsSending: string;
  openSending: string;
  statUncertain: string;
  statFailed: string;
  uncertainHelp: string;
  failedHelp: string;
  stoppedNotReady(reason: string): string;
  step: { title: string; text: string };
  audit: Record<string, string>;
}

const FI: SendingTexts = {
  place: "Lähetys",
  placeText: "Oma lähetystili (SMTP tai Amazon SES), testi ja lähetysnopeus.",
  title: "Lähetys",
  description: "Uutiskirjeet ja tilausvahvistukset lähtevät omalla lähetystililläsi, sinun nimissäsi ja sinun rajoillasi.",

  readyTitle: "Lähetys on käytössä",
  ready: (p, f, w) => `Uutiskirjeet lähtevät palvelun ${p} kautta osoitteesta ${f}. Testi meni läpi ${w}.`,
  notReadyTitle: "Uutiskirjeitä ei voi vielä lähettää",
  gateText:
    "Lähetys avautuu, kun palveluntarjoaja on valittu, salaisuudet on asetettu ja testiviesti on mennyt läpi näillä asetuksilla. Asetusten tai salaisuuksien muuttaminen vaatii uuden testin.",
  providerNames: { smtp: "SMTP", ses: "Amazon SES", platform: "Kamumail" },
  reasons: {
    notChosen: "Palveluntarjoajaa ei ole valittu.",
    from: "Lähettäjän osoite puuttuu.",
    host: "SMTP-palvelin puuttuu.",
    port: "SMTP-portti ei kelpaa.",
    region: "SES-alue puuttuu.",
    secrets: (n) => `Salaisuus puuttuu: ${n.join(", ")}.`,
    notTested: "Testiviestiä ei ole lähetetty näillä asetuksilla.",
    unconfirmed: (server, user) => `SMTP-palvelinta ${server} (käyttäjä ${user}) ei ole vahvistettu: palvelun pääkäyttäjän on vahvistettava uusi palvelin hallintapaneelin asetuksissa, ennen kuin salasana lähetetään sinne.`,
    other: (t) => t,
  },

  providerTitle: "Palveluntarjoaja",
  providerDescription: "Mistä viestit lähtevät. Tallentaminen nollaa testin.",
  providerLegend: "Lähetystapa",
  providerHints: {
    smtp: "Lähes mikä tahansa sähköpostipalvelu: Mailgun, SendGrid, Brevo, Postmark, Microsoft 365, Google Workspace tai oma palvelin.",
    ses: "Amazon SES:n rajapinta. Palautukset ja roskapostimerkinnät tulevat SNS:n kautta.",
    platform: "Kamun postipalvelu. Toimii vain, jos palvelu hyväksyy joukkopostin tälle lähettäjälle (oma verkkotunnus vahvistettu siellä).",
  },
  fromAddress: "Lähettäjän osoite",
  fromAddressHint: "Oman verkkotunnuksesi osoite, jolta palveluntarjoaja saa lähettää, esimerkiksi uutiset@yritys.fi.",
  smtpTitle: "SMTP",
  smtpDescription: "Palvelimen tiedot palveluntarjoajasi ohjeista. Yhteys on aina salattu.",
  host: "Palvelin",
  hostHint: "Esimerkiksi smtp.eu.mailgun.org.",
  port: "Portti",
  security: "Salaus",
  securityOptions: { starttls: "STARTTLS (yleensä portti 587)", tls: "TLS alusta asti (yleensä portti 465)" },
  username: "Käyttäjätunnus",
  usernameHint: "Salasana on salaisuus SMTP_PASSWORD. Tyhjänä ei kirjauduta.",
  sesTitle: "Amazon SES",
  sesDescription: "Avaimet ovat salaisuudet SES_ACCESS_KEY_ID ja SES_SECRET_ACCESS_KEY. IAM-käyttäjä tarvitsee vain oikeuden ses:SendEmail.",
  region: "Alue",
  regionHint: "Esimerkiksi eu-north-1.",
  topicArn: "SNS-aiheen ARN",
  topicArnHint: "Palautusilmoitusten aihe, ks. Palautukset alla.",
  saveResets: "Tallentaminen nollaa testin.",
  save: "Tallenna",
  invalid: {
    from: "Tarkista lähettäjän osoite.",
    host: "Tarkista palvelimen nimi.",
    port: "Portti on luku 1–65535.",
    region: "Alue on muotoa eu-north-1.",
    topic: "ARN on muotoa arn:aws:sns:eu-north-1:123456789012:aihe.",
    transport: "Valitse lähetystapa.",
  },

  secretsTitle: "Salaisuudet",
  secretsDescription:
    "Salasanat ja avaimet asetetaan Kotisivukamun hallinnassa taustapalvelun salaisuuksiin. Tässä näkyvät vain nimet, ei koskaan arvoja.",
  secretName: "Nimi",
  secretState: "Tila",
  secretSet: "Asetettu",
  secretMissing: "Puuttuu",
  secretsNone: "Tämä lähetystapa ei tarvitse salaisuuksia.",
  secretFor: {
    SMTP_PASSWORD: "SMTP-salasana",
    SES_ACCESS_KEY_ID: "SES-avaimen tunnus",
    SES_SECRET_ACCESS_KEY: "SES-avaimen salainen osa",
  },

  testTitle: "Testiviesti",
  testDescription: (e) => `Lähettää testiviestin osoitteeseesi ${e} tallennetuilla asetuksilla. Kun se menee läpi, uutiskirjeitä voi lähettää.`,
  testButton: "Lähetä testiviesti",
  testOk: (to, w) => `Testi meni läpi ${w} (${to}).`,
  testFailed: (e, w) => `Testi epäonnistui ${w}: ${e}`,
  testStale: "Asetukset ovat muuttuneet viime testin jälkeen. Lähetä uusi testi.",
  testNeedsSettings: "Tallenna lähetystapa ja aseta salaisuudet ennen testiä.",

  throttleTitle: "Lähetysnopeus",
  throttleDescription: "Kuinka nopeasti uutiskirje lähtee. Tarkista palveluntarjoajasi rajat: liian nopea lähetys voi pysäyttää tilin.",
  perSecond: "Viestejä sekunnissa",
  perSecondHint: "0,1–100. Oletus 10.",
  perBatch: "Viestejä yhdellä yhteydellä",
  perBatchHint: "1–1000. Oletus 100. Sen jälkeen yhteys avataan uudelleen.",
  throttleInvalid: "Tarkista lähetysnopeus.",

  dnsTitle: "Toimitettavuus",
  dnsDescription:
    "Jotta viestit eivät päädy roskapostiin, lähettäjän verkkotunnuksella pitää olla SPF, DKIM ja DMARC. DKIM-allekirjoituksen tekee palveluntarjoajasi; sen ohjeista näet tarvittavat DNS-tietueet.",
  dnsSelector: "DKIM-valitsin",
  dnsSelectorHint: "Jos palveluntarjoajasi antoi valitsimen, kirjoita se. Muuten kokeillaan yleisimpiä.",
  dnsButton: "Tarkista DNS",
  dnsNeedsFrom: "Tallenna lähettäjän osoite ensin.",
  dnsFailed: (e) => `DNS-tarkistus ei onnistunut: ${e}`,
  dnsSpf: "SPF",
  dnsDmarc: "DMARC",
  dnsDkim: "DKIM",
  dnsFound: "Löytyi",
  dnsMissing: "Puuttuu",
  dnsDkimFound: (s) => `Avain löytyi: ${s.join(", ")}`,
  dnsDkimMissing: "Ei löytynyt kokeilluilla valitsimilla. Tarkista palveluntarjoajasi ohjeista.",
  dnsHelp: {
    spf: "TXT-tietue verkkotunnukselle, esimerkiksi v=spf1 include:palveluntarjoaja ~all.",
    dmarc: "TXT-tietue nimelle _dmarc, esimerkiksi v=DMARC1; p=none; rua=mailto:dmarc@yritys.fi.",
    dkim: "Palveluntarjoajasi antama CNAME- tai TXT-tietue.",
  },

  bouncesTitle: "Palautukset ja roskapostimerkinnät",
  bouncesSmtp:
    "Tavallisessa SMTP:ssä ei ole palautekanavaa, joten palautuksia ei seurata. Palautusviestit tulevat lähettäjän osoitteeseen; poista pysyvästi palautuvat osoitteet tilaajista käsin.",
  bouncesSesIntro: "SES ilmoittaa palautukset ja roskapostimerkinnät SNS-aiheen kautta, ja ne merkitään tilaajille itsestään:",
  bouncesSes: (url) => [
    "Luo SNS-aihe samaan alueeseen kuin SES.",
    `Lisää aiheelle HTTPS-tilaus osoitteeseen ${url} (ilman raw message deliveryä). Tilaus vahvistuu itsestään, kun aiheen ARN on tallennettu yllä.`,
    "Aseta SES-identiteetin Bounce- ja Complaint-ilmoitukset tähän aiheeseen.",
  ],
  bouncesPlatform: "Kamun postipalvelu ilmoittaa palautukset ja roskapostimerkinnät, ja ne merkitään tilaajille itsestään.",
  bouncesNone: "Valitse lähetystapa.",

  saved: "Lähetystapa tallennettu. Lähetä testiviesti.",
  tested: "Testiviesti meni läpi. Uutiskirjeitä voi lähettää.",
  testFailedFlash: "Testiviesti ei mennyt läpi.",
  throttleSaved: "Lähetysnopeus tallennettu.",

  checkSending: "Lähetys on otettu käyttöön ja testattu",
  needsSending: "Ota lähetys käyttöön ja lähetä testiviesti ennen ensimmäistä uutiskirjettä.",
  openSending: "Avaa lähetys",
  statUncertain: "Epävarma",
  statFailed: "Hylätty",
  uncertainHelp:
    "Epävarma: yhteys katkesi sen jälkeen, kun viesti oli annettu palvelimelle, joten se on voinut mennä perille. Sitä ei lähetetä uudelleen, jottei kukaan saa kahta kappaletta.",
  failedHelp: "Hylätty: palvelin kieltäytyi vastaanottajasta pysyvästi.",
  stoppedNotReady: (r) => `lähetysasetukset eivät ole käytössä (${r})`,
  step: { title: "Ota lähetys käyttöön", text: "Valitse oma lähetystili (SMTP tai Amazon SES) ja lähetä testiviesti." },
  audit: {
    "sending.update": "muutti lähetystapaa",
    "sending.test": "lähetti testiviestin",
    "sending.throttle": "muutti lähetysnopeutta",
  },
};

const EN: SendingTexts = {
  place: "Sending",
  placeText: "Your own sending account (SMTP or Amazon SES), a test, and the sending rate.",
  title: "Sending",
  description: "Newsletters and subscription confirmations go out through your own sending account, in your name and within your limits.",

  readyTitle: "Sending is on",
  ready: (p, f, w) => `Newsletters go out through ${p} from ${f}. The test went through ${w}.`,
  notReadyTitle: "Newsletters cannot be sent yet",
  gateText:
    "Sending opens once a provider is chosen, its secrets are set and a test mail went through with these settings. Changing the settings or the secrets needs a new test.",
  providerNames: { smtp: "SMTP", ses: "Amazon SES", platform: "Kamumail" },
  reasons: {
    notChosen: "No provider is chosen.",
    from: "The From address is missing.",
    host: "The SMTP server is missing.",
    port: "The SMTP port is not valid.",
    region: "The SES region is missing.",
    secrets: (n) => `A secret is not set: ${n.join(", ")}.`,
    notTested: "No test mail went through with these settings.",
    unconfirmed: (server, user) => `The SMTP server ${server} (user ${user}) is not confirmed: a superadmin of the service must confirm the new server in the control panel's settings before the password is sent there.`,
    other: (t) => t,
  },

  providerTitle: "Provider",
  providerDescription: "Where the mail goes out from. Saving resets the test.",
  providerLegend: "How mail is sent",
  providerHints: {
    smtp: "Nearly any mail service: Mailgun, SendGrid, Brevo, Postmark, Microsoft 365, Google Workspace or your own server.",
    ses: "Amazon SES's API. Bounces and spam reports come back through SNS.",
    platform: "Kamu's mail service. Works only where the service accepts bulk mail for this sender (your own domain verified there).",
  },
  fromAddress: "From address",
  fromAddressHint: "An address on your own domain that the provider may send from, e.g. news@example.com.",
  smtpTitle: "SMTP",
  smtpDescription: "The server's details, from your provider's instructions. The connection is always encrypted.",
  host: "Server",
  hostHint: "For example smtp.eu.mailgun.org.",
  port: "Port",
  security: "Encryption",
  securityOptions: { starttls: "STARTTLS (usually port 587)", tls: "TLS from the start (usually port 465)" },
  username: "User name",
  usernameHint: "The password is the secret SMTP_PASSWORD. Empty means no sign-in.",
  sesTitle: "Amazon SES",
  sesDescription: "The keys are the secrets SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY. The IAM user needs only ses:SendEmail.",
  region: "Region",
  regionHint: "For example eu-north-1.",
  topicArn: "SNS topic ARN",
  topicArnHint: "The topic of bounce notifications, see Bounces below.",
  saveResets: "Saving resets the test.",
  save: "Save",
  invalid: {
    from: "Check the From address.",
    host: "Check the server name.",
    port: "The port is a number from 1 to 65535.",
    region: "A region looks like eu-north-1.",
    topic: "An ARN looks like arn:aws:sns:eu-north-1:123456789012:topic.",
    transport: "Choose how mail is sent.",
  },

  secretsTitle: "Secrets",
  secretsDescription: "Passwords and keys are set in the Kotisivukamu dashboard, in the backend's secrets. Only their names show here, never a value.",
  secretName: "Name",
  secretState: "State",
  secretSet: "Set",
  secretMissing: "Missing",
  secretsNone: "This way of sending needs no secrets.",
  secretFor: {
    SMTP_PASSWORD: "SMTP password",
    SES_ACCESS_KEY_ID: "SES access key ID",
    SES_SECRET_ACCESS_KEY: "SES secret access key",
  },

  testTitle: "Test mail",
  testDescription: (e) => `Sends a test mail to your address ${e} with the saved settings. Once it goes through, newsletters can be sent.`,
  testButton: "Send a test mail",
  testOk: (to, w) => `The test went through ${w} (${to}).`,
  testFailed: (e, w) => `The test failed ${w}: ${e}`,
  testStale: "The settings changed after the last test. Send a new test.",
  testNeedsSettings: "Save a way of sending and set its secrets before the test.",

  throttleTitle: "Sending rate",
  throttleDescription: "How fast a newsletter goes out. Check your provider's limits: sending too fast can get the account paused.",
  perSecond: "Messages per second",
  perSecondHint: "0.1 to 100. Default 10.",
  perBatch: "Messages per connection",
  perBatchHint: "1 to 1000. Default 100. Then the connection is opened again.",
  throttleInvalid: "Check the sending rate.",

  dnsTitle: "Deliverability",
  dnsDescription:
    "To stay out of spam folders, the From domain needs SPF, DKIM and DMARC. Your provider does the DKIM signing; its instructions list the DNS records it needs.",
  dnsSelector: "DKIM selector",
  dnsSelectorHint: "If your provider gave you a selector, enter it. Otherwise the common ones are tried.",
  dnsButton: "Check DNS",
  dnsNeedsFrom: "Save the From address first.",
  dnsFailed: (e) => `The DNS check did not work: ${e}`,
  dnsSpf: "SPF",
  dnsDmarc: "DMARC",
  dnsDkim: "DKIM",
  dnsFound: "Found",
  dnsMissing: "Missing",
  dnsDkimFound: (s) => `Key found: ${s.join(", ")}`,
  dnsDkimMissing: "Not found with the selectors tried. Check your provider's instructions.",
  dnsHelp: {
    spf: "A TXT record on the domain, e.g. v=spf1 include:your-provider ~all.",
    dmarc: "A TXT record at _dmarc, e.g. v=DMARC1; p=none; rua=mailto:dmarc@example.com.",
    dkim: "The CNAME or TXT record your provider gives you.",
  },

  bouncesTitle: "Bounces and spam reports",
  bouncesSmtp:
    "Plain SMTP has no feedback channel, so bounces are not tracked. Bounce messages arrive at the From address; remove addresses that bounce for good from the subscribers by hand.",
  bouncesSesIntro: "SES reports bounces and spam reports through an SNS topic, and they are marked on the subscribers by themselves:",
  bouncesSes: (url) => [
    "Create an SNS topic in the same region as SES.",
    `Add an HTTPS subscription to ${url} (raw message delivery off). It confirms itself once the topic's ARN is saved above.`,
    "Point the SES identity's Bounce and Complaint notifications to this topic.",
  ],
  bouncesPlatform: "Kamu's mail service reports bounces and spam reports, and they are marked on the subscribers by themselves.",
  bouncesNone: "Choose how mail is sent.",

  saved: "Saved. Send a test mail.",
  tested: "The test mail went through. Newsletters can be sent.",
  testFailedFlash: "The test mail did not go through.",
  throttleSaved: "Sending rate saved.",

  checkSending: "Sending is set up and tested",
  needsSending: "Set up sending and send a test mail before the first newsletter.",
  openSending: "Open sending",
  statUncertain: "Uncertain",
  statFailed: "Refused",
  uncertainHelp:
    "Uncertain: the connection broke after the message was handed to the server, so it may have arrived. It is not sent again, so nobody gets two copies.",
  failedHelp: "Refused: the server refused the recipient for good.",
  stoppedNotReady: (r) => `sending is not set up (${r})`,
  step: { title: "Set up sending", text: "Choose your own sending account (SMTP or Amazon SES) and send a test mail." },
  audit: {
    "sending.update": "changed how mail is sent",
    "sending.test": "sent a test mail",
    "sending.throttle": "changed the sending rate",
  },
};

const SENDING = { fi: FI, en: EN } satisfies Dictionary<SendingTexts, NewsLang>;

/** Never sv: the blueprint's langs keep an instance from listing it. */
export const sendingTexts = (lang: SiteLang): SendingTexts => SENDING[lang === "fi" ? "fi" : "en"];
