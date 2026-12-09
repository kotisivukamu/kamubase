import type { Dictionary, SiteLang } from "@kamubase/core";

// kamutalk's own words outside the moderation list (moderator.ts has those):
// the admin home, the install and pages views, the widget API's errors, the
// moderators' digest mail. Every language the blueprint speaks (index.ts,
// `langs`); a request picks one with `talkTexts(app.lang(c))`, a mail with
// the recipient's `app.userLang`. Plain and dry.

type Pair = { title: string; text: string };

export interface TalkTexts {
  intro: string;
  moderate: string;
  moderateText: string;
  pages: string;
  pagesText: string;
  install: string;
  installText: string;

  pagesDescription: string;
  page: string;
  visible: string;
  waiting: string;
  hidden: string;
  latest: string;
  search: string;
  pagesEmpty: Pair;
  noMatch(q: string): Pair;
  clear: string;
  moderateThis: string;

  installDescription: string;
  snippetTitle: string;
  snippetText: string;
  stepsTitle: string;
  steps: string[];
  sitesTitle: string;
  sitesText: string;
  sitesNone: string;
  allowed: string;
  sitesHelp: string;
  spamTitle: string;
  spamText: string[];

  setup: Record<"sites" | "embed" | "approve", Pair>;
  exportComments: Pair;
  deleteNote: string;
  audit: Record<string, string>;
  usageComments: string;

  /** The widget API's refusals: the widget shows them as they are. */
  errors: { page: string; body(max: number): string; noComment: string; noParent: string; tooMany: string };

  digest(count: number, site: string): { subject: string; intro: string; more(n: number): string; open: string };
}

const FI: TalkTexts = {
  intro: "Tämä on sivuston kommenttipalvelu. Kommentit näkyvät sivuston sivuilla; täällä kommentoija voi kirjautua ja hallita tiliään.",
  moderate: "Moderointi",
  moderateText: "Hyväksy ja piilota kommentteja.",
  pages: "Sivut",
  pagesText: "Kommenttien määrät sivuittain.",
  install: "Asennus",
  installText: "Koodi sivuillesi ja sallitut sivustot.",

  pagesDescription: "Sivut, joilla on kommentteja. Sivu tunnistetaan osoitteen polusta.",
  page: "Sivu",
  visible: "Näkyvissä",
  waiting: "Odottaa",
  hidden: "Piilotettu",
  latest: "Uusin",
  search: "Hae sivun polulla",
  pagesEmpty: { title: "Ei vielä kommentteja", text: "Kun sivuillesi kommentoidaan, sivut ja niiden kommenttimäärät näkyvät tässä." },
  noMatch: (q) => ({ title: "Ei osumia", text: `Haulla ”${q}” ei löytynyt sivuja.` }),
  clear: "Tyhjennä haku",
  moderateThis: "Sivun kommentit",

  installDescription: "Kommentit tulevat mille tahansa sivustosi sivulle kahdella rivillä.",
  snippetTitle: "Kommenttien koodi",
  snippetText: "Lisää nämä rivit sivulle kohtaan, jossa kommenttien pitää näkyä. Jokainen sivu saa omat kommenttinsa.",
  stepsTitle: "Näin se toimii",
  steps: [
    "Kommentoija luo tunnuksen tai kirjautuu suoraan kommenttikentässä.",
    "Uuden kommentoijan ensimmäinen kommentti ja jokainen linkin sisältävä kommentti odottavat hyväksyntääsi.",
    "Saat sähköpostin, kun kommentteja odottaa. Viestejä tulee korkeintaan yksi vartissa.",
  ],
  sitesTitle: "Sallitut sivustot",
  sitesText: "Kommentointi toimii vain näillä sivustoilla. Muualle lisätty koodi ei pysty kirjaamaan ketään sisään.",
  sitesNone: "Yhtään sivustoa ei ole vielä sallittu.",
  allowed: "Sallittu",
  sitesHelp: "Sallitut sivustot asetetaan Kotisivukamun hallinnasta. Pyydä tukea lisäämään sivustosi osoite.",
  spamTitle: "Roskapostin torjunta",
  spamText: [
    "Kommentoija voi kirjoittaa enintään 10 kommenttia tunnissa.",
    "Kommenttikentässä on ihmiseltä piilossa oleva ansakenttä, jonka botit täyttävät. Niiden kommentit hylätään hiljaa.",
    "Linkin sisältävä kommentti odottaa aina hyväksyntää.",
  ],

  setup: {
    sites: { title: "Tarkista sallitut sivustot", text: "Kommentointi toimii vain sallituilla sivustoilla." },
    embed: { title: "Lisää kommentit sivullesi", text: "Kopioi kaksi riviä sivulle, jolle haluat kommentit." },
    approve: { title: "Hyväksy ensimmäinen kommentti", text: "Uuden kommentoijan ensimmäinen kommentti odottaa moderointia." },
  },
  exportComments: { title: "Kommentit", text: "Kaikki kommentit sivuineen, kirjoittajineen ja tiloineen." },
  deleteNote: "Kommenttisi poistetaan kaikilta sivuilta, myös niihin kirjoitetut vastaukset.",
  usageComments: "Kommentit",
  audit: {
    "comment.approve": "hyväksyi kommentin",
    "comment.hide": "piilotti kommentin",
    "comment.delete": "poisti kommentin",
    "comment.reply": "vastasi kommenttiin",
  },

  errors: {
    page: "Sivun polun pitää alkaa merkillä /.",
    body: (max) => `Kommentin pituus on 1-${max} merkkiä.`,
    noComment: "Kommenttia ei löydy.",
    noParent: "Kommenttia, johon vastaat, ei löydy.",
    tooMany: "Liian monta kommenttia. Yritä myöhemmin uudelleen.",
  },

  digest: (n, site) => ({
    subject: n === 1 ? `Kommentti odottaa hyväksyntää: ${site}` : `${n} kommenttia odottaa hyväksyntää: ${site}`,
    intro: n === 1 ? "Uusi kommentti odottaa hyväksyntääsi:" : `${n} uutta kommenttia odottaa hyväksyntääsi:`,
    more: (m) => `…ja ${m} muuta.`,
    open: "Hyväksy tai piilota ne täällä:",
  }),
};

