import { createApp } from "@kamubase/core";
import { COURSES_INTRO, COURSES_SITE_NAME, courses, coursesSignIn } from "./courses/index.ts";
import { addRoutes } from "./routes.ts";

// The app: one createApp with the blueprints mounted on it (their code is in
// src/<name>/ and is this repo's own), the app's own migrations in
// migrations/app/, and the routes in src/routes.ts. See AGENTS.md.
const app = await createApp({
  appType: "lms",
  // Name, language, logo and accent come from KAMUBASE_SITE_*; these are the defaults.
  site: { name: COURSES_SITE_NAME },
  defaultIntro: COURSES_INTRO,
  // Students sign in by emailed link only (the link proves the address their orders are matched by).
  auth: coursesSignIn,
  blueprints: [courses()],
  migrations: new URL("../migrations/app", import.meta.url),
});
await addRoutes(app);
app.listen();
