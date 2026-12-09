import type { Dictionary, SiteLang } from "@kamubase/core";
import type { NewsLang } from "./text.ts";

// The staff's pages, in Finnish or English, by the request's language.
// Plain and dry; no exclamation marks.

type Pair = { title: string; text: string };

export interface AdminTexts {
  usageSends: string;
  campaigns: string;
  campaignsText: string;
  subscribers: string;
  subscribersText: string;
  settings: string;
  settingsText: string;

  campaignsDescription: string;
  newCampaign: string;
  tabsLabel: string;
  all: string;
  subject: string;
  status: string;
  recipients: string;
  updated: string;
  noSubject: string;
  campaignStatus: Record<"draft" | "sending" | "sent", string>;
  campaignsEmpty: Record<"all" | "draft" | "sending" | "sent", Pair>;
  sentOf(sent: number, total: number): string;

  draftDescription: string;
  preview: string;
  sendTest: string;
  testSent(email: string): string;
  deleteDraft: string;
  deleteConfirm: string;
  editorTitle: string;
  editorHelp: string;
  saved: string;
  failed: string;
  sendTitle: string;
  sendDescription: string;
  checkFooter: string;
  checkSubject: string;
  checkRecipients(n: number): string;
  checkMissing: string;
  checkOk: string;
  sendCheck: string;
  sendButton(n: number): string;
  sendConfirm(n: number): string;
  needsFooter: string;
  needsSubject: string;
  noRecipients: string;
  openSettings: string;
  /** The campaign's audience (README, "Languages"): everyone or one language's subscribers. */
  audienceTitle: string;
  audienceDescription: string;
  audienceLabel: string;
  audienceEveryone: string;
  audienceSaved: string;
  audienceOf(language: string): string;
  language: string;

  sendingNow: string;
  sentAt(when: string): string;
  stopped(error: string): string;
  resume: string;
  statSent: string;
  statQueued: string;
  statSkipped: string;
  statSuppressed: string;
  statNotSent: string;
  notSentDetail(skipped: number, blocked: number): string;
  message: string;
  progressLabel: string;
  deliveryHelp: string;

  subscribersDescription: string;
  subscriberStatus: Record<"pending" | "subscribed" | "unsubscribed" | "bounced" | "complained", string>;
  subscribersEmpty: Record<"all" | "pending" | "subscribed" | "unsubscribed" | "bounced" | "complained", Pair>;
  search: string;
  noMatch(q: string): Pair;
  clearSearch: string;
  email: string;
  source: string;
  added: string;
  sourceNames: Record<"form" | "import" | "admin", string>;
  importButton: string;
  exportButton: string;
  importTitle: string;
  importHelp: string;
  importAddresses: string;
  importFile: string;
  importSubmit: string;
  imported(added: number, upgraded: number, kept: number, refused: number, invalid: number): string;
  /** Confirmation mails the instance-wide backstop refused lately (how many, when the last). */
  confirmsRefused(count: number, last: string): string;
  unsubscribe: string;
  unsubscribeConfirm: string;
  unsubscribedDone: string;
  open: string;
  softBounce: string;

  subscriptionTitle: string;
  confirmedAt: string;
  notConfirmed: string;
  consentTitle: string;
  consentDescription: string;
  signupPage: string;
  signupIp: string;
  confirmIp: string;
  addedBy: string;
  none: string;
  deliveryTitle: string;
  lastEvent: string;
  received: string;
  deliveryEvents: Record<string, string>;
  eraseTitle: string;
  eraseText: string;
  eraseButton: string;
  eraseConfirm: string;
  erasedDone: string;

  settingsDescription: string;
  senderTitle: string;
  senderDescription: string;
  fromName: string;
  fromNameHelp(site: string): string;
  replyTo: string;
  replyToHelp: string;
  footerTitle: string;
  footerDescription: string;
  footerIdentity: string;
  footerIdentityHelp: string;
  confirmTitle: string;
  confirmDescription: string;
  confirmSubject: string;
  confirmText: string;
  confirmHelp: string;
  save: string;
  settingsSaved: string;
  invalidReplyTo: string;
  formTitle: string;
  formText(origins: string[]): string;
  formPage: string;

