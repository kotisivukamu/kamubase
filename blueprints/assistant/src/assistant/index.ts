// The assistant blueprint: an AI assistant for a website. A chat widget the
// site embeds with one script tag, answers from the business's own content
// (documents and pages of its site), and tools through which the owner's
// own agent keeps the content and settings, tests a draft, publishes and
// rolls back. Its code was copied into this repo and is the repo's own:
// change anything. Mounted with `createApp({ blueprints: [assistant()] })`
// in src/server.ts; see README.md here.
import { defineBlueprint, type SiteLang } from "@kamubase/core";
import { ASSISTANT_AGENT_INSTRUCTIONS, ASSISTANT_ROLES, type Assistant, installAssistant } from "./app.ts";
import type { AssistantOptions } from "./service.ts";
import { DEFAULT_INTRO } from "./text.ts";

export { ASSISTANT_LIMITS, ASSISTANT_ROLES, type Assistant, assistantSignIn } from "./app.ts";
export { exampleTools } from "./example.ts";
export { type ChangeTool, type OpenTool, type OpenToolContext, type ReadTool, type Visitor, type VisitorTool, type VisitorToolContext, VisitorToolError } from "./visitor.ts";
export type { AssistantOptions } from "./service.ts";

/** What the front door says when KAMUBASE_SITE_INTRO is unset (`createApp({ defaultIntro })`). */
export const ASSISTANT_INTRO: Record<SiteLang, string> = DEFAULT_INTRO;

export const assistant = (options: AssistantOptions = {}) =>
  defineBlueprint<Assistant>({
    name: "assistant",
    migrations: new URL("../../migrations/assistant", import.meta.url),
    roles: ASSISTANT_ROLES,
    agentInstructions: ASSISTANT_AGENT_INSTRUCTIONS,
    langs: ["fi", "en", "sv"],
    install: (app) => installAssistant(app, options),
  });
