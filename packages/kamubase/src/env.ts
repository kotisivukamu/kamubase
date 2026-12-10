import { host } from "./host.ts";

/** Environment variables as plain strings. */
export type Env = Readonly<Record<string, string | undefined>>;

/**
 * The environment (the process's on Node, the preview's in the browser). App
 * code reads its own variables through this or `app.env`, never
 * `process.env`, so the same app runs where there is no process.
 */
export function readEnv(): Env {
  return host().env();
}
