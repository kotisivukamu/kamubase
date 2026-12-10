import { host } from "./host.ts";
import { joinPath } from "./paths.ts";
import type { SqlResult } from "./sqlbox.ts";

export type { SqlResult } from "./sqlbox.ts";

/** The SQL box's limits. */
export const SQL_MAX_ROWS = 1000;
export const SQL_TIMEOUT_MS = 5000;
export const SQL_MAX_LENGTH = 10_000;
/** The child's V8 heap in MB (Node). */
export const SQL_HEAP_MB = 64;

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
  /** Called with the child's pid once it runs (tests; Node only). */
  onSpawn?(pid: number): void;
}

/**
 * Runs one read-only query on a connection of its own (see sqlbox.ts and
 * the host's `runReadOnlySql`): at most `SQL_MAX_ROWS` rows, answered
 * within `SQL_TIMEOUT_MS`. Resolves only once the query is over, so a
 * caller that runs one query at a time never has two.
 */
export function runReadOnlySql(dataDir: string, sql: string, hiddenTables: Iterable<string>, options: SqlRunOptions = {}): Promise<SqlResult> {
  if (sql.trim() === "") return Promise.resolve({ ok: false, error: "Write a query." });
  if (sql.length > SQL_MAX_LENGTH) return Promise.resolve({ ok: false, error: `At most ${SQL_MAX_LENGTH} characters.` });
  if (extraStatements(sql)) return Promise.resolve({ ok: false, error: "One statement at a time." });
  return host().runReadOnlySql(
    { file: joinPath(dataDir, "app.db"), sql, hidden: [...hiddenTables], maxRows: SQL_MAX_ROWS },
    { timeoutMs: options.timeoutMs ?? SQL_TIMEOUT_MS, onSpawn: options.onSpawn },
  );
}
