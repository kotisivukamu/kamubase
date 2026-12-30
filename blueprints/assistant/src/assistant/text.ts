import type { Dictionary, SiteLang } from "@kamubase/core";

// The assistant's own words: the fixed texts a visitor gets when the model
// is not the one speaking (a limit, the model unavailable, an answer in the
// wrong language, a refusal), the mail it sends, and the admin pages. Every
// language the blueprint speaks; plain and dry. The widget's own words are
// in public/assistant/widget.js.
//
// The fixed visitor texts are written by hand in each language on purpose:
// they are what is shown when the language lock steps in, so they must
// never come from the model.

type Pair = { title: string; text: string };

export interface AssistantTexts {
  intro: string;
  /** The instance's own front page: what the assistant is, in a few lines, with the chat in the corner. */
  front: { title: string; lead: string; open: string; where: string; howTitle: string; ask: string; missing: string; ai: string; privacy: string };

  fixed: {
    /** The model is unavailable or a limit is reached: the contact details follow. */
    unavailable: string;
    /** The answer was in the wrong language twice. */
    wrongLanguage: string;
    /** The preview model's answer when the content has nothing. */
    noAnswer: string;
  };
  pending: { gone: string; cancelled: string; failed: string };
  deleteNote: string;
  errors: {
    empty: string;
    tooLong(max: number): string;
    full: string;
    busy: string;
    site: string;
    email: string;
    message(max: number): string;
    noContact: string;
    preview: string;
    signIn: string;
  };

  contactMail(site: string): { subject: string; intro: string; from: string; page: string; reply: string; open: string };
  report(site: string, n: number): { subject: string; intro: string; none: string; failed: string; contacts(n: number): string; open: string };

  role: { label: string; description: string };
  places: { overview: Pair; unanswered: Pair; conversations: Pair; contacts: Pair; content: Pair; install: Pair };
  setup: { key: Pair; content: Pair; sites: Pair; embed: Pair };
  audit: Record<string, string>;
  exports: { conversations: Pair; contacts: Pair; unanswered: Pair };
  usage: string;

  overview: {
    description: string;
    status: string;
    model: string;
    modelNone: string;
    modelPreview: string;
    modelPreviewName: string;
    modelMissing: string;
    live: string;
    version(id: number, at: string): string;
    unpublished(id: number): string;
    draftLabel: string;
    draft(id: number): string;
    noDraft: string;
    contentLabel: string;
    content(documents: number, pages: number): string;
    pagesFailed(n: number): string;
    month: string;
    last30: string;
    conversations: string;
    answers: string;
    answered: string;
    unanswered: string;
    contacts: string;
    clicks: string;
    speed: string;
    speedValue(ms: number): string;
    notYet: string;
    openNow(n: number): string;
    cost: string;
    monthAnswers(n: number, max: number): string;
    limitReached: string;
    agentTitle: string;
    agentText: string;
  };
  unanswered: {
    description: string;
    question: string;
    asked: string;
    resolve: string;
    resolved: string;
    empty: Pair;
    openOnly: string;
    all: string;
  };
  conversations: {
    title: string;
    description: string;
    firstQuestion: string;
    started: string;
    page: string;
    messages: string;
    language: string;
    open: string;
    empty: Pair;
    back: string;
    visitor: string;
    assistant: string;
    sources: string;
    notFound: string;
    outcome: Record<string, string>;
  };
  contacts: {
    description: string;
    from: string;
    message: string;
    received: string;
    handle: string;
    handled: string;
    isNew: string;
    empty: Pair;
    conversation: string;
  };
  install: {
    description: string;
    snippetTitle: string;
    snippetText: string;
    sitesTitle: string;
    sitesText: string;
    sitesNone: string;
    sitesHelp: string;
    allowed: string;
    previewTitle: string;
    previewText: string;
    previewOpen: string;
    previewDraft: string;
    previewLive: string;
  };
  previewPage: { title: string; text: string };
  content: {
    description: string;
    live: (n: number) => string;
    draft: (n: number) => string;
    showDraft: string;
    showLive: string;
    documents: string;
    documentsEmpty: string;
    pages: string;
    pagesEmpty: string;
    source: string;
    updated: string;
    fetched: string;
    expired: (day: string) => string;
    until: (day: string) => string;
    failed: string;
    rules: string;
    rulesText: string;
    showText: string;
    hideText: string;
  };
  answerNotes: { searches: string; nothing: string; good: string; bad: string; ok: string; poor: string };
}

