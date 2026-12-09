import { createApp } from "@kamubase/core";
import { NEWSLETTER_INTRO, newsletter } from "./newsletter/index.ts";
import { addRoutes } from "./routes.ts";

// The app: one createApp with the blueprints mounted on it (their code is in
// src/<name>/ and is this repo's own), the app's own migrations in
// migrations/app/, and the routes in src/routes.ts. See AGENTS.md.
const app = await createApp({
  appType: "news",
  // Subscribers are addresses, not accounts. The only accounts are the
  // editors': no sign-up at all; a superadmin invites an editor by address
  // in the control panel, and the editor signs in by emailed link.
  users: "invite-only",
  defaultIntro: NEWSLETTER_INTRO,
  blueprints: [newsletter()],
  migrations: new URL("../migrations/app", import.meta.url),
});
await addRoutes(app);
app.listen();