const EN: TalkTexts = {
  intro: "This is the site's comment service. Comments show on the site's pages; here a commenter can sign in and manage their account.",
  moderate: "Moderation",
  moderateText: "Approve and hide comments.",
  pages: "Pages",
  pagesText: "How many comments each page has.",
  install: "Install",
  installText: "The code for your pages and the allowed sites.",

  pagesDescription: "Pages with comments. A page is known by the path of its address.",
  page: "Page",
  visible: "Visible",
  waiting: "Waiting",
  hidden: "Hidden",
  latest: "Latest",
  search: "Search by page path",
  pagesEmpty: { title: "No comments yet", text: "Once people comment on your pages, the pages and their comment counts show here." },
  noMatch: (q) => ({ title: "No matches", text: `No pages match “${q}”.` }),
  clear: "Clear search",
  moderateThis: "Its comments",

  installDescription: "Comments go on any page of your site with two lines.",
  snippetTitle: "The comments code",
  snippetText: "Add these lines where the comments should show on the page. Every page gets its own comments.",
  stepsTitle: "How it works",
  steps: [
    "A commenter makes an account or signs in right in the comment box.",
    "A new commenter's first comment, and every comment with a link, waits for your approval.",
    "You get an email when comments are waiting. At most one every fifteen minutes.",
  ],
  sitesTitle: "Allowed sites",
  sitesText: "Commenting works on these sites only. The code put anywhere else cannot sign anyone in.",
  sitesNone: "No site is allowed yet.",
  allowed: "Allowed",
  sitesHelp: "Allowed sites are set from the Kotisivukamu dashboard. Ask support to add your site's address.",
  spamTitle: "Spam",
  spamText: [
    "A commenter can write at most 10 comments an hour.",
    "The comment box has a trap field people never see and bots fill in. Their comments are dropped silently.",
    "A comment with a link always waits for approval.",
  ],

  setup: {
    sites: { title: "Check the allowed sites", text: "Commenting works on allowed sites only." },
    embed: { title: "Add comments to your page", text: "Copy two lines onto the page that should have comments." },
    approve: { title: "Approve the first comment", text: "A new commenter's first comment waits for moderation." },
  },
  exportComments: { title: "Comments", text: "Every comment with its page, author and status." },
  deleteNote: "Your comments are deleted from every page, and so are the replies to them.",
  usageComments: "Comments",
  audit: {
    "comment.approve": "approved a comment",
    "comment.hide": "hid a comment",
    "comment.delete": "deleted a comment",
    "comment.reply": "replied to a comment",
  },

  errors: {
    page: "page must be a path starting with /",
    body: (max) => `A comment is 1-${max} characters.`,
    noComment: "No such comment.",
    noParent: "No such comment to reply to.",
    tooMany: "Too many comments. Try again later.",
  },

  digest: (n, site) => ({
    subject: n === 1 ? `A comment is waiting for approval: ${site}` : `${n} comments are waiting for approval: ${site}`,
    intro: n === 1 ? "A new comment is waiting for your approval:" : `${n} new comments are waiting for your approval:`,
    more: (m) => `…and ${m} more.`,
    open: "Approve or hide them here:",
  }),
};

