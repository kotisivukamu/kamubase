import type { SiteLang } from "./site.ts";

// What the agent pages say: the approval page (/mcp/approve) and the
// "Agents" cards on the superadmin's account page (/_/account). Agents are
// for superadmins only; end users never see these.

export interface AgentTexts {
  approveTitle: string;
  approveIntro(client: string, site: string): string;
  signedInAs: string;
  app: string;
  agent: string;
  returnsTo: string;
  loopback: string;
  /** The approval's note: whose name changes are made in, how long it lasts, re-approval replaces. */
  accessTitle: string;
  accessText(days: number): string;
  /** The quick choices above the areas. */
  presetLegend: string;
  presetAll: string;
  presetAllHint: string;
  presetRead: string;
  presetReadHint: string;
  presetCustom: string;
  presetCustomHint: string;
  areasTitle: string;
  /** A level's name on the approval page (radio labels). */
  levels: { none: string; read: string; write: string };
  /** A level in the account page's summary: "Kommentit: toimii". */
  levelWords: { none: string; read: string; write: string };
  /** "muut" in "..., muut: ei pääsyä". */
  others: string;
  /** Before the write tools of an area that has read tools too: "Toimii: lisäksi ...". */
  also: string;
  chooseSomething: string;
  neverTitle: string;
  neverText: string;
  approve: string;
  deny: string;
  badRequestTitle: string;
  badRequestText: string;
  frontPage: string;
  cardTitle: string;
  cardText: string;
  connectTitle: string;
  connectText: string;
  connectOther: string;
  colApproved: string;
  colUsed: string;
  colValid: string;
  /** Around the end date: `["", " asti"]` reads "6.3.2027 asti". */
  until: readonly [string, string];
  never: string;
  fullAccess: string;
  viewOnly: string;
  limited: string;
  /** The platform's agent (Kotisivukamu Studio) in the account page's list. */
  platformOff: string;
  platformNote: string;
  platformManage: string;
  colAccess: string;
  revoke: string;
  revokeQuestion: string;
  none: string;
}

