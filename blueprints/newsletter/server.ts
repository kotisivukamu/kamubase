import { createApp } from "@kamubase/core";
import { NEWSLETTER_INTRO, newsletter } from "./newsletter/index.ts";
import { addRoutes } from "./routes.ts";
import { addPublicPages, publicShell } from "./site/index.ts";

// The app: one createApp with the blueprints mounted on it (their code is in
// src/<name>/ and is this repo's own), the app's own migrations in
// migrations/app/, the routes in src/routes.ts, and the public pages in
// src/site/ (front page and sign-in, account, privacy and terms, the header
// and background around them). See AGENTS.md.
const app = await createApp({
  appType: "news",
  // Subscribers are addresses, not accounts. The only accounts are the
  // editors': no sign-up at all; a superadmin invites an editor by address
  // in the control panel, and the editor signs in by emailed link.
  users: "invite-only",
  defaultIntro: NEWSLETTER_INTRO,
  blueprints: [newsletter()],
  migrations: new URL("../migrations/app", import.meta.url),
  publicShell,
});
await addRoutes(app);
await addPublicPages(app);
app.listen();
