// The comments blueprint: comment sections for a website (a widget the site
// embeds, moderators who approve, hide and delete). Its code was copied into
// this repo and is the repo's own: change anything. Mounted with
// `createApp({ blueprints: [comments()] })` in src/server.ts; see README.md
// here for its paths, role and settings.
import { defineBlueprint, type SiteLang } from "@kamubase/core";
import { COMMENTS_AGENT_INSTRUCTIONS, COMMENTS_ROLES, type Comments, type CommentsOptions, installComments } from "./app.ts";
import { DEFAULT_INTRO } from "./text.ts";

export { COMMENTS_ROLES, type Comments, type CommentsOptions, HAS_LINK, TALK_LIMITS } from "./app.ts";

/** What the front door says when KAMUBASE_SITE_INTRO is unset (`createApp({ defaultIntro })`). */
export const COMMENTS_INTRO: Record<SiteLang, string> = DEFAULT_INTRO;

export const comments = (options: CommentsOptions = {}) =>
  defineBlueprint<Comments>({
    name: "comments",
    migrations: new URL("../../migrations/comments", import.meta.url),
    roles: COMMENTS_ROLES,
    agentInstructions: COMMENTS_AGENT_INSTRUCTIONS,
    langs: ["fi", "en", "sv"],
    install: (app) => installComments(app, options),
  });
