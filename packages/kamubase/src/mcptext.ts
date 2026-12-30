import type { SiteLang } from "./site.ts";

// What the agent pages say: the approval page (/mcp/approve) and the
// control panel's agents page (/_/agents): the connected agents, how to
// connect one, and what an agent can do. Agents are for superadmins only;
// end users never see these.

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
  /** A level in the agents page's summary: "Kommentit: toimii". */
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
  /** Step 1 of the guide: the address, then a line per agent. */
  connectStep1: string;
  connectClaude: string;
  connectChatGpt: string;
  connectClaudeCode: string;
  /** The code box's label for the MCP address. */
  mcpAddress: string;
  /** Step 2: the agent opens the sign-in; the superadmin chooses the access. */
  connectStep2: string;
  connectStep2Text: string;
  connectDays(days: number): string;
  toolsTitle: string;
  toolsText: string;
  /** A tool count after an area's title: "3 työkalua". */
  toolCount(n: number): string;
  /** Before an area's tools that only look, and those that change something. */
  toolsRead: string;
  toolsWrite: string;
  colApproved: string;
  colApprovedBy: string;
  colUsed: string;
  colValid: string;
  /** Around the end date: `["", " asti"]` reads "6.3.2027 asti". */
  until: readonly [string, string];
  never: string;
  fullAccess: string;
  viewOnly: string;
  limited: string;
  /** The platform's agent (Kotisivukamu Studio) in the agents page's list. */
  platformOff: string;
  platformNote: string;
  platformManage: string;
  colAccess: string;
  revoke: string;
  revokeQuestion: string;
  /** Another superadmin's connection: "... ei voi enää toimia pääkäyttäjän x puolesta." */
  revokeQuestionOther(email: string): string;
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
      `Agentti tekee sallituilla alueilla saman kuin sinä hallintapaneelissa. Jokainen muutos kirjataan lokiin sinun nimissäsi. Pääsy on voimassa enintään ${days} päivää, ja voit poistaa sen hallintapaneelin Agentit-sivulla. Uusi hyväksyntä korvaa aiemmat oikeudet.`,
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
    cardTitle: "Yhdistetyt agentit",
    cardText: "Agentit, joille tämän palvelun pääkäyttäjät ovat antaneet pääsyn. Agentin muutokset kirjataan lokiin sen pääkäyttäjän nimissä, joka hyväksyi agentin.",
    connectTitle: "Yhdistä agentti",
    connectStep1: "Lisää tämä osoite agenttiisi.",
    connectClaude: "Claude: lisää asetuksissa mukautettu liitin tällä osoitteella.",
    connectChatGpt: "ChatGPT: ota asetuksissa käyttöön kehittäjätila, lisää liitin tällä osoitteella ja valitse kirjautumistavaksi OAuth.",
    connectClaudeCode: "Claude Code: aja tämä komento päätteessä.",
    mcpAddress: "MCP-osoite",
    connectStep2: "Hyväksy agentti.",
    connectStep2Text: "Agentti avaa selaimeen tämän hallintapaneelin kirjautumisen. Kirjaudu pääkäyttäjänä ja valitse, mitä agentti saa katsoa ja muuttaa.",
    connectDays: (days) => `Yhteys on voimassa enintään ${days} päivää. Sen jälkeen agentti pyytää hyväksyntää uudelleen.`,
    toolsTitle: "Mitä agentti voi tehdä",
    toolsText: "Agentin työkalut alueittain. Hyväksyessäsi valitset jokaiselle alueelle, katsooko agentti vai saako se myös muuttaa.",
    toolCount: (n) => (n === 1 ? "1 työkalu" : `${n} työkalua`),
    toolsRead: "Katsoo",
    toolsWrite: "Muuttaa",
    colApproved: "Hyväksytty",
    colApprovedBy: "Hyväksyjä",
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
    revokeQuestionOther: (email) => `Poistetaanko agentin pääsy? Agentti ei voi enää toimia pääkäyttäjän ${email} puolesta.`,
    none: "Agentteja ei ole yhdistetty.",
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
      `In the areas you allow, the agent does what you can do in the control panel. Every change is recorded in the audit log in your name. The access lasts at most ${days} days, and you can remove it on the control panel's Agents page. A new approval replaces the earlier access.`,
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
    cardTitle: "Connected agents",
    cardText: "Agents the superadmins of this service gave access to it. An agent's changes are recorded in the audit log in the name of the superadmin who approved it.",
    connectTitle: "Connect an agent",
    connectStep1: "Add this address to your agent.",
    connectClaude: "Claude: in Settings, add a custom connector with this address.",
    connectChatGpt: "ChatGPT: in Settings, turn on developer mode, add a connector with this address and choose OAuth as the sign-in method.",
    connectClaudeCode: "Claude Code: run this command in a terminal.",
    mcpAddress: "MCP address",
    connectStep2: "Approve the agent.",
    connectStep2Text: "The agent opens this control panel's sign-in in the browser. Sign in as a superadmin and choose what the agent may look at and change.",
    connectDays: (days) => `A connection lasts at most ${days} days. After that the agent asks for approval again.`,
    toolsTitle: "What an agent can do",
    toolsText: "The agent's tools by area. When you approve an agent, you choose for each area whether it only looks or may also change things.",
    toolCount: (n) => (n === 1 ? "1 tool" : `${n} tools`),
    toolsRead: "Looks",
    toolsWrite: "Changes",
    colApproved: "Approved",
    colApprovedBy: "Approved by",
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
    revokeQuestionOther: (email) => `Remove the agent's access? It can no longer act for the superadmin ${email}.`,
    none: "No agents are connected.",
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
      `Inom de områden du tillåter gör agenten det du kan göra i kontrollpanelen. Varje ändring förs in i loggen i ditt namn. Åtkomsten gäller högst ${days} dagar, och du kan ta bort den på kontrollpanelens sida Agenter. Ett nytt godkännande ersätter den tidigare åtkomsten.`,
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
    cardTitle: "Anslutna agenter",
    cardText: "Agenter som tjänstens superadministratörer gett åtkomst. Agentens ändringar förs in i loggen i namnet på den superadministratör som godkände den.",
    connectTitle: "Anslut en agent",
    connectStep1: "Lägg till den här adressen i din agent.",
    connectClaude: "Claude: lägg till en anpassad anslutning med den här adressen i inställningarna.",
    connectChatGpt: "ChatGPT: slå på utvecklarläget i inställningarna, lägg till en anslutning med den här adressen och välj OAuth som inloggningssätt.",
    connectClaudeCode: "Claude Code: kör det här kommandot i en terminal.",
    mcpAddress: "MCP-adress",
    connectStep2: "Godkänn agenten.",
    connectStep2Text: "Agenten öppnar den här kontrollpanelens inloggning i webbläsaren. Logga in som superadministratör och välj vad agenten får visa och ändra.",
    connectDays: (days) => `En anslutning gäller högst ${days} dagar. Därefter ber agenten om godkännande på nytt.`,
    toolsTitle: "Vad en agent kan göra",
    toolsText: "Agentens verktyg per område. När du godkänner en agent väljer du för varje område om den bara visar eller också får ändra.",
    toolCount: (n) => (n === 1 ? "1 verktyg" : `${n} verktyg`),
    toolsRead: "Visar",
    toolsWrite: "Ändrar",
    colApproved: "Godkänd",
    colApprovedBy: "Godkänd av",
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
    revokeQuestionOther: (email) => `Ta bort agentens åtkomst? Den kan inte längre agera för superadministratören ${email}.`,
    none: "Inga agenter är anslutna.",
  },
};

export const agentTexts = (lang: SiteLang): AgentTexts => TEXTS[lang];
