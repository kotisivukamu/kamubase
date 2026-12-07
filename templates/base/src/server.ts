import { createApp } from "@kamubase/core";
import { addRoutes } from "./routes.ts";

// The empty app: user accounts, the control panel at /_/, the agents' /mcp
// with whoami, and a front page. Everything else is yours to add, by the
// rules in AGENTS.md (the library's own docs: @kamubase/core's AGENTS.md).
const app = await createApp({
  appType: "base",
  migrations: new URL("../migrations", import.meta.url),
  defaultIntro: {
    fi: "Tämän sivuston taustapalvelu: käyttäjätilit ja hallintapaneeli.",
    en: "The backend of this site: user accounts and a control panel.",
    sv: "Den här webbplatsens bakgrundstjänst: användarkonton och en kontrollpanel.",
  },
});
await addRoutes(app);
app.listen();
