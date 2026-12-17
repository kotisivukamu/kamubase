import { createApp } from "@kamubase/core";
import { addRoutes } from "./routes.ts";
import { addPublicPages, publicShell } from "./site/index.ts";

// The empty app: user accounts, the control panel at /_/, the superadmins'
// agents at /mcp (the library's tools), and the public pages in src/site/
// (front page and sign-in, account, privacy and terms, the header and
// background around them). Everything else is yours to add, by the rules
// in AGENTS.md: the app's own migrations in migrations/app/, its routes in
// src/routes.ts, and blueprints (features whose code is copied into
// src/<name>/) mounted below.
const app = await createApp({
  appType: "base",
  blueprints: [],
  migrations: new URL("../migrations/app", import.meta.url),
  publicShell,
});
await addRoutes(app);
await addPublicPages(app);
app.listen();
