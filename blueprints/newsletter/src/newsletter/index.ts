// The newsletter blueprint: one organisation's newsletter (double opt-in,
// campaigns written in an email editor, a public unsubscribe page). Its code
// was copied into this repo and is the repo's own: change anything. Mounted
// with `createApp({ blueprints: [newsletter()] })` in src/server.ts; see
// README.md here for its paths, role and settings. The email editor and its
// renderer are prebuilt bundles in vendor/newsletter/.
import { defineBlueprint, type SiteLang } from "@kamubase/core";
import { installNewsletter, NEWSLETTER_AGENT_INSTRUCTIONS, NEWSLETTER_ROLES, type Newsletter, type NewsletterOptions } from "./app.ts";
import { DEFAULT_INTRO, NEWS_LANGS } from "./text.ts";

export { editorCsp, NEWS_LIMITS, NEWSLETTER_ROLES, type Newsletter, type NewsletterOptions, normalizeEmail } from "./app.ts";

/** What the front door says when KAMUBASE_SITE_INTRO is unset (`createApp({ defaultIntro })`). */
export const NEWSLETTER_INTRO: Record<SiteLang, string> = DEFAULT_INTRO;

export const newsletter = (options: NewsletterOptions = {}) =>
  defineBlueprint<Newsletter>({
    name: "newsletter",
    migrations: new URL("../../migrations/newsletter", import.meta.url),
    // Finnish and English: the editors' pages have no Swedish yet (text.ts).
    langs: NEWS_LANGS,
    roles: NEWSLETTER_ROLES,
    agentInstructions: NEWSLETTER_AGENT_INSTRUCTIONS,
    install: (app) => installNewsletter(app, options),
  });