  steps: Record<"sender" | "form" | "subscribers" | "send", Pair>;
  exportSubscribers: Pair;
  exportCampaigns: Pair;
  audit: Record<string, string>;
}

const FI: AdminTexts = {
  usageSends: "Lähetetyt viestit",
  campaigns: "Uutiskirjeet",
  campaignsText: "Kirjoita, testaa ja lähetä uutiskirjeitä.",
  subscribers: "Tilaajat",
  subscribersText: "Tilaajalista, tuonti ja tilausten tiedot.",
  settings: "Asetukset",
  settingsText: "Lähettäjä, alatunniste, vahvistusviesti ja tilauslomake.",

  campaignsDescription: "Uutiskirje lähtee kerran jokaiselle tilaajalle. Luonnosta voi muokata ja testata ennen lähetystä.",
  newCampaign: "Uusi uutiskirje",
  tabsLabel: "Uutiskirjeiden tila",
  all: "Kaikki",
  subject: "Aihe",
  status: "Tila",
  recipients: "Vastaanottajat",
  updated: "Muokattu",
  noSubject: "(ei aihetta)",
  campaignStatus: { draft: "Luonnos", sending: "Lähtee", sent: "Lähetetty" },
  campaignsEmpty: {
    all: { title: "Ei vielä uutiskirjeitä", text: "Aloita uudesta uutiskirjeestä. Se on luonnos, kunnes lähetät sen." },
    draft: { title: "Ei luonnoksia", text: "Uudet uutiskirjeet ovat luonnoksia, kunnes ne lähetetään." },
    sending: { title: "Mikään ei ole lähdössä", text: "Lähetyksessä olevat uutiskirjeet näkyvät tässä." },
    sent: { title: "Ei lähetettyjä", text: "Lähetetyt uutiskirjeet näkyvät tässä." },
  },
  sentOf: (s, n) => `${s} / ${n}`,

  draftDescription: "Luonnos. Muutokset tallentuvat itsestään.",
  preview: "Esikatsele",
  sendTest: "Lähetä testi itselleni",
  testSent: (e) => `Testiviesti lähetettiin osoitteeseen ${e}.`,
  deleteDraft: "Poista luonnos",
  deleteConfirm: "Poistetaanko luonnos? Sitä ei voi palauttaa.",
  editorTitle: "Uutiskirjeen editori",
  editorHelp: "Lisää lohkoja vasemmalta ja muokkaa niitä oikealta. Aihe kirjoitetaan editorin yläreunaan.",
  saved: "Tallennettu.",
  failed: "Ei onnistunut:",
  sendTitle: "Lähetys",
  sendDescription: "Lähetystä ei voi perua eikä viestiä muuttaa lähetyksen alettua.",
  checkFooter: "Lähettäjän tiedot ja postiosoite asetuksissa",
  checkSubject: "Viestillä on aihe",
  checkRecipients: (n) => (n === 1 ? "1 tilaaja" : `${n} tilaajaa`),
  checkMissing: "puuttuu",
  checkOk: "kunnossa",
  sendCheck: "Olen lähettänyt testiviestin itselleni ja tarkistanut sen.",
  sendButton: (n) => `Lähetä ${n} tilaajalle`,
  sendConfirm: (n) => `Uutiskirje lähtee nyt ${n} tilaajalle. Lähetystä ei voi perua.`,
  needsFooter: "Lisää asetuksiin lähettäjän tiedot ja postiosoite ennen ensimmäistä lähetystä. Ne tulevat jokaisen viestin loppuun.",
  needsSubject: "Kirjoita viestille aihe editorin yläreunaan.",
  noRecipients: "Tilaajia ei ole vielä. Lisää tilauslomake sivustollesi tai tuo osoitteita.",
  openSettings: "Avaa asetukset",
  audienceTitle: "Vastaanottajat",
  audienceDescription: "Uutiskirje lähtee kaikille tilaajille tai vain yhden kielen tilaajille. Tilaajan kieli on sen sivun kieli, jolla hän tilasi. Sisältöä ei käännetä.",
  audienceLabel: "Lähetä",
  audienceEveryone: "Kaikille tilaajille",
  audienceSaved: "Vastaanottajat tallennettiin.",
  audienceOf: (l) => `Vain tilaajille, joiden kieli on ${l}.`,
  language: "Kieli",

  sendingNow: "Lähetys on käynnissä. Sivu päivittyy itsestään.",
  sentAt: (w) => `Lähetetty ${w}.`,
  stopped: (e) => `Lähetys pysähtyi: ${e}`,
  resume: "Jatka lähetystä",
  statSent: "Lähetetty",
  statQueued: "Jonossa",
  statSkipped: "Perui ennen lähetystä",
  statSuppressed: "Estetty",
  statNotSent: "Ei lähetetty",
  notSentDetail: (s, b) => `Ei lähetetty: ${s} perui tilauksen ennen lähetystä, ${b} estetty.`,
  message: "Viesti",
  progressLabel: "Lähetetty",
  deliveryHelp: "Estetty: postipalvelu ei lähetä osoitteeseen, joka on aiemmin palautunut tai merkinnyt viestin roskapostiksi.",

  subscribersDescription: "Uutiskirje lähtee tilaajille. Lomakkeella liittyneet vahvistavat tilauksensa sähköpostissa.",
  subscriberStatus: {
    pending: "Odottaa vahvistusta",
    subscribed: "Tilaaja",
    unsubscribed: "Perunut",
    bounced: "Palautui",
    complained: "Roskapostiksi",
  },
  subscribersEmpty: {
    all: { title: "Ei vielä tilaajia", text: "Lisää tilauslomake sivustollesi tai tuo osoitteita, joiden omistajat ovat antaneet luvan." },
    pending: { title: "Ei vahvistusta odottavia", text: "Lomakkeella liittyneet odottavat tässä, kunnes avaavat vahvistuslinkin." },
    subscribed: { title: "Ei tilaajia", text: "Vahvistetut ja tuodut tilaajat näkyvät tässä." },
    unsubscribed: { title: "Kukaan ei ole perunut", text: "Tilauksensa peruneet näkyvät tässä. Heille ei lähetetä mitään." },
    bounced: { title: "Ei palautuneita", text: "Osoitteet, joihin posti ei mene perille, näkyvät tässä." },
    complained: { title: "Ei roskapostimerkintöjä", text: "Viestin roskapostiksi merkinneet näkyvät tässä. Heille ei lähetetä mitään." },
  },
  search: "Hae osoitteella",
  noMatch: (q) => ({ title: "Ei osumia", text: `Haulla ”${q}” ei löytynyt tilaajia.` }),
  clearSearch: "Tyhjennä haku",
  email: "Sähköposti",
  source: "Lähde",
  added: "Lisätty",
  sourceNames: { form: "Lomake", import: "Tuonti", admin: "Ylläpito" },
  importButton: "Tuo osoitteita",
  exportButton: "Lataa CSV",
  importTitle: "Tuo osoitteita",
  importHelp:
    "Tuo vain osoitteita, joiden omistajat ovat antaneet luvan uutiskirjeeseen: tuodut ovat tilaajia heti ilman vahvistusta. Perunutta, palautunutta, roskapostiksi merkinnyttä tai poistettua osoitetta tuonti ei tilaa uudelleen.",
  importAddresses: "Osoitteet, yksi riville",
  importFile: "tai CSV-tiedosto",
  importSubmit: "Tuo",
  imported: (a, u, k, r, i) =>
    `Uusia tilaajia ${a}, vahvistusta odottaneita nyt tilaajia ${u}, jo listalla ${k}, ei tilattu uudelleen ${r}, virheellisiä ${i}.`,
  confirmsRefused: (n, last) =>
    `Vahvistusviestejä jäi lähettämättä ${n}, viimeksi ${last}. Tunnin enimmäismäärä tai vahvistusta odottavien tilausten enimmäismäärä täyttyi. Näille tilaajille lomake kertoi viestin olevan tulossa, mutta viestiä ei lähetetty. Määrä voi kertoa lomakkeen väärinkäytöstä. Tilaaja voi tilata uudelleen myöhemmin.`,
  unsubscribe: "Peru tilaus",
  unsubscribeConfirm: "Perutaanko tilaus? Osoitteeseen ei lähetetä enää mitään, ellei henkilö tilaa uudelleen itse.",
  unsubscribedDone: "Tilaus peruttu.",
  open: "Avaa",
  softBounce: "Tilapäinen palautus",

  subscriptionTitle: "Tilaus",
  confirmedAt: "Vahvistettu",
  notConfirmed: "Ei vahvistettu",
  consentTitle: "Suostumus",
  consentDescription: "Mistä ja milloin tilaus tuli. Tiedot poistuvat osoitteen mukana.",
  signupPage: "Tilaussivu",
  signupIp: "Tilaajan IP-osoite",
  confirmIp: "Vahvistajan IP-osoite",
  addedBy: "Lisääjä",
  none: "–",
  deliveryTitle: "Toimitus",
  lastEvent: "Viimeisin ilmoitus",
  received: "Saanut uutiskirjeitä",
  deliveryEvents: {
    "bounce:permanent": "Pysyvä palautus: osoite ei ole käytössä",
    "bounce:transient": "Tilapäinen palautus: esimerkiksi täysi postilaatikko",
    "bounce:undetermined": "Palautus, syy tuntematon",
    complaint: "Merkitsi viestin roskapostiksi",
  },
  eraseTitle: "Poista tilaajan tiedot",
  eraseText:
    "Osoite ja kaikki sen tiedot poistetaan pysyvästi. Jäljelle jää vain osoitteen tiiviste, jottei tuonti lisää sitä uudelleen. Henkilö voi tilata uutiskirjeen myöhemmin itse.",
  eraseButton: "Poista tiedot pysyvästi",
  eraseConfirm: "Poistetaanko tilaajan tiedot pysyvästi?",
  erasedDone: "Tilaajan tiedot poistettu.",

  settingsDescription: "Nämä näkyvät jokaisessa uutiskirjeessä ja vahvistusviestissä.",
  senderTitle: "Lähettäjä",
  senderDescription: "Kenen nimissä viestit tulevat ja mihin vastaukset menevät.",
  fromName: "Lähettäjän nimi",
  fromNameHelp: (s) => `Näkyy vastaanottajalle lähettäjänä. Tyhjänä ${s}.`,
  replyTo: "Vastausosoite",
  replyToHelp: "Mihin vastaukset menevät. Tyhjänä vastaukset eivät tule kenellekään.",
  footerTitle: "Alatunniste",
  footerDescription: "Pakollinen. Tulee jokaisen uutiskirjeen loppuun peruutuslinkin kanssa.",
  footerIdentity: "Lähettäjän tiedot",
  footerIdentityHelp: "Yrityksen tai yhdistyksen nimi ja postiosoite, esimerkiksi \"Esimerkki Oy, Esimerkkikatu 1, 00100 Helsinki\".",
  confirmTitle: "Vahvistusviesti",
  confirmDescription: "Lomakkeella liittyvä saa tämän viestin ja vahvistaa tilauksen sen painikkeesta.",
  confirmSubject: "Aihe",
  confirmText: "Teksti",
  confirmHelp: "Tyhjänä käytetään vakiotekstiä. Vahvistuspainike lisätään tekstin perään.",
  save: "Tallenna",
  settingsSaved: "Asetukset tallennettu.",
  invalidReplyTo: "Tarkista vastausosoite.",
  formTitle: "Tilauslomake sivustollesi",
  formText: (o) =>
    o.length
      ? `Lisää tämä lomake sivulle, jolta uutiskirjeen voi tilata. Lomake toimii sivustoilla ${o.join(", ")}.`
      : "Lisää tämä lomake sivulle, jolta uutiskirjeen voi tilata. Yhtään sivustoa ei ole vielä sallittu; pyydä tukea lisäämään sivustosi osoite.",
  formPage: "Valmis tilaussivu",

  steps: {
    sender: { title: "Täytä lähettäjän tiedot ja postiosoite", text: "Ne tulevat jokaisen uutiskirjeen loppuun. Ilman niitä uutiskirje ei lähde." },
    form: { title: "Lisää tilauslomake sivustollesi", text: "Kopioi lomakkeen koodi asetuksista sivulle, jolta uutiskirjeen voi tilata." },
    subscribers: { title: "Hanki ensimmäinen tilaaja", text: "Tilaa itse lomakkeella tai tuo osoitteita, joiden omistajat ovat antaneet luvan." },
    send: { title: "Lähetä ensimmäinen uutiskirje", text: "Kirjoita, lähetä testi itsellesi ja lähetä tilaajille." },
  },
  exportSubscribers: { title: "Tilaajat", text: "Osoitteet, tilat ja suostumustiedot." },
  exportCampaigns: { title: "Uutiskirjeet", text: "Aiheet, tilat ja lähetysmäärät." },
  audit: {
    "campaign.create": "loi luonnoksen",
    "campaign.update": "muokkasi luonnosta",
    "campaign.test": "lähetti testiviestin",
    "campaign.send": "lähetti uutiskirjeen",
    "campaign.resume": "jatkoi lähetystä",
    "campaign.delete": "poisti luonnoksen",
    "subscriber.import": "toi osoitteita",
    "subscriber.unsubscribe": "perui tilauksen",
    "subscriber.erase": "poisti tilaajan tiedot",
    "settings.update": "muutti asetuksia",
  },
};

