import { fork } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** The SQL box's limits. */
export const SQL_MAX_ROWS = 1000;
export const SQL_TIMEOUT_MS = 5000;
export const SQL_MAX_LENGTH = 10_000;
/** The child's V8 heap in MB. */
export const SQL_HEAP_MB = 64;

export type SqlResult =
  | { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean; ms: number }
  | { ok: false; error: string };

/**
 * Whether the text holds more than one statement. Only the first would run
 * (SQLite compiles one at a time); saying so is clearer than ignoring the rest.
 */
export function extraStatements(sql: string): boolean {
  let i = 0;
  let seenEnd = false;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (ch === "'" || ch === '"' || ch === "`" || ch === "[") {
      const close = ch === "[" ? "]" : ch;
      i = sql.indexOf(close, i + 1);
      if (i < 0) return false;
      i++;
      continue;
    }
    if (sql.startsWith("--", i)) {
      const nl = sql.indexOf("\n", i);
      i = nl < 0 ? sql.length : nl + 1;
      continue;
    }
    if (sql.startsWith("/*", i)) {
      const end = sql.indexOf("*/", i + 2);
      i = end < 0 ? sql.length : end + 2;
      continue;
    }
    if (ch === ";") seenEnd = true;
    else if (seenEnd && !/\s/.test(ch)) return true;
    i++;
  }
  return false;
}

export interface SqlRunOptions {
  /** Default `SQL_TIMEOUT_MS`; tests shorten it. */
  timeoutMs?: number;
  /** Called with the child's pid once it runs (tests). */
  onSpawn?(pid: number): void;
}

/**
 * Runs one read-only query in a child process (see sqlworker.ts): at most
 * `SQL_MAX_ROWS` rows, answered within `SQL_TIMEOUT_MS`. A process, not a
 * worker thread: terminating a thread does not stop SQLite inside a step
 * (a long join kept a core busy for minutes after the answer), while
 * SIGKILL ends the process at once. Resolves only once the child is gone,
 * so a caller that runs one query at a time never has two.
 */
export function runReadOnlySql(dataDir: string, sql: string, hiddenTables: Iterable<string>, options: SqlRunOptions = {}): Promise<SqlResult> {
  if (sql.trim() === "") return Promise.resolve({ ok: false, error: "Write a query." });
  if (sql.length > SQL_MAX_LENGTH) return Promise.resolve({ ok: false, error: `At most ${SQL_MAX_LENGTH} characters.` });
  if (extraStatements(sql)) return Promise.resolve({ ok: false, error: "One statement at a time." });
  const timeoutMs = options.timeoutMs ?? SQL_TIMEOUT_MS;
  return new Promise((resolve) => {
    // No inherited flags (a test runner's) and no environment: the child needs neither, and the secrets stay here.
    // The heap cap fits the smallest machine (256 MB, shared with the app): a
    // query whose rows outgrow it ends the child, not the instance, and is
    // answered "The query stopped."
    const child = fork(fileURLToPath(new URL("./sqlworker.js", import.meta.url)), [], {
      execArgv: [`--max-old-space-size=${SQL_HEAP_MB}`],
      env: {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    if (child.pid !== undefined) options.onSpawn?.(child.pid);
    let answer: SqlResult | null = null;
    const settle = (r: SqlResult) => {
      answer ??= r;
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    };
    const timer = setTimeout(() => settle({ ok: false, error: `The query ran over ${timeoutMs / 1000} seconds and was stopped.` }), timeoutMs);
    child.once("message", (m: SqlResult) => settle(m));
    child.once("error", (err) => settle({ ok: false, error: err.message }));
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(answer ?? { ok: false, error: "The query stopped." });
    });
    child.send({ file: join(dataDir, "app.db"), sql, hidden: [...hiddenTables], maxRows: SQL_MAX_ROWS });
  });
}
