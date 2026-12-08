import type { SiteLang } from "./site.ts";

// What the agent pages say: the approval page (/mcp/approve) and the
// "Agents" card on the person's account page (/profile).

export interface AgentTexts {
  approveTitle: string;
  approveIntro(client: string, site: string): string;
  signedInAs: string;
  app: string;
  agent: string;
  returnsTo: string;
  loopback: string;
  access: string;
  readLabel: string;
  readHint: string;
  writeLabel: string;
  writeHint: string;
  toolsTitle: string;
  noTools: string;
  noRole: string;
  approve: string;
  deny: string;
  unverifiedTitle: string;
  rolesOnlyTitle: string;
  rolesOnlyText: string;
  unverifiedText: string;
  badRequestTitle: string;
  badRequestText: string;
  frontPage: string;
  cardTitle: string;
  cardText: string;
  connectTitle: string;
  connectText: string;
  connectOther: string;
  colAgent: string;
  colAccess: string;
  colApproved: string;
  colUsed: string;
  colValid: string;
  /** Around the end date: `["", " asti"]` reads "6.3.2027 asti". */
  until: readonly [string, string];
  never: string;
  accessRead: string;
  accessWrite: string;
  revoke: string;
  revokeQuestion: string;
  revoked: string;
  none: string;
  scopeRead: string;
  scopeWrite: string;
}

