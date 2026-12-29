import { createApp } from "@kamubase/core";
import { ASSISTANT_INTRO, assistant, assistantSignIn, exampleTools } from "./assistant/index.ts";
import { addRoutes } from "./routes.ts";
import { addPublicPages, publicShell } from "./site/index.ts";

// The app: one createApp with the blueprints mounted on it (their code is in
// src/<name>/ and is this repo's own), the app's own migrations in
// migrations/app/, the routes in src/routes.ts, and the public pages in
// src/site/ (front page and sign-in, account, privacy and terms, the header
// and background around them). See AGENTS.md.
const app = await createApp({
  appType: "chat",
  defaultIntro: ASSISTANT_INTRO,
  // Visitors chat without an account. An account (signing in with a code mailed to the address, no
  // passwords) is for a visitor's own records, through the tools below, and for the people who look
  // after the assistant, who get their role from a superadmin.
  auth: assistantSignIn,
  // The app's own tools for signed-in visitors: see src/assistant/visitor.ts and README.md there.
  // exampleTools (src/assistant/example.ts) is the pattern to copy, two tools over made-up bookings.
  // It is on only with the test data (`pnpm dev`, the editor's preview): replace it with your own tools.
  blueprints: [assistant({ tools: (app) => (app.env.KAMUBASE_DEV_SEED ? exampleTools(app) : []) })],
  migrations: new URL("../migrations/app", import.meta.url),
  publicShell,
});
await addRoutes(app);
await addPublicPages(app);
app.listen();
