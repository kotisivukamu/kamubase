// The blueprints mounted alone, each on an app made the way the
// server.ts of a repo made from it makes one (blueprints/<name>/server.ts),
// with the test overrides (config, env, a captured mailer, a stubbed fetch).
// The return value is the app with the blueprint's API on it, the shape the
// tests were written against. The LMS also gets the base template's public
// pages and shell (templates/base/src/site), as its repo's server.ts mounts
// them: its student pages are drawn inside that shell.
import { type App, type Config, createApp, type Env, type SendEmailOverride } from "../packages/kamubase/dist/index.js";
import { type Assistant, assistant, ASSISTANT_INTRO, type AssistantOptions, assistantSignIn, exampleTools } from "../blueprints/assistant/src/assistant/index.ts";
import { COMMENTS_INTRO, comments, type Comments, type CommentsOptions } from "../blueprints/comments/src/comments/index.ts";
import { COURSES_INTRO, COURSES_SITE_NAME, type Courses, courses, type CoursesOptions, coursesSignIn } from "../blueprints/courses/src/courses/index.ts";
import { type Newsletter, newsletter, NEWSLETTER_INTRO, type NewsletterOptions } from "../blueprints/newsletter/src/newsletter/index.ts";
import { addPublicPages, publicShell } from "../templates/base/src/site/index.ts";

interface Common {
  config?: Config;
  env?: Env;
  sendEmail?: SendEmailOverride;
  /** The app's own migration folder(s), after the blueprint's. */
  migrations?: string | URL | (string | URL)[];
}

export type Talk = App & Comments;
export type TalkOptions = Common & CommentsOptions;
export type Lms = App & Courses;
export type LmsOptions = Common & CoursesOptions;
export type News = App & Newsletter;
export type NewsOptions = Common & NewsletterOptions & { smtpCa?: string };

export type Chat = App & Assistant;
export type ChatOptions = Common & AssistantOptions;

export async function createChat(options: ChatOptions = {}): Promise<Chat> {
  // As the blueprint's server.ts: sign-in by mailed code, and the example tools with the test data only (or the test's own).
  const bp = assistant({ fetch: options.fetch, tools: options.tools ?? ((app) => (app.env.KAMUBASE_DEV_SEED ? exampleTools(app) : [])) });
  const app = await createApp({ config: options.config, env: options.env, sendEmail: options.sendEmail, auth: assistantSignIn, appType: "chat", defaultIntro: ASSISTANT_INTRO, blueprints: [bp], migrations: options.migrations });
  return Object.assign(app, app.blueprint(bp));
}

export async function createTalk(options: TalkOptions = {}): Promise<Talk> {
  const bp = comments({ notifyEveryMinutes: options.notifyEveryMinutes });
  const app = await createApp({ config: options.config, env: options.env, sendEmail: options.sendEmail, appType: "talk", defaultIntro: COMMENTS_INTRO, blueprints: [bp], migrations: options.migrations });
  return Object.assign(app, app.blueprint(bp));
}

export async function createLms(options: LmsOptions = {}): Promise<Lms> {
  const bp = courses({ fetch: options.fetch, files: options.files });
  const app = await createApp({
    config: options.config,
    env: options.env,
    sendEmail: options.sendEmail,
    appType: "lms",
    site: { name: COURSES_SITE_NAME },
    defaultIntro: COURSES_INTRO,
    auth: coursesSignIn,
    blueprints: [bp],
    migrations: options.migrations,
    publicShell,
  });
  await addPublicPages(app);
  return Object.assign(app, app.blueprint(bp));
}

export async function createNews(options: NewsOptions = {}): Promise<News> {
  const bp = newsletter({ fetch: options.fetch });
  const app = await createApp({
    config: options.config,
    env: options.env,
    sendEmail: options.sendEmail,
    fetch: options.fetch,
    smtpCa: options.smtpCa,
    users: "invite-only",
    appType: "news",
    defaultIntro: NEWSLETTER_INTRO,
    blueprints: [bp],
    migrations: options.migrations,
  });
  return Object.assign(app, app.blueprint(bp));
}