const EN: AdminTexts = {
  usageSends: "Messages sent",
  campaigns: "Newsletters",
  campaignsText: "Write, test and send newsletters.",
  subscribers: "Subscribers",
  subscribersText: "The list, imports and each subscription's details.",
  settings: "Settings",
  settingsText: "Sender, footer, confirmation mail and the sign-up form.",

  campaignsDescription: "A newsletter goes once to every subscriber. Edit and test a draft before you send it.",
  newCampaign: "New newsletter",
  tabsLabel: "Newsletter status",
  all: "All",
  subject: "Subject",
  status: "Status",
  recipients: "Recipients",
  updated: "Updated",
  noSubject: "(no subject)",
  campaignStatus: { draft: "Draft", sending: "Sending", sent: "Sent" },
  campaignsEmpty: {
    all: { title: "No newsletters yet", text: "Start a new newsletter. It stays a draft until you send it." },
    draft: { title: "No drafts", text: "New newsletters are drafts until they are sent." },
    sending: { title: "Nothing is going out", text: "Newsletters being sent show here." },
    sent: { title: "Nothing sent yet", text: "Sent newsletters show here." },
  },
  sentOf: (s, n) => `${s} of ${n}`,

  draftDescription: "Draft. Changes are saved as you go.",
  preview: "Preview",
  sendTest: "Send a test to me",
  testSent: (e) => `A test was sent to ${e}.`,
  deleteDraft: "Delete draft",
  deleteConfirm: "Delete the draft? It cannot be restored.",
  editorTitle: "Newsletter editor",
  editorHelp: "Add blocks on the left and edit them on the right. The subject goes at the top of the editor.",
  saved: "Saved.",
  failed: "That did not work:",
  sendTitle: "Send",
  sendDescription: "Once sending starts it cannot be stopped and the message cannot change.",
  checkFooter: "Sender details and postal address in the settings",
  checkSubject: "The message has a subject",
  checkRecipients: (n) => (n === 1 ? "1 subscriber" : `${n} subscribers`),
  checkMissing: "missing",
  checkOk: "done",
  sendCheck: "I have sent myself a test and checked it.",
  sendButton: (n) => `Send to ${n} subscribers`,
  sendConfirm: (n) => `The newsletter goes to ${n} subscribers now. Sending cannot be undone.`,
  needsFooter: "Add the sender's details and postal address in the settings before the first send. They go at the end of every message.",
  needsSubject: "Write a subject at the top of the editor.",
  noRecipients: "No subscribers yet. Add the sign-up form to your site or import addresses.",
  openSettings: "Open settings",
  audienceTitle: "Recipients",
  audienceDescription: "The newsletter goes to every subscriber or only to the subscribers of one language. A subscriber's language is the language of the page they subscribed on. The content is not translated.",
  audienceLabel: "Send to",
  audienceEveryone: "Everyone",
  audienceSaved: "Recipients saved.",
  audienceOf: (l) => `Only to subscribers whose language is ${l}.`,
  language: "Language",

  sendingNow: "Sending. The page updates by itself.",
  sentAt: (w) => `Sent ${w}.`,
  stopped: (e) => `Sending stopped: ${e}`,
  resume: "Continue sending",
  statSent: "Sent",
  statQueued: "Queued",
  statSkipped: "Unsubscribed before sending",
  statSuppressed: "Blocked",
  statNotSent: "Not sent",
  notSentDetail: (s, b) => `Not sent: ${s} unsubscribed before sending, ${b} blocked.`,
  message: "The message",
  progressLabel: "Sent",
  deliveryHelp: "Blocked: the mail service does not send to an address that bounced or marked a message as spam before.",

  subscribersDescription: "Newsletters go to subscribers. People who sign up on the form confirm by email.",
  subscriberStatus: {
    pending: "Waiting for confirmation",
    subscribed: "Subscribed",
    unsubscribed: "Unsubscribed",
    bounced: "Bounced",
    complained: "Marked as spam",
  },
  subscribersEmpty: {
    all: { title: "No subscribers yet", text: "Add the sign-up form to your site, or import addresses whose owners agreed to get the newsletter." },
    pending: { title: "Nobody is waiting", text: "People who signed up on the form wait here until they open the confirmation link." },
    subscribed: { title: "No subscribers", text: "Confirmed and imported subscribers show here." },
    unsubscribed: { title: "Nobody has unsubscribed", text: "People who unsubscribed show here. Nothing is sent to them." },
    bounced: { title: "No bounces", text: "Addresses that mail does not reach show here." },
    complained: { title: "No spam reports", text: "People who marked a message as spam show here. Nothing is sent to them." },
  },
  search: "Search by address",
  noMatch: (q) => ({ title: "No matches", text: `No subscribers match “${q}”.` }),
  clearSearch: "Clear search",
  email: "Email",
  source: "Source",
  added: "Added",
  sourceNames: { form: "Form", import: "Import", admin: "Editor" },
  importButton: "Import addresses",
  exportButton: "Download CSV",
  importTitle: "Import addresses",
  importHelp:
    "Import only addresses whose owners agreed to get the newsletter: imported addresses are subscribed at once, with no confirmation. An import never resubscribes an address that unsubscribed, bounced, marked mail as spam or was erased.",
  importAddresses: "Addresses, one per line",
  importFile: "or a CSV file",
  importSubmit: "Import",
  imported: (a, u, k, r, i) => `New subscribers ${a}, pending now subscribed ${u}, already on the list ${k}, not resubscribed ${r}, invalid ${i}.`,
  confirmsRefused: (n, last) =>
    `Confirmation mails not sent: ${n}, the last on ${last}. The hourly limit or the limit of sign-ups waiting for confirmation was reached. The form told these people a mail was on its way, but none was sent. A number like this can mean the form is being misused. They can subscribe again later.`,
  unsubscribe: "Unsubscribe",
  unsubscribeConfirm: "Unsubscribe this address? Nothing is sent to it again unless the person subscribes again.",
  unsubscribedDone: "Unsubscribed.",
  open: "Open",
  softBounce: "Soft bounce",

  subscriptionTitle: "Subscription",
  confirmedAt: "Confirmed",
  notConfirmed: "Not confirmed",
  consentTitle: "Consent",
  consentDescription: "Where and when the subscription came from. Erased together with the address.",
  signupPage: "Sign-up page",
  signupIp: "Sign-up IP address",
  confirmIp: "Confirmation IP address",
  addedBy: "Added by",
  none: "–",
  deliveryTitle: "Delivery",
  lastEvent: "Latest report",
  received: "Newsletters received",
  deliveryEvents: {
    "bounce:permanent": "Hard bounce: the address does not exist",
    "bounce:transient": "Soft bounce: a full mailbox, for example",
    "bounce:undetermined": "Bounce, reason unknown",
    complaint: "Marked a message as spam",
  },
  eraseTitle: "Erase this subscriber",
  eraseText:
    "The address and everything about it is deleted for good. Only a hash of the address stays, so an import cannot add it again. The person can still subscribe again themselves.",
  eraseButton: "Erase for good",
  eraseConfirm: "Erase this subscriber's data for good?",
  erasedDone: "The subscriber's data was erased.",

  settingsDescription: "These show in every newsletter and confirmation mail.",
  senderTitle: "Sender",
  senderDescription: "Whose name the mail comes in and where replies go.",
  fromName: "Sender name",
  fromNameHelp: (s) => `Shown to recipients as the sender. Empty means ${s}.`,
  replyTo: "Reply-to address",
  replyToHelp: "Where replies go. Empty means replies reach nobody.",
  footerTitle: "Footer",
  footerDescription: "Required. Goes at the end of every newsletter with the unsubscribe link.",
  footerIdentity: "Sender's details",
  footerIdentityHelp: "The company's or association's name and postal address, e.g. \"Example Ltd, Example Street 1, 00100 Helsinki\".",
  confirmTitle: "Confirmation mail",
  confirmDescription: "Someone who signs up on the form gets this and confirms with its button.",
  confirmSubject: "Subject",
  confirmText: "Text",
  confirmHelp: "Empty uses the default text. The confirm button is added after the text.",
  save: "Save",
  settingsSaved: "Settings saved.",
  invalidReplyTo: "Check the reply-to address.",
  formTitle: "Sign-up form for your site",
  formText: (o) =>
    o.length
      ? `Add this form to the page where people subscribe. It works on ${o.join(", ")}.`
      : "Add this form to the page where people subscribe. No site is allowed yet; ask support to add your site's address.",
  formPage: "Ready-made sign-up page",

  steps: {
    sender: { title: "Fill in the sender's details and postal address", text: "They go at the end of every newsletter. Nothing is sent without them." },
    form: { title: "Add the sign-up form to your site", text: "Copy the form's code from the settings onto the page where people subscribe." },
    subscribers: { title: "Get your first subscriber", text: "Sign up yourself on the form, or import addresses whose owners agreed." },
    send: { title: "Send your first newsletter", text: "Write it, send yourself a test, then send it to the subscribers." },
  },
  exportSubscribers: { title: "Subscribers", text: "Addresses, statuses and consent details." },
  exportCampaigns: { title: "Newsletters", text: "Subjects, statuses and send counts." },
  audit: {
    "campaign.create": "created a draft",
    "campaign.update": "edited a draft",
    "campaign.test": "sent a test",
    "campaign.send": "sent a newsletter",
    "campaign.resume": "continued sending",
    "campaign.delete": "deleted a draft",
    "subscriber.import": "imported addresses",
    "subscriber.unsubscribe": "unsubscribed an address",
    "subscriber.erase": "erased a subscriber",
    "settings.update": "changed the settings",
  },
};

const ADMIN = { fi: FI, en: EN } satisfies Dictionary<AdminTexts, NewsLang>;

/** The editors' texts. Never sv: the blueprint's langs keep an instance from listing it. */
export const adminTexts = (lang: SiteLang): AdminTexts => ADMIN[lang === "fi" ? "fi" : "en"];