const SV: TalkTexts = {
  intro: "Det här är webbplatsens kommentarstjänst. Kommentarerna syns på webbplatsens sidor; här kan en kommentator logga in och sköta sitt konto.",
  moderate: "Moderering",
  moderateText: "Godkänn och dölj kommentarer.",
  pages: "Sidor",
  pagesText: "Hur många kommentarer varje sida har.",
  install: "Installation",
  installText: "Koden för dina sidor och tillåtna webbplatser.",

  pagesDescription: "Sidor med kommentarer. En sida känns igen på sökvägen i dess adress.",
  page: "Sida",
  visible: "Synliga",
  waiting: "Väntar",
  hidden: "Dolda",
  latest: "Senaste",
  search: "Sök på sidans sökväg",
  pagesEmpty: { title: "Inga kommentarer än", text: "När någon kommenterar dina sidor syns sidorna och antalet kommentarer här." },
  noMatch: (q) => ({ title: "Inga träffar", text: `Inga sidor matchar ”${q}”.` }),
  clear: "Rensa sökningen",
  moderateThis: "Sidans kommentarer",

  installDescription: "Kommentarer på vilken sida som helst av din webbplats med två rader.",
  snippetTitle: "Kommentarernas kod",
  snippetText: "Lägg till raderna där kommentarerna ska synas på sidan. Varje sida får sina egna kommentarer.",
  stepsTitle: "Så fungerar det",
  steps: [
    "En kommentator skapar ett konto eller loggar in direkt i kommentarsfältet.",
    "En ny kommentators första kommentar och varje kommentar med en länk väntar på ditt godkännande.",
    "Du får e-post när kommentarer väntar. Högst ett meddelande per kvart.",
  ],
  sitesTitle: "Tillåtna webbplatser",
  sitesText: "Kommentarerna fungerar bara på de här webbplatserna. Koden kan inte logga in någon på andra ställen.",
  sitesNone: "Ingen webbplats är tillåten än.",
  allowed: "Tillåten",
  sitesHelp: "Tillåtna webbplatser ställs in i Kotisivukamus administration. Be supporten lägga till webbplatsens adress.",
  spamTitle: "Skräppost",
  spamText: [
    "En kommentator kan skriva högst 10 kommentarer i timmen.",
    "Kommentarsfältet har ett fällfält som människor aldrig ser och som botar fyller i. Deras kommentarer kastas utan meddelande.",
    "En kommentar med en länk väntar alltid på godkännande.",
  ],

  setup: {
    sites: { title: "Kontrollera tillåtna webbplatser", text: "Kommentarerna fungerar bara på tillåtna webbplatser." },
    embed: { title: "Lägg till kommentarer på din sida", text: "Kopiera två rader till sidan som ska ha kommentarer." },
    approve: { title: "Godkänn den första kommentaren", text: "En ny kommentators första kommentar väntar på moderering." },
  },
  exportComments: { title: "Kommentarer", text: "Alla kommentarer med sida, författare och status." },
  deleteNote: "Dina kommentarer tas bort från alla sidor, liksom svaren på dem.",
  usageComments: "Kommentarer",
  audit: {
    "comment.approve": "godkände en kommentar",
    "comment.hide": "dolde en kommentar",
    "comment.delete": "tog bort en kommentar",
    "comment.reply": "svarade på en kommentar",
  },

  errors: {
    page: "Sidans sökväg måste börja med /.",
    body: (max) => `En kommentar är 1-${max} tecken.`,
    noComment: "Kommentaren finns inte.",
    noParent: "Kommentaren du svarar på finns inte.",
    tooMany: "För många kommentarer. Försök igen senare.",
  },

  digest: (n, site) => ({
    subject: n === 1 ? `En kommentar väntar på godkännande: ${site}` : `${n} kommentarer väntar på godkännande: ${site}`,
    intro: n === 1 ? "En ny kommentar väntar på ditt godkännande:" : `${n} nya kommentarer väntar på ditt godkännande:`,
    more: (m) => `…och ${m} till.`,
    open: "Godkänn eller dölj dem här:",
  }),
};

export const TALK_TEXTS = { fi: FI, en: EN, sv: SV } satisfies Dictionary<TalkTexts>;
const TEXTS = TALK_TEXTS;

export const talkTexts = (lang: SiteLang): TalkTexts => TEXTS[lang];

export const DEFAULT_INTRO: Record<SiteLang, string> = { fi: FI.intro, en: EN.intro, sv: SV.intro };