const TEXTS: Record<SiteLang, AgentTexts> = {
  fi: {
    approveTitle: "Agentin yhdistäminen",
    approveIntro: (client, site) => `${client} pyytää pääsyä palveluun ${site} sinun tunnuksillasi.`,
    signedInAs: "Kirjautunut",
    app: "Palvelu",
    agent: "Agentti",
    returnsTo: "Palaa osoitteeseen",
    loopback: "Agentti toimii tällä tietokoneella. Hyväksy vain, jos aloitit yhdistämisen itse juuri nyt.",
    access: "Mitä agentti saa tehdä",
    readLabel: "Vain katsoa",
    readHint: "Agentti näkee saman kuin sinä, mutta ei muuta mitään.",
    writeLabel: "Katsoa ja toimia",
    writeHint: "Agentti voi myös tehdä sen, minkä sinäkin voit tehdä tässä palvelussa.",
    toolsTitle: "Agentin työkalut",
    noTools: "Agentti näkee vain, kuka olet.",
    noRole: "Tililläsi ei ole roolia tässä palvelussa, joten agentilla ei ole vielä mitään tehtävää. Se näkee vain, kuka olet.",
    approve: "Hyväksy",
    deny: "Peru",
    unverifiedTitle: "Vahvista ensin osoitteesi",
    rolesOnlyTitle: "Agentit ovat ylläpitäjille",
    rolesOnlyText: "Tähän palveluun voivat liittää agentin vain ne, joilla on ylläpitorooli.",
    unverifiedText: "Agentin voi yhdistää vain tili, jonka sähköpostiosoite on vahvistettu. Kirjaudu sähköpostiisi lähetetyllä linkillä ja aloita yhdistäminen sitten uudelleen agentista.",
    badRequestTitle: "Pyyntö ei kelpaa",
    badRequestText: "Yhdistämispyyntö on vanhentunut tai virheellinen. Aloita yhdistäminen uudelleen agentista.",
    frontPage: "Etusivulle",
    cardTitle: "Agentit",
    cardText: "Agentit, joille olet antanut pääsyn tähän palveluun. Agentti toimii sinun tunnuksillasi ja roolillasi.",
    connectTitle: "Yhdistä agentti",
    connectText: "Lisää tämä osoite agenttiisi. Claude Codessa:",
    connectOther: "Agentti avaa selaimeen tämän palvelun hyväksyntäsivun. Kirjaudu, valitse mitä agentti saa tehdä ja hyväksy.",
    colAgent: "Agentti",
    colAccess: "Pääsy",
    colApproved: "Hyväksytty",
    colUsed: "Käytetty viimeksi",
    colValid: "Voimassa",
    until: ["", " asti"],
    never: "Ei vielä",
    accessRead: "Katsoo",
    accessWrite: "Katsoo ja toimii",
    revoke: "Poista pääsy",
    revokeQuestion: "Poistetaanko agentin pääsy? Agentti ei voi enää toimia sinun tunnuksillasi.",
    revoked: "Agentin pääsy poistettu.",
    none: "Et ole yhdistänyt agentteja.",
    scopeRead: "Katsoa",
    scopeWrite: "Toimia",
  },
  en: {
    approveTitle: "Connect an agent",
    approveIntro: (client, site) => `${client} asks for access to ${site} as you.`,
    signedInAs: "Signed in as",
    app: "Service",
    agent: "Agent",
    returnsTo: "Returns to",
    loopback: "The agent runs on this computer. Approve only if you started connecting it yourself just now.",
    access: "What the agent may do",
    readLabel: "Look only",
    readHint: "The agent sees what you see, and changes nothing.",
    writeLabel: "Look and act",
    writeHint: "The agent may also do what you can do in this service.",
    toolsTitle: "The agent's tools",
    noTools: "The agent sees only who you are.",
    noRole: "Your account has no role in this service, so there is nothing for an agent to do yet. It sees only who you are.",
    approve: "Approve",
    deny: "Cancel",
    unverifiedTitle: "Confirm your address first",
    rolesOnlyTitle: "Agents are for the people who run this service",
    rolesOnlyText: "Only people with an admin role can connect an agent to this service.",
    unverifiedText: "Only an account whose email address is confirmed can connect an agent. Sign in with a link sent to your email, then start connecting again from the agent.",
    badRequestTitle: "This request is not valid",
    badRequestText: "The request to connect has expired or is broken. Start connecting again from the agent.",
    frontPage: "Front page",
    cardTitle: "Agents",
    cardText: "Agents you gave access to this service. An agent acts as you, with your role.",
    connectTitle: "Connect an agent",
    connectText: "Add this address to your agent. In Claude Code:",
    connectOther: "The agent opens this service's approval page in the browser. Sign in, choose what the agent may do and approve.",
    colAgent: "Agent",
    colAccess: "Access",
    colApproved: "Approved",
    colUsed: "Last used",
    colValid: "Valid",
    until: ["until ", ""],
    never: "Not yet",
    accessRead: "Looks",
    accessWrite: "Looks and acts",
    revoke: "Remove access",
    revokeQuestion: "Remove the agent's access? It can no longer act as you.",
    revoked: "The agent's access was removed.",
    none: "You have not connected any agents.",
    scopeRead: "Look",
    scopeWrite: "Act",
  },
  sv: {
    approveTitle: "Anslut en agent",
    approveIntro: (client, site) => `${client} ber om åtkomst till ${site} som du.`,
    signedInAs: "Inloggad som",
    app: "Tjänst",
    agent: "Agent",
    returnsTo: "Återvänder till",
    loopback: "Agenten körs på den här datorn. Godkänn bara om du själv började ansluta den just nu.",
    access: "Vad agenten får göra",
    readLabel: "Bara titta",
    readHint: "Agenten ser det du ser och ändrar ingenting.",
    writeLabel: "Titta och agera",
    writeHint: "Agenten får också göra det du kan göra i tjänsten.",
    toolsTitle: "Agentens verktyg",
    noTools: "Agenten ser bara vem du är.",
    noRole: "Ditt konto har ingen roll i tjänsten, så en agent har inget att göra ännu. Den ser bara vem du är.",
    approve: "Godkänn",
    deny: "Avbryt",
    unverifiedTitle: "Bekräfta din adress först",
    rolesOnlyTitle: "Agenter är för administratörerna",
    rolesOnlyText: "Bara de som har en administratörsroll kan ansluta en agent till den här tjänsten.",
    unverifiedText: "Bara ett konto med bekräftad e-postadress kan ansluta en agent. Logga in med en länk som skickas till din e-post och börja sedan ansluta på nytt från agenten.",
    badRequestTitle: "Begäran är inte giltig",
    badRequestText: "Begäran om anslutning har gått ut eller är felaktig. Börja ansluta på nytt från agenten.",
    frontPage: "Till startsidan",
    cardTitle: "Agenter",
    cardText: "Agenter som du gett åtkomst till tjänsten. En agent agerar som du, med din roll.",
    connectTitle: "Anslut en agent",
    connectText: "Lägg till den här adressen i din agent. I Claude Code:",
    connectOther: "Agenten öppnar tjänstens godkännandesida i webbläsaren. Logga in, välj vad agenten får göra och godkänn.",
    colAgent: "Agent",
    colAccess: "Åtkomst",
    colApproved: "Godkänd",
    colUsed: "Senast använd",
    colValid: "Giltig",
    until: ["till ", ""],
    never: "Inte ännu",
    accessRead: "Tittar",
    accessWrite: "Tittar och agerar",
    revoke: "Ta bort åtkomsten",
    revokeQuestion: "Ta bort agentens åtkomst? Den kan inte längre agera som du.",
    revoked: "Agentens åtkomst togs bort.",
    none: "Du har inte anslutit några agenter.",
    scopeRead: "Titta",
    scopeWrite: "Agera",
  },
};

export const agentTexts = (lang: SiteLang): AgentTexts => TEXTS[lang];
