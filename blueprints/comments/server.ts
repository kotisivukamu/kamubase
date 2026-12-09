import { createApp } from "@kamubase/core";
import { COMMENTS_INTRO, comments } from "./comments/index.ts";
import { addRoutes } from "./routes.ts";

// The app: one createApp with the blueprints mounted on it (their code is in
// src/<name>/ and is this repo's own), the app's own migrations in
// migrations/app/, and the routes in src/routes.ts. See AGENTS.md.
const app = await createApp({
  appType: "talk",
  defaultIntro: COMMENTS_INTRO,
  blueprints: [comments()],
  migrations: new URL("../migrations/app", import.meta.url),
});
await addRoutes(app);
app.listen();
