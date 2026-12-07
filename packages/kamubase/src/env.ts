/** Environment variables as plain strings. */
export type Env = Readonly<Record<string, string | undefined>>;

/**
 * The process environment. App code reads its own variables through this or
 * `app.env`, never `process.env`, so the same app can later run where there
 * is no process (the in-browser preview).
 */
export function readEnv(): Env {
  return process.env;
}
