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
  fullAccessTitle: string;
  fullAccessText(days: number): string;
  toolsTitle: string;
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
  revoke: string;
  revokeQuestion: string;
  none: string;
}

const TEXTS: Record<SiteLang, AgentTexts> = {
  fi: {
    approveTitle: "Agentin yhdistäminen",
    approveIntro: (client, site) => `${client} pyytää täyttä pääsyä palveluun ${site} pääkäyttäjän tunnuksillasi.`,
    signedInAs: "Pääkäyttäjä",
    app: "Palvelu",
    agent: "Agentti",
    returnsTo: "Palaa osoitteeseen",
    loopback: "Agentti toimii tällä tietokoneella. Hyväksy vain, jos aloitit yhdistämisen itse juuri nyt.",
    fullAccessTitle: "Agentti saa täyden pääsyn",
    fullAccessText: (days) =>
      `Agentti voi lukea ja muuttaa kaikkia palvelun tietoja sekä antaa ja poistaa rooleja, kuten sinä hallintapaneelissa. Jokainen muutos kirjataan lokiin sinun nimissäsi. Pääsy on voimassa enintään ${days} päivää, ja voit poistaa sen omalta sivultasi hallintapaneelissa.`,
    toolsTitle: "Agentin työkalut",
    approve: "Hyväksy",
    deny: "Peru",
    badRequestTitle: "Pyyntö ei kelpaa",
    badRequestText: "Yhdistämispyyntö on vanhentunut tai virheellinen. Aloita yhdistäminen uudelleen agentista.",
    frontPage: "Etusivulle",
    cardTitle: "Agentit",
    cardText: "Agentit, joille olet antanut pääsyn tähän palveluun. Agentilla on täysi pääsy, ja sen muutokset kirjataan lokiin sinun nimissäsi.",
    connectTitle: "Yhdistä agentti",
    connectText: "Lisää tämä osoite agenttiisi. Claude Codessa:",
    connectOther: "Agentti avaa selaimeen hallintapaneelin kirjautumisen. Kirjaudu ja hyväksy.",
    colApproved: "Hyväksytty",
    colUsed: "Käytetty viimeksi",
    colValid: "Voimassa",
    until: ["", " asti"],
    never: "Ei vielä",
    fullAccess: "Täysi pääsy",
    revoke: "Poista pääsy",
    revokeQuestion: "Poistetaanko agentin pääsy? Agentti ei voi enää toimia puolestasi.",
    none: "Et ole yhdistänyt agentteja.",
  },
  en: {
    approveTitle: "Connect an agent",
    approveIntro: (client, site) => `${client} asks for full access to ${site} as you, a superadmin.`,
    signedInAs: "Superadmin",
    app: "Service",
    agent: "Agent",
    returnsTo: "Returns to",
    loopback: "The agent runs on this computer. Approve only if you started connecting it yourself just now.",
    fullAccessTitle: "The agent gets full access",
    fullAccessText: (days) =>
      `The agent can read and change all of the service's data and give and revoke roles, as you can in the control panel. Every change is recorded in the audit log in your name. The access lasts at most ${days} days, and you can remove it on your own page in the control panel.`,
    toolsTitle: "The agent's tools",
    approve: "Approve",
    deny: "Cancel",
    badRequestTitle: "This request is not valid",
    badRequestText: "The request to connect has expired or is broken. Start connecting again from the agent.",
    frontPage: "Front page",
    cardTitle: "Agents",
    cardText: "Agents you gave access to this service. An agent has full access, and its changes are recorded in the audit log in your name.",
    connectTitle: "Connect an agent",
    connectText: "Add this address to your agent. In Claude Code:",
    connectOther: "The agent opens the control panel's sign-in in the browser. Sign in and approve.",
    colApproved: "Approved",
    colUsed: "Last used",
    colValid: "Valid",
    until: ["until ", ""],
    never: "Not yet",
    fullAccess: "Full access",
    revoke: "Remove access",
    revokeQuestion: "Remove the agent's access? It can no longer act for you.",
    none: "You have not connected any agents.",
  },
  sv: {
    approveTitle: "Anslut en agent",
    approveIntro: (client, site) => `${client} ber om full åtkomst till ${site} som du, en superadministratör.`,
    signedInAs: "Superadministratör",
    app: "Tjänst",
    agent: "Agent",
    returnsTo: "Återvänder till",
    loopback: "Agenten körs på den här datorn. Godkänn bara om du själv började ansluta den just nu.",
    fullAccessTitle: "Agenten får full åtkomst",
    fullAccessText: (days) =>
      `Agenten kan läsa och ändra alla tjänstens uppgifter och ge och ta bort roller, så som du kan i kontrollpanelen. Varje ändring förs in i loggen i ditt namn. Åtkomsten gäller högst ${days} dagar, och du kan ta bort den på din egen sida i kontrollpanelen.`,
    toolsTitle: "Agentens verktyg",
    approve: "Godkänn",
    deny: "Avbryt",
    badRequestTitle: "Begäran är inte giltig",
    badRequestText: "Begäran om anslutning har gått ut eller är felaktig. Börja ansluta på nytt från agenten.",
    frontPage: "Till startsidan",
    cardTitle: "Agenter",
    cardText: "Agenter som du gett åtkomst till tjänsten. En agent har full åtkomst, och dess ändringar förs in i loggen i ditt namn.",
    connectTitle: "Anslut en agent",
    connectText: "Lägg till den här adressen i din agent. I Claude Code:",
    connectOther: "Agenten öppnar kontrollpanelens inloggning i webbläsaren. Logga in och godkänn.",
    colApproved: "Godkänd",
    colUsed: "Senast använd",
    colValid: "Giltig",
    until: ["till ", ""],
    never: "Inte ännu",
    fullAccess: "Full åtkomst",
    revoke: "Ta bort åtkomsten",
    revokeQuestion: "Ta bort agentens åtkomst? Den kan inte längre agera för dig.",
    none: "Du har inte anslutit några agenter.",
  },
};

export const agentTexts = (lang: SiteLang): AgentTexts => TEXTS[lang];