const FI: AssistantTexts = {
  intro: "Verkkosivuston tekoälyavustaja. Vastaa kävijöiden kysymyksiin yrityksen omasta sisällöstä.",
  front: {
    title: "Avustaja",
    lead: "Tekoälyavustaja vastaa kysymyksiin yrityksen omien tietojen pohjalta.",
    open: "Avaa keskustelu",
    where: "Keskustelu avautuu sivun alakulmaan.",
    howTitle: "Näin se toimii",
    ask: "Kysy omin sanoin. Avustaja hakee vastauksen yrityksen sivuilta ja ohjeista ja näyttää, mistä tieto on peräisin.",
    missing: "Jos tietoa ei löydy, avustaja sanoo sen ja kertoo, miten henkilökunnan tavoittaa.",
    ai: "Vastaukset tuottaa tekoäly. Tarkista tärkeät tiedot.",
    privacy: "Tietosuoja",
  },

  fixed: {
    unavailable: "Avustaja ei ole juuri nyt käytettävissä. Ota yhteyttä suoraan meihin.",
    wrongLanguage: "Pahoittelut, en pysty vastaamaan tähän juuri nyt. Kokeile kysyä toisin tai ota yhteyttä suoraan meihin.",
    noAnswer: "Minulla ei ole tästä tietoa. Ota yhteyttä henkilökuntaan, niin he auttavat.",
  },
  pending: { gone: "Vahvistus on vanhentunut tai jo käytetty. Pyydä muutosta uudelleen.", cancelled: "Muutosta ei tehty.", failed: "Muutosta ei voitu tehdä. Ota yhteyttä suoraan meihin." },
  deleteNote: "Kirjautuneena käymäsi keskustelut avustajan kanssa poistetaan.",
  errors: {
    empty: "Kirjoita kysymys.",
    tooLong: (max) => `Viesti on liian pitkä. Enintään ${max} merkkiä.`,
    full: "Keskustelu on täynnä. Aloita uusi keskustelu.",
    busy: "Edellinen vastaus on vielä kesken. Odota hetki ja kysy uudelleen.",
    site: "Avustaja toimii vain yrityksen omilla sivuilla.",
    email: "Anna sähköpostiosoite, johon voimme vastata.",
    message: (max) => `Kirjoita viesti, enintään ${max} merkkiä.`,
    noContact: "Viestin jättäminen ei ole käytössä.",
    preview: "Esikatselu vaatii kirjautumisen ylläpitoon.",
    signIn: "Kirjaudu ensin sisään.",
  },

  contactMail: (site) => ({
    subject: `Uusi viesti avustajan kautta: ${site}`,
    intro: "Kävijä jätti viestin sivuston avustajan kautta:",
    from: "Lähettäjä",
    page: "Sivu",
    reply: "Voit vastata tähän viestiin suoraan.",
    open: "Kaikki viestit:",
  }),
  report: (site, n) => ({
    subject: n === 0 ? `Avustajan viikko: ${site}` : n === 1 ? `Avustaja ei osannut vastata yhteen kysymykseen: ${site}` : `Avustaja ei osannut vastata ${n} kysymykseen: ${site}`,
    intro: "Näihin kysymyksiin avustajan sisällöstä ei löytynyt vastausta viime viikolla:",
    none: "Viime viikolla ei jäänyt kysymyksiä vastaamatta.",
    failed: "Näiden sivujen haku epäonnistui, joten avustaja käyttää niiden aiempaa sisältöä:",
    contacts: (m) => (m === 1 ? "Käsittelemättä on yksi yhteydenotto." : `Käsittelemättä on ${m} yhteydenottoa.`),
    open: "Avaa avustajan ylläpito:",
  }),

  role: { label: "Avustajan ylläpitäjä", description: "Näkee keskustelut, vastaamatta jääneet kysymykset ja yhteydenotot sekä esikatselee avustajaa." },
  places: {
    overview: { title: "Avustaja", text: "Tila, käyttö ja kustannukset" },
    unanswered: { title: "Vastaamatta jääneet", text: "Kysymykset, joihin sisällöstä ei löytynyt vastausta" },
    conversations: { title: "Keskustelut", text: "Mitä kävijät ovat kysyneet" },
    contacts: { title: "Yhteydenotot", text: "Viestit, jotka kävijät jättivät henkilökunnalle" },
    content: { title: "Sisältö", text: "Kaikki, mistä avustaja vastaa: dokumentit, sivuston sivut ja ohjeet" },
    install: { title: "Asennus ja esikatselu", text: "Koodi sivustolle ja luonnoksen kokeilu" },
  },
  setup: {
    key: { title: "Lisää kielimallin avain", text: "Lisää salaisuus ASSISTANT_LLM_KEY Kotisivukamun hallinnassa: oma OpenAI-avain tai Kamun avain." },
    content: { title: "Lisää sisältöä", text: "Yhdistä oma tekoälyagenttisi ja pyydä sitä lisäämään hinnat, usein kysytyt kysymykset ja sivuston sivut." },
    sites: { title: "Salli oma sivustosi", text: "Avustaja toimii vain sallituilla sivustoilla." },
    embed: { title: "Lisää avustaja sivustolle", text: "Yksi koodirivi sivuston pohjaan." },
  },
  audit: {
    "assistant.draft_start": "aloitti avustajan luonnoksen",
    "assistant.draft_discard": "hylkäsi avustajan luonnoksen",
    "assistant.config_update": "muutti avustajan asetuksia",
    "assistant.document_put": "tallensi avustajan dokumentin",
    "assistant.document_delete": "poisti avustajan dokumentin",
    "assistant.publish": "julkaisi avustajan luonnoksen",
    "assistant.rollback": "palautti avustajan aiemman version",
    "assistant.refresh": "päivitti sivuston sisällön avustajalle",
    "assistant.test_put": "tallensi avustajan testikysymyksen",
    "assistant.test_delete": "poisti avustajan testikysymyksen",
    "assistant.tests_run": "ajoi avustajan testit",
    "assistant.ask": "kysyi avustajalta",
    "assistant.unanswered_resolve": "merkitsi kysymyksen käsitellyksi",
    "assistant.contact_handle": "merkitsi yhteydenoton käsitellyksi",
  },
  exports: {
    conversations: { title: "Avustajan keskustelut", text: "Kävijöiden kysymykset ja avustajan vastaukset." },
    contacts: { title: "Avustajan yhteydenotot", text: "Viestit, jotka kävijät jättivät henkilökunnalle." },
    unanswered: { title: "Vastaamatta jääneet kysymykset", text: "Kysymykset, joihin sisällöstä ei löytynyt vastausta." },
  },
  usage: "Avustajan vastaukset",

  overview: {
    description: "Avustajan tila ja käyttö. Sisältöä ja asetuksia ylläpidetään oman tekoälyagentin kautta.",
    status: "Tila",
    model: "Kielimalli",
    modelNone: "Avainta ei ole asetettu. Kävijät näkevät yhteystiedot vastauksen sijaan.",
    modelPreview: "Esikatselutila: vastaukset ovat sisällön otteita ilman kielimallia.",
    modelPreviewName: "Esikatselu, ei kielimallia",
    modelMissing: "Avain puuttuu",
    live: "Käytössä oleva versio",
    version: (id, at) => `Versio ${id}, julkaistu ${at}`,
    unpublished: (id) => `Versio ${id}`,
    draftLabel: "Luonnos",
    draft: (id) => `Versio ${id} on kesken`,
    noDraft: "Ei luonnosta",
    contentLabel: "Sisältö",
    content: (documents, pages) => `${documents} dokumenttia, ${pages} sivua sivustolta`,
    pagesFailed: (n) => (n === 1 ? "Yhden sivun haku epäonnistui. Avustaja käyttää sen aiempaa sisältöä." : `${n} sivun haku epäonnistui. Avustaja käyttää niiden aiempaa sisältöä.`),
    month: "Tämä kuukausi",
    last30: "Viimeiset 30 päivää",
    conversations: "Keskusteluja",
    answers: "Vastauksia",
    answered: "Vastattu sisällöstä",
    unanswered: "Vastaamatta jääneitä",
    contacts: "Yhteydenottoja",
    clicks: "Painikkeiden klikkauksia",
    speed: "Vastauksen alku, mediaani",
    speedValue: (ms) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`,
    notYet: "Ei vielä",
    openNow: (n) => `Avoinna nyt: ${n}`,
    cost: "Kustannus",
    monthAnswers: (n, max) => (max > 0 ? `${n} / ${max} vastausta` : `${n} vastausta`),
    limitReached: "Käyttöraja on täynnä. Kävijät näkevät yhteystiedot vastauksen sijaan.",
    agentTitle: "Ylläpito tekoälyagentilla",
    agentText: "Sisältö, asetukset, testit ja julkaisu tehdään oman agentin kautta. Pääkäyttäjä yhdistää agentin hallintapaneelin Agentit-sivulla.",
  },
  unanswered: {
    description: "Kysymykset, joihin avustajan sisällöstä ei löytynyt vastausta. Lisää puuttuva tieto sisältöön ja merkitse kysymys käsitellyksi.",
    question: "Kysymys",
    asked: "Kysytty",
    resolve: "Merkitse käsitellyksi",
    resolved: "Käsitelty",
    empty: { title: "Ei vastaamatta jääneitä kysymyksiä", text: "Kun avustaja ei löydä vastausta sisällöstä, kysymys näkyy täällä." },
    openOnly: "Avoimet",
    all: "Kaikki",
  },
  conversations: {
    title: "Keskustelu",
    description: "Kävijöiden keskustelut avustajan kanssa. Keskustelut poistetaan säilytysajan jälkeen.",
    firstQuestion: "Ensimmäinen kysymys",
    started: "Alkoi",
    page: "Sivu",
    messages: "Viestejä",
    language: "Kieli",
    open: "Avaa",
    empty: { title: "Ei keskusteluja", text: "Kävijöiden keskustelut näkyvät täällä." },
    back: "Keskustelut",
    visitor: "Kävijä",
    assistant: "Avustaja",
    sources: "Lähteet",
    notFound: "Keskustelua ei löydy.",
    outcome: { answered: "Vastattu", unanswered: "Ei vastausta", declined: "Aiheen ulkopuolella", handoff: "Ohjattu henkilölle", fallback: "Varaviesti" },
  },
  contacts: {
    description: "Viestit, jotka kävijät jättivät henkilökunnalle avustajan kautta.",
    from: "Lähettäjä",
    message: "Viesti",
    received: "Saapunut",
    handle: "Merkitse käsitellyksi",
    handled: "Käsitelty",
    isNew: "Uusi",
    empty: { title: "Ei yhteydenottoja", text: "Kävijöiden jättämät viestit näkyvät täällä." },
    conversation: "Keskustelu",
  },
  install: {
    description: "Avustaja lisätään sivustolle yhdellä koodirivillä.",
    snippetTitle: "Koodi sivustolle",
    snippetText: "Lisää rivi sivuston pohjaan ennen </body>-tagia. Avustaja näkyy jokaisella sivulla, jolla rivi on.",
    sitesTitle: "Sallitut sivustot",
    sitesText: "Avustaja vastaa vain näiltä sivustoilta tuleviin kysymyksiin, ja sivuston sisältö luetaan vain niiltä.",
    sitesNone: "Yhtään sivustoa ei ole sallittu",
    sitesHelp: "Sallitut sivustot asetetaan Kotisivukamun hallinnassa.",
    allowed: "Sallittu",
    previewTitle: "Esikatselu",
    previewText: "Kokeile avustajaa ennen julkaisua. Esikatselu käyttää luonnosta, jos sellainen on kesken.",
    previewOpen: "Avaa esikatselu",
    previewDraft: "Esikatselussa on luonnos",
    previewLive: "Esikatselussa on käytössä oleva versio",
  },
  previewPage: { title: "Avustajan esikatselu", text: "Avustaja on sivun alakulmassa. Esikatselun keskustelut eivät näy tilastoissa." },
  content: {
    description: "Avustaja vastaa vain tästä sisällöstä. Sisältöä muutetaan tekoälyagentin kautta, ei tällä sivulla.",
    live: (n) => `Julkaistu versio ${n}: tämän kävijät saavat.`,
    draft: (n) => `Luonnos ${n}: ei vielä kävijöiden käytössä.`,
    showDraft: "Näytä luonnos",
    showLive: "Näytä julkaistu versio",
    documents: "Dokumentit",
    documentsEmpty: "Dokumentteja ei ole vielä.",
    pages: "Sivustolta luetut sivut",
    pagesEmpty: "Sivustolta ei ole luettu sivuja.",
    source: "Lähde",
    updated: "Päivitetty",
    fetched: "Luettu",
    expired: (day) => `Vanhentunut ${day}, ei käytössä`,
    until: (day) => `Voimassa ${day} asti`,
    failed: "Viimeisin luku epäonnistui, käytössä on aiempi teksti",
    rules: "Ohjeet kielimallille",
    rulesText: "Nämä ohjeet kielimalli saa jokaisen kysymyksen mukana. Ohjeet ovat englanniksi, koska malli noudattaa niitä siten tarkimmin.",
    showText: "Näytä teksti",
    hideText: "Piilota teksti",
  },
  answerNotes: { searches: "Haut", nothing: "ei tuloksia", good: "Kävijä: auttoi", bad: "Kävijä: ei auttanut", ok: "Tarkistettu: kunnossa", poor: "Tarkistettu: heikko" },
};

const EN: AssistantTexts = {
  intro: "An AI assistant for the website. It answers visitors' questions from the business's own content.",
  front: {
    title: "Assistant",
    lead: "An AI assistant that answers questions from the business's own information.",
    open: "Open the chat",
    where: "The chat opens in the corner of the page.",
    howTitle: "How it works",
    ask: "Ask in your own words. The assistant finds the answer in the business's pages and guides and shows where it came from.",
    missing: "If the information is not there, the assistant says so and tells you how to reach the staff.",
    ai: "The answers are written by AI. Check anything important.",
    privacy: "Privacy",
  },

  fixed: {
    unavailable: "The assistant is not available right now. Please contact us directly.",
    wrongLanguage: "Sorry, I cannot answer this right now. Try asking in another way, or contact us directly.",
    noAnswer: "I do not have information about this. Please contact our staff and they will help.",
  },
  pending: { gone: "The confirmation has expired or was already used. Ask for the change again.", cancelled: "Nothing was changed.", failed: "The change could not be made. Please contact us directly." },
  deleteNote: "The conversations you had with the assistant while signed in are deleted.",
  errors: {
    empty: "Write a question.",
    tooLong: (max) => `The message is too long. At most ${max} characters.`,
    full: "This chat is full. Start a new chat.",
    busy: "The previous answer is still being written. Wait a moment and ask again.",
    site: "The assistant works only on the business's own pages.",
    email: "Give an email address we can answer to.",
    message: (max) => `Write a message of at most ${max} characters.`,
    noContact: "Leaving a message is not in use.",
    preview: "The preview needs a sign-in to the admin area.",
    signIn: "Sign in first.",
  },

  contactMail: (site) => ({
    subject: `New message through the assistant: ${site}`,
    intro: "A visitor left a message through the site's assistant:",
    from: "From",
    page: "Page",
    reply: "You can answer by replying to this message.",
    open: "All messages:",
  }),
  report: (site, n) => ({
    subject: n === 0 ? `The assistant's week: ${site}` : n === 1 ? `The assistant could not answer one question: ${site}` : `The assistant could not answer ${n} questions: ${site}`,
    intro: "The assistant's content had no answer to these questions last week:",
    none: "No question went unanswered last week.",
    failed: "These pages could not be read, so the assistant uses their earlier content:",
    contacts: (m) => (m === 1 ? "One contact request is waiting." : `${m} contact requests are waiting.`),
    open: "Open the assistant's admin area:",
  }),

  role: { label: "Assistant manager", description: "Sees the conversations, unanswered questions and contact requests, and previews the assistant." },
  places: {
    overview: { title: "Assistant", text: "Status, use and cost" },
    unanswered: { title: "Unanswered", text: "Questions the content had no answer to" },
    conversations: { title: "Conversations", text: "What visitors have asked" },
    contacts: { title: "Contact requests", text: "Messages visitors left for the staff" },
    content: { title: "Content", text: "Everything the assistant answers from: documents, site pages and instructions" },
    install: { title: "Install and preview", text: "The code for the site, and a try of the draft" },
  },
  setup: {
    key: { title: "Add the model's key", text: "Add the secret ASSISTANT_LLM_KEY in the Kotisivukamu dashboard: your own OpenAI key or Kamu's key." },
    content: { title: "Add content", text: "Connect your own AI agent and ask it to add the prices, the frequent questions and the site's pages." },
    sites: { title: "Allow your site", text: "The assistant works only on allowed sites." },
    embed: { title: "Put the assistant on the site", text: "One line of code in the site's template." },
  },
  audit: {
    "assistant.draft_start": "started a draft of the assistant",
    "assistant.draft_discard": "discarded the assistant's draft",
    "assistant.config_update": "changed the assistant's settings",
    "assistant.document_put": "saved a document of the assistant",
    "assistant.document_delete": "deleted a document of the assistant",
    "assistant.publish": "published the assistant's draft",
    "assistant.rollback": "went back to an earlier version of the assistant",
    "assistant.refresh": "refreshed the site's content for the assistant",
    "assistant.test_put": "saved a test question of the assistant",
    "assistant.test_delete": "deleted a test question of the assistant",
    "assistant.tests_run": "ran the assistant's tests",
    "assistant.ask": "asked the assistant",
    "assistant.unanswered_resolve": "marked a question handled",
    "assistant.contact_handle": "marked a contact request handled",
  },
  exports: {
    conversations: { title: "The assistant's conversations", text: "Visitors' questions and the assistant's answers." },
    contacts: { title: "The assistant's contact requests", text: "Messages visitors left for the staff." },
    unanswered: { title: "Unanswered questions", text: "Questions the content had no answer to." },
  },
  usage: "Assistant answers",

  overview: {
    description: "The assistant's status and use. Its content and settings are kept by your own AI agent.",
    status: "Status",
    model: "Language model",
    modelNone: "No key is set. Visitors see the contact details instead of an answer.",
    modelPreview: "Preview mode: answers are passages of the content, without a language model.",
    modelPreviewName: "Preview, no language model",
    modelMissing: "Key missing",
    live: "Live version",
    version: (id, at) => `Version ${id}, published ${at}`,
    unpublished: (id) => `Version ${id}`,
    draftLabel: "Draft",
    draft: (id) => `Version ${id} is in progress`,
    noDraft: "No draft",
    contentLabel: "Content",
    content: (documents, pages) => `${documents} documents, ${pages} pages of the site`,
    pagesFailed: (n) => (n === 1 ? "One page could not be read. The assistant uses its earlier content." : `${n} pages could not be read. The assistant uses their earlier content.`),
    month: "This month",
    last30: "Last 30 days",
    conversations: "Conversations",
    answers: "Answers",
    answered: "Answered from content",
    unanswered: "Unanswered",
    contacts: "Contact requests",
    clicks: "Button clicks",
    speed: "Start of the answer, median",
    speedValue: (ms) => `${(ms / 1000).toFixed(1)} s`,
    notYet: "Not yet",
    openNow: (n) => `Open now: ${n}`,
    cost: "Cost",
    monthAnswers: (n, max) => (max > 0 ? `${n} / ${max} answers` : `${n} answers`),
    limitReached: "A usage limit is reached. Visitors see the contact details instead of an answer.",
    agentTitle: "Kept by an AI agent",
    agentText: "Content, settings, tests and publishing go through your own agent. A superadmin connects the agent on the control panel's Agents page.",
  },
  unanswered: {
    description: "Questions the assistant's content had no answer to. Add what is missing to the content and mark the question handled.",
    question: "Question",
    asked: "Asked",
    resolve: "Mark handled",
    resolved: "Handled",
    empty: { title: "No unanswered questions", text: "When the assistant finds no answer in the content, the question shows here." },
    openOnly: "Open",
    all: "All",
  },
  conversations: {
    title: "Conversation",
    description: "Visitors' conversations with the assistant. They are deleted after the retention period.",
    firstQuestion: "First question",
    started: "Started",
    page: "Page",
    messages: "Messages",
    language: "Language",
    open: "Open",
    empty: { title: "No conversations", text: "Visitors' conversations show here." },
    back: "Conversations",
    visitor: "Visitor",
    assistant: "Assistant",
    sources: "Sources",
    notFound: "No such conversation.",
    outcome: { answered: "Answered", unanswered: "No answer", declined: "Off topic", handoff: "Sent to a person", fallback: "Fixed text" },
  },
  contacts: {
    description: "Messages visitors left for the staff through the assistant.",
    from: "From",
    message: "Message",
    received: "Received",
    handle: "Mark handled",
    handled: "Handled",
    isNew: "New",
    empty: { title: "No contact requests", text: "Messages visitors leave show here." },
    conversation: "Conversation",
  },
  install: {
    description: "The assistant goes on the site with one line of code.",
    snippetTitle: "The code for the site",
    snippetText: "Add the line to the site's template before the </body> tag. The assistant shows on every page that has it.",
    sitesTitle: "Allowed sites",
    sitesText: "The assistant answers only questions from these sites, and reads the site's content only from them.",
    sitesNone: "No site is allowed",
    sitesHelp: "The allowed sites are set in the Kotisivukamu dashboard.",
    allowed: "Allowed",
    previewTitle: "Preview",
    previewText: "Try the assistant before publishing. The preview uses the draft when one is in progress.",
    previewOpen: "Open the preview",
    previewDraft: "The preview shows the draft",
    previewLive: "The preview shows the live version",
  },
  previewPage: { title: "Assistant preview", text: "The assistant is in the corner of the page. Preview conversations are left out of the figures." },
  content: {
    description: "The assistant answers only from this content. It is changed through an AI agent, not on this page.",
    live: (n) => `Published version ${n}: what visitors get.`,
    draft: (n) => `Draft ${n}: not yet in use for visitors.`,
    showDraft: "Show the draft",
    showLive: "Show the published version",
    documents: "Documents",
    documentsEmpty: "There are no documents yet.",
    pages: "Pages read from the site",
    pagesEmpty: "No pages have been read from the site.",
    source: "Source",
    updated: "Updated",
    fetched: "Read",
    expired: (day) => `Expired ${day}, not in use`,
    until: (day) => `Valid until ${day}`,
    failed: "The last read failed; the earlier text is in use",
    rules: "Instructions to the language model",
    rulesText: "The language model gets these instructions with every question.",
    showText: "Show the text",
    hideText: "Hide the text",
  },
  answerNotes: { searches: "Searches", nothing: "no results", good: "Visitor: helped", bad: "Visitor: did not help", ok: "Reviewed: ok", poor: "Reviewed: poor" },
};

