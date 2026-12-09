import type { RoleDefinition } from "./roles.ts";
import type { SiteLang } from "./site.ts";

/**
 * A blueprint: a feature (comments, courses, a newsletter) whose code was
 * copied into the app's repo and is the repo's own from then on. It is
 * mounted on the one app `createApp({ blueprints: [...] })` makes, next to
 * any other blueprint: createApp applies its migrations (recorded as
 * `<name>/<file>`), adds its roles, then calls `install(app)`, where it
 * registers its routes, pages, tool areas and tools, scheduled jobs, rate
 * limits and the rest on the app. Two blueprints that would take the same
 * name (a route, a role, a tool area or tool, a job, a rate limit, an
 * export, a table) stop the start with an error naming both.
 */
export interface Blueprint<API = unknown> {
  /** Its name: lowercase letters, digits and -. Also the folder of its migrations (`migrations/<name>/`) and code (`src/<name>/`). */
  readonly name: string;
  /** Its folder of `*.sql` files, usually `new URL("../../migrations/<name>", import.meta.url)`. Applied before the app's own. */
  readonly migrations?: string | URL;
  /** The roles it uses, added to the app's (`createApp({ roles })`). A role is declared by one blueprint only. */
  readonly roles?: readonly RoleDefinition[];
  /**
   * The languages it has texts in (default: all the library's). An instance
   * whose `KAMUBASE_SITE_LANGS` names another stops at the start, saying so:
   * add the texts (a copy of a dictionary, translated) and the language here.
   */
  readonly langs?: readonly SiteLang[];
  /** Its part of the agents' instructions (English), after the library's and before the app's own. */
  readonly agentInstructions?: string;
  /**
   * Registers everything on the app. Runs once, after every migration
   * folder is applied and before createApp returns. What it returns is the
   * blueprint's API, `app.blueprint(theBlueprint)`.
   */
  install(app: import("./index.ts").App): API | Promise<API>;
}

/** A blueprint's name: also a folder name and the label of its migrations. */
export const BLUEPRINT_NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** Checks a blueprint's shape when it is defined; keeps its API type for `app.blueprint`. */
export function defineBlueprint<API>(blueprint: Blueprint<API>): Blueprint<API> {
  if (typeof blueprint?.name !== "string" || !BLUEPRINT_NAME.test(blueprint.name)) {
    throw new Error(`defineBlueprint: name must be lowercase letters, digits and - (starting with a letter), not ${JSON.stringify(blueprint?.name)}`);
  }
  if (typeof blueprint.install !== "function") throw new Error(`defineBlueprint ${blueprint.name}: install must be a function`);
  return blueprint;
}