const TEXTS: Record<SiteLang, AgentTexts> = {
  fi: {
    approveTitle: "Agentin yhdistäminen",
    approveIntro: (client, site) => `${client} pyytää pääsyä palveluun ${site} pääkäyttäjän tunnuksillasi. Valitse, mitä se saa tehdä.`,
    signedInAs: "Pääkäyttäjä",
    app: "Palvelu",
    agent: "Agentti",
    returnsTo: "Palaa osoitteeseen",
    loopback: "Agentti toimii tällä tietokoneella. Hyväksy vain, jos aloitit yhdistämisen itse juuri nyt.",
    accessTitle: "Agentti toimii sinun nimissäsi",
    accessText: (days) =>
      `Agentti tekee sallituilla alueilla saman kuin sinä hallintapaneelissa. Jokainen muutos kirjataan lokiin sinun nimissäsi. Pääsy on voimassa enintään ${days} päivää, ja voit poistaa sen omalta sivultasi hallintapaneelissa. Uusi hyväksyntä korvaa aiemmat oikeudet.`,
    presetLegend: "Oikeudet",
    presetAll: "Kaikki oikeudet",
    presetAllHint: "Agentti voi katsoa ja muuttaa kaikkea alla olevaa.",
    presetRead: "Vain katselu",
    presetReadHint: "Agentti voi katsoa tietoja mutta ei muuta mitään.",
    presetCustom: "Valitse alueittain",
    presetCustomHint: "Oikeudet alla olevien valintojen mukaan.",
    areasTitle: "Alueet",
    levels: { none: "Ei pääsyä", read: "Katsoo", write: "Toimii" },
    levelWords: { none: "ei pääsyä", read: "katsoo", write: "toimii" },
    others: "muut",
    also: "lisäksi",
    chooseSomething: "Valitse vähintään yksi alue, jolle agentti saa pääsyn.",
    neverTitle: "Agentti ei voi koskaan",
    neverText:
      "hallita pääkäyttäjiä, muuttaa oman tilisi turvallisuutta (salasana, kaksivaiheinen kirjautuminen, istunnot, agentit), vahvistaa sähköpostipalvelinta eikä ladata koko tietokantaa. Ne tehdään hallintapaneelissa.",
    approve: "Hyväksy",
    deny: "Peru",
    badRequestTitle: "Pyyntö ei kelpaa",
    badRequestText: "Yhdistämispyyntö on vanhentunut tai virheellinen. Aloita yhdistäminen uudelleen agentista.",
    frontPage: "Etusivulle",
    cardTitle: "Agentit",
    cardText: "Agentit, joille olet antanut pääsyn tähän palveluun. Agentin muutokset kirjataan lokiin sinun nimissäsi.",
    connectTitle: "Yhdistä agentti",
    connectText: "Lisää tämä osoite agenttiisi. Claude Codessa:",
    connectOther: "Agentti avaa selaimeen hallintapaneelin kirjautumisen. Kirjaudu ja hyväksy.",
    colApproved: "Hyväksytty",
    colUsed: "Käytetty viimeksi",
    colValid: "Voimassa",
    until: ["", " asti"],
    never: "Ei vielä",
    fullAccess: "Kaikki oikeudet",
    viewOnly: "Vain katselu",
    limited: "Rajatut oikeudet",
    platformOff: "Pois käytöstä",
    platformNote: "Kotisivukamu vahvistaa, kuka pääkäyttäjä on, joten erillistä hyväksyntää ei tarvita. Pääsy koskee kaikkia pääkäyttäjiä, ja muutokset kirjataan lokiin sen pääkäyttäjän nimissä, jonka puolesta agentti toimi.",
    platformManage: "Rajaa työkaluja",
    colAccess: "Oikeudet",
    revoke: "Poista pääsy",
    revokeQuestion: "Poistetaanko agentin pääsy? Agentti ei voi enää toimia puolestasi.",
    none: "Et ole yhdistänyt agentteja.",
  },
  en: {
    approveTitle: "Connect an agent",
    approveIntro: (client, site) => `${client} asks for access to ${site} as you, a superadmin. Choose what it may do.`,
    signedInAs: "Superadmin",
    app: "Service",
    agent: "Agent",
    returnsTo: "Returns to",
    loopback: "The agent runs on this computer. Approve only if you started connecting it yourself just now.",
    accessTitle: "The agent acts in your name",
    accessText: (days) =>
      `In the areas you allow, the agent does what you can do in the control panel. Every change is recorded in the audit log in your name. The access lasts at most ${days} days, and you can remove it on your own page in the control panel. A new approval replaces the earlier access.`,
    presetLegend: "Access",
    presetAll: "Everything",
    presetAllHint: "The agent can view and change everything below.",
    presetRead: "View only",
    presetReadHint: "The agent can view data but changes nothing.",
    presetCustom: "Choose by area",
    presetCustomHint: "Access as chosen below.",
    areasTitle: "Areas",
    levels: { none: "No access", read: "View", write: "View and change" },
    levelWords: { none: "no access", read: "view", write: "view and change" },
    others: "others",
    also: "also",
    chooseSomething: "Choose at least one area the agent may access.",
    neverTitle: "An agent can never",
    neverText:
      "manage superadmins, change your own account's security (password, two-step sign-in, sessions, agents), confirm a mail server or download the whole database. These are done in the control panel.",
    approve: "Approve",
    deny: "Cancel",
    badRequestTitle: "This request is not valid",
    badRequestText: "The request to connect has expired or is broken. Start connecting again from the agent.",
    frontPage: "Front page",
    cardTitle: "Agents",
    cardText: "Agents you gave access to this service. An agent's changes are recorded in the audit log in your name.",
    connectTitle: "Connect an agent",
    connectText: "Add this address to your agent. In Claude Code:",
    connectOther: "The agent opens the control panel's sign-in in the browser. Sign in and approve.",
    colApproved: "Approved",
    colUsed: "Last used",
    colValid: "Valid",
    until: ["until ", ""],
    never: "Not yet",
    fullAccess: "Everything",
    viewOnly: "View only",
    limited: "Limited access",
    platformOff: "Turned off",
    platformNote: "Kotisivukamu confirms who the superadmin is, so there is no separate approval. The access is the same for every superadmin, and changes are logged in the name of the superadmin the agent acted for.",
    platformManage: "Limit tools",
    colAccess: "Access",
    revoke: "Remove access",
    revokeQuestion: "Remove the agent's access? It can no longer act for you.",
    none: "You have not connected any agents.",
  },
  sv: {
    approveTitle: "Anslut en agent",
    approveIntro: (client, site) => `${client} ber om åtkomst till ${site} som du, en superadministratör. Välj vad den får göra.`,
    signedInAs: "Superadministratör",
    app: "Tjänst",
    agent: "Agent",
    returnsTo: "Återvänder till",
    loopback: "Agenten körs på den här datorn. Godkänn bara om du själv började ansluta den just nu.",
    accessTitle: "Agenten agerar i ditt namn",
    accessText: (days) =>
      `Inom de områden du tillåter gör agenten det du kan göra i kontrollpanelen. Varje ändring förs in i loggen i ditt namn. Åtkomsten gäller högst ${days} dagar, och du kan ta bort den på din egen sida i kontrollpanelen. Ett nytt godkännande ersätter den tidigare åtkomsten.`,
    presetLegend: "Åtkomst",
    presetAll: "Allt",
    presetAllHint: "Agenten kan visa och ändra allt nedan.",
    presetRead: "Endast visning",
    presetReadHint: "Agenten kan visa uppgifter men ändrar inget.",
    presetCustom: "Välj per område",
    presetCustomHint: "Åtkomst enligt valen nedan.",
    areasTitle: "Områden",
    levels: { none: "Ingen åtkomst", read: "Visa", write: "Visa och ändra" },
    levelWords: { none: "ingen åtkomst", read: "visa", write: "visa och ändra" },
    others: "övriga",
    also: "även",
    chooseSomething: "Välj minst ett område som agenten får åtkomst till.",
    neverTitle: "En agent kan aldrig",
    neverText:
      "hantera superadministratörer, ändra ditt eget kontos säkerhet (lösenord, tvåstegsinloggning, sessioner, agenter), bekräfta en e-postserver eller ladda ner hela databasen. Det görs i kontrollpanelen.",
    approve: "Godkänn",
    deny: "Avbryt",
    badRequestTitle: "Begäran är inte giltig",
    badRequestText: "Begäran om anslutning har gått ut eller är felaktig. Börja ansluta på nytt från agenten.",
    frontPage: "Till startsidan",
    cardTitle: "Agenter",
    cardText: "Agenter som du gett åtkomst till tjänsten. Agentens ändringar förs in i loggen i ditt namn.",
    connectTitle: "Anslut en agent",
    connectText: "Lägg till den här adressen i din agent. I Claude Code:",
    connectOther: "Agenten öppnar kontrollpanelens inloggning i webbläsaren. Logga in och godkänn.",
    colApproved: "Godkänd",
    colUsed: "Senast använd",
    colValid: "Giltig",
    until: ["till ", ""],
    never: "Inte ännu",
    fullAccess: "Allt",
    viewOnly: "Endast visning",
    limited: "Begränsad åtkomst",
    platformOff: "Avstängd",
    platformNote: "Kotisivukamu bekräftar vem superadministratören är, så det behövs inget separat godkännande. Åtkomsten är densamma för alla superadministratörer, och ändringar loggas i namnet på den superadministratör som agenten agerade för.",
    platformManage: "Begränsa verktyg",
    colAccess: "Åtkomst",
    revoke: "Ta bort åtkomsten",
    revokeQuestion: "Ta bort agentens åtkomst? Den kan inte längre agera för dig.",
    none: "Du har inte anslutit några agenter.",
  },
};

export const agentTexts = (lang: SiteLang): AgentTexts => TEXTS[lang];