const SV: AssistantTexts = {
  intro: "En AI-assistent för webbplatsen. Den svarar på besökarnas frågor utifrån företagets eget innehåll.",
  front: {
    title: "Assistent",
    lead: "En AI-assistent som svarar på frågor utifrån företagets egen information.",
    open: "Öppna chatten",
    where: "Chatten öppnas i sidans hörn.",
    howTitle: "Så fungerar det",
    ask: "Fråga med egna ord. Assistenten hittar svaret på företagets sidor och i dess anvisningar och visar varifrån uppgiften kommer.",
    missing: "Om uppgiften saknas säger assistenten det och berättar hur du når personalen.",
    ai: "Svaren skrivs av AI. Kontrollera viktiga uppgifter.",
    privacy: "Dataskydd",
  },

  fixed: {
    unavailable: "Assistenten är inte tillgänglig just nu. Kontakta oss direkt.",
    wrongLanguage: "Tyvärr kan jag inte svara på det här just nu. Försök fråga på ett annat sätt eller kontakta oss direkt.",
    noAnswer: "Jag har ingen information om det här. Kontakta vår personal så hjälper de dig.",
  },
  pending: { gone: "Bekräftelsen har gått ut eller redan använts. Be om ändringen på nytt.", cancelled: "Ingenting ändrades.", failed: "Ändringen kunde inte göras. Kontakta oss direkt." },
  deleteNote: "De samtal du fört med assistenten som inloggad tas bort.",
  errors: {
    empty: "Skriv en fråga.",
    tooLong: (max) => `Meddelandet är för långt. Högst ${max} tecken.`,
    full: "Chatten är full. Börja en ny chatt.",
    busy: "Det förra svaret skrivs fortfarande. Vänta en stund och fråga igen.",
    site: "Assistenten fungerar bara på företagets egna sidor.",
    email: "Ange en e-postadress som vi kan svara till.",
    message: (max) => `Skriv ett meddelande på högst ${max} tecken.`,
    noContact: "Det går inte att lämna ett meddelande.",
    preview: "Förhandsvisningen kräver inloggning i administrationen.",
    signIn: "Logga in först.",
  },

  contactMail: (site) => ({
    subject: `Nytt meddelande via assistenten: ${site}`,
    intro: "En besökare lämnade ett meddelande via webbplatsens assistent:",
    from: "Från",
    page: "Sida",
    reply: "Du kan svara direkt på det här meddelandet.",
    open: "Alla meddelanden:",
  }),
  report: (site, n) => ({
    subject: n === 0 ? `Assistentens vecka: ${site}` : n === 1 ? `Assistenten kunde inte svara på en fråga: ${site}` : `Assistenten kunde inte svara på ${n} frågor: ${site}`,
    intro: "Assistentens innehåll hade inget svar på de här frågorna förra veckan:",
    none: "Ingen fråga blev obesvarad förra veckan.",
    failed: "De här sidorna kunde inte läsas, så assistenten använder deras tidigare innehåll:",
    contacts: (m) => (m === 1 ? "En kontaktförfrågan väntar." : `${m} kontaktförfrågningar väntar.`),
    open: "Öppna assistentens administration:",
  }),

  role: { label: "Assistentens administratör", description: "Ser samtalen, obesvarade frågor och kontaktförfrågningar och förhandsvisar assistenten." },
  places: {
    overview: { title: "Assistent", text: "Status, användning och kostnad" },
    unanswered: { title: "Obesvarade", text: "Frågor som innehållet inte hade svar på" },
    conversations: { title: "Samtal", text: "Vad besökarna har frågat" },
    contacts: { title: "Kontaktförfrågningar", text: "Meddelanden som besökare lämnade till personalen" },
    content: { title: "Innehåll", text: "Allt som assistenten svarar utifrån: dokument, webbplatsens sidor och instruktioner" },
    install: { title: "Installation och förhandsvisning", text: "Koden för webbplatsen och test av utkastet" },
  },
  setup: {
    key: { title: "Lägg till språkmodellens nyckel", text: "Lägg till hemligheten ASSISTANT_LLM_KEY i Kotisivukamus instrumentpanel: din egen OpenAI-nyckel eller Kamus nyckel." },
    content: { title: "Lägg till innehåll", text: "Anslut din egen AI-agent och be den lägga till priser, vanliga frågor och webbplatsens sidor." },
    sites: { title: "Tillåt din webbplats", text: "Assistenten fungerar bara på tillåtna webbplatser." },
    embed: { title: "Lägg assistenten på webbplatsen", text: "En rad kod i webbplatsens mall." },
  },
  audit: {
    "assistant.draft_start": "påbörjade ett utkast av assistenten",
    "assistant.draft_discard": "förkastade assistentens utkast",
    "assistant.config_update": "ändrade assistentens inställningar",
    "assistant.document_put": "sparade ett dokument för assistenten",
    "assistant.document_delete": "tog bort ett dokument för assistenten",
    "assistant.publish": "publicerade assistentens utkast",
    "assistant.rollback": "återgick till en tidigare version av assistenten",
    "assistant.refresh": "uppdaterade webbplatsens innehåll för assistenten",
    "assistant.test_put": "sparade en testfråga för assistenten",
    "assistant.test_delete": "tog bort en testfråga för assistenten",
    "assistant.tests_run": "körde assistentens tester",
    "assistant.ask": "frågade assistenten",
    "assistant.unanswered_resolve": "markerade en fråga som hanterad",
    "assistant.contact_handle": "markerade en kontaktförfrågan som hanterad",
  },
  exports: {
    conversations: { title: "Assistentens samtal", text: "Besökarnas frågor och assistentens svar." },
    contacts: { title: "Assistentens kontaktförfrågningar", text: "Meddelanden som besökare lämnade till personalen." },
    unanswered: { title: "Obesvarade frågor", text: "Frågor som innehållet inte hade svar på." },
  },
  usage: "Assistentens svar",

  overview: {
    description: "Assistentens status och användning. Innehåll och inställningar sköts av din egen AI-agent.",
    status: "Status",
    model: "Språkmodell",
    modelNone: "Ingen nyckel är inställd. Besökarna ser kontaktuppgifterna i stället för ett svar.",
    modelPreview: "Förhandsläge: svaren är utdrag ur innehållet, utan språkmodell.",
    modelPreviewName: "Förhandsvisning, ingen språkmodell",
    modelMissing: "Nyckel saknas",
    live: "Version i bruk",
    version: (id, at) => `Version ${id}, publicerad ${at}`,
    unpublished: (id) => `Version ${id}`,
    draftLabel: "Utkast",
    draft: (id) => `Version ${id} pågår`,
    noDraft: "Inget utkast",
    contentLabel: "Innehåll",
    content: (documents, pages) => `${documents} dokument, ${pages} sidor från webbplatsen`,
    pagesFailed: (n) => (n === 1 ? "En sida kunde inte läsas. Assistenten använder dess tidigare innehåll." : `${n} sidor kunde inte läsas. Assistenten använder deras tidigare innehåll.`),
    month: "Den här månaden",
    last30: "Senaste 30 dagarna",
    conversations: "Samtal",
    answers: "Svar",
    answered: "Besvarade ur innehållet",
    unanswered: "Obesvarade",
    contacts: "Kontaktförfrågningar",
    clicks: "Knappklick",
    speed: "Svarets början, median",
    speedValue: (ms) => `${(ms / 1000).toFixed(1).replace(".", ",")} s`,
    notYet: "Inte än",
    openNow: (n) => `Öppna nu: ${n}`,
    cost: "Kostnad",
    monthAnswers: (n, max) => (max > 0 ? `${n} / ${max} svar` : `${n} svar`),
    limitReached: "En användningsgräns är nådd. Besökarna ser kontaktuppgifterna i stället för ett svar.",
    agentTitle: "Sköts av en AI-agent",
    agentText: "Innehåll, inställningar, tester och publicering går via din egen agent. En huvudanvändare ansluter agenten på kontrollpanelens sida Agenter.",
  },
  unanswered: {
    description: "Frågor som assistentens innehåll inte hade svar på. Lägg till det som saknas i innehållet och markera frågan som hanterad.",
    question: "Fråga",
    asked: "Ställd",
    resolve: "Markera som hanterad",
    resolved: "Hanterad",
    empty: { title: "Inga obesvarade frågor", text: "När assistenten inte hittar ett svar i innehållet visas frågan här." },
    openOnly: "Öppna",
    all: "Alla",
  },
  conversations: {
    title: "Samtal",
    description: "Besökarnas samtal med assistenten. De tas bort efter lagringstiden.",
    firstQuestion: "Första frågan",
    started: "Började",
    page: "Sida",
    messages: "Meddelanden",
    language: "Språk",
    open: "Öppna",
    empty: { title: "Inga samtal", text: "Besökarnas samtal visas här." },
    back: "Samtal",
    visitor: "Besökare",
    assistant: "Assistent",
    sources: "Källor",
    notFound: "Samtalet finns inte.",
    outcome: { answered: "Besvarad", unanswered: "Inget svar", declined: "Utanför ämnet", handoff: "Hänvisad till en person", fallback: "Fast text" },
  },
  contacts: {
    description: "Meddelanden som besökare lämnade till personalen via assistenten.",
    from: "Från",
    message: "Meddelande",
    received: "Mottaget",
    handle: "Markera som hanterad",
    handled: "Hanterad",
    isNew: "Ny",
    empty: { title: "Inga kontaktförfrågningar", text: "Meddelanden som besökare lämnar visas här." },
    conversation: "Samtal",
  },
  install: {
    description: "Assistenten läggs på webbplatsen med en rad kod.",
    snippetTitle: "Koden för webbplatsen",
    snippetText: "Lägg raden i webbplatsens mall före </body>-taggen. Assistenten visas på varje sida som har den.",
    sitesTitle: "Tillåtna webbplatser",
    sitesText: "Assistenten svarar bara på frågor från de här webbplatserna och läser webbplatsens innehåll bara från dem.",
    sitesNone: "Ingen webbplats är tillåten",
    sitesHelp: "De tillåtna webbplatserna ställs in i Kotisivukamus instrumentpanel.",
    allowed: "Tillåten",
    previewTitle: "Förhandsvisning",
    previewText: "Testa assistenten före publicering. Förhandsvisningen använder utkastet om ett pågår.",
    previewOpen: "Öppna förhandsvisningen",
    previewDraft: "Förhandsvisningen visar utkastet",
    previewLive: "Förhandsvisningen visar versionen som används",
  },
  previewPage: { title: "Förhandsvisning av assistenten", text: "Assistenten finns i sidans hörn. Samtal i förhandsvisningen räknas inte i siffrorna." },
  content: {
    description: "Assistenten svarar bara utifrån det här innehållet. Det ändras via en AI-agent, inte på den här sidan.",
    live: (n) => `Publicerad version ${n}: det här får besökarna.`,
    draft: (n) => `Utkast ${n}: används ännu inte för besökare.`,
    showDraft: "Visa utkastet",
    showLive: "Visa den publicerade versionen",
    documents: "Dokument",
    documentsEmpty: "Det finns inga dokument ännu.",
    pages: "Sidor lästa från webbplatsen",
    pagesEmpty: "Inga sidor har lästs från webbplatsen.",
    source: "Källa",
    updated: "Uppdaterad",
    fetched: "Läst",
    expired: (day) => `Gick ut ${day}, används inte`,
    until: (day) => `Gäller till ${day}`,
    failed: "Den senaste läsningen misslyckades; den tidigare texten används",
    rules: "Instruktioner till språkmodellen",
    rulesText: "Språkmodellen får de här instruktionerna med varje fråga. De är på engelska, eftersom modellen då följer dem mest exakt.",
    showText: "Visa texten",
    hideText: "Dölj texten",
  },
  answerNotes: { searches: "Sökningar", nothing: "inga resultat", good: "Besökare: hjälpte", bad: "Besökare: hjälpte inte", ok: "Granskat: ok", poor: "Granskat: svagt" },
};

export const ASSISTANT_TEXTS = { fi: FI, en: EN, sv: SV } satisfies Dictionary<AssistantTexts>;

export const assistantTexts = (lang: SiteLang): AssistantTexts => ASSISTANT_TEXTS[lang];

export const DEFAULT_INTRO: Record<SiteLang, string> = { fi: FI.intro, en: EN.intro, sv: SV.intro };
