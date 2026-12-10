import type { DatabaseSync } from "node:sqlite";

// One query of the control plane's SQL box, on a read-only connection of its
// own (host.runReadOnlySql opens it: a child process on Node, a second
// connection in the browser worker). Read-only is SQLite's, not ours to
// guess from the text:
//   - the file is opened read-only, so no statement can write;
//   - an authorizer allows SELECT, reading columns of visible tables and
//     calling the functions in `FUNCTIONS`, and denies everything else:
//     reading a hidden table (`_*`, `sqlite_*`, the auth tables) even
//     through a join, subquery or view, PRAGMA, ATTACH, temp objects,
//     transactions, recursive CTEs, and functions that make big values
//     from small input (randomblob, zeroblob, printf/format, replace,
//     group_concat/string_agg, json_group_*), or are not needed to look;
//   - no string or blob over `SQL_MAX_VALUE_LENGTH` (SQLITE_LIMIT_LENGTH).

export interface SqlJob {
  /** The database file. */
  file: string;
  sql: string;
  hidden: string[];
  maxRows: number;
}

export type SqlResult =
  | { ok: true; columns: string[]; rows: unknown[][]; truncated: boolean; ms: number }
  | { ok: false; error: string };

/** The largest string or blob a query may make or read (SQLITE_LIMIT_LENGTH). */
export const SQL_MAX_VALUE_LENGTH = 1_000_000;

// SQLite's own numbers (sqlite3.h), the same in every build.
const SQLITE_OK = 0;
const SQLITE_DENY = 1;
const SQLITE_READ = 20;
const SQLITE_SELECT = 21;
const SQLITE_FUNCTION = 31;

/** Functions a query may call: for looking at data, none that builds large values or reaches outside. */
const FUNCTIONS = new Set([
  // core scalar
  "abs", "char", "coalesce", "concat", "concat_ws", "glob", "hex", "ifnull", "iif", "if", "instr", "length", "octet_length", "like",
  "likelihood", "likely", "unlikely", "lower", "upper", "ltrim", "rtrim", "trim", "max", "min", "nullif", "quote", "round", "sign",
  "substr", "substring", "typeof", "unhex", "unicode",
  // date and time
  "date", "time", "datetime", "julianday", "unixepoch", "strftime", "timediff", "current_date", "current_time", "current_timestamp",
  // aggregates
  "avg", "count", "sum", "total",
  // window functions
  "row_number", "rank", "dense_rank", "percent_rank", "cume_dist", "ntile", "lag", "lead", "first_value", "last_value", "nth_value",
  // math
  "ceil", "ceiling", "floor", "mod", "pow", "power", "sqrt", "trunc", "ln", "log", "log10", "log2", "exp", "pi",
  // JSON, reading
  "json", "json_extract", "->", "->>", "json_array_length", "json_type", "json_valid", "json_quote",
]);

/** The authorizer of the SQL box's connection (`db.setAuthorizer`). */
export function sqlBoxAuthorizer(hiddenTables: Iterable<string>): (code: number, arg1: string | null, arg2: string | null) => number {
  const hidden = new Set(hiddenTables);
  const isHidden = (table: string) => hidden.has(table) || table.startsWith("_") || table.startsWith("sqlite_");
  return (code, arg1, arg2) => {
    if (code === SQLITE_SELECT) return SQLITE_OK;
    if (code === SQLITE_FUNCTION) return arg2 && FUNCTIONS.has(arg2.toLowerCase()) ? SQLITE_OK : SQLITE_DENY;
    if (code === SQLITE_READ) return arg1 && !isHidden(arg1) ? SQLITE_OK : SQLITE_DENY;
    return SQLITE_DENY;
  };
}

const cell = (v: unknown): unknown => (v instanceof Uint8Array ? `<blob ${v.byteLength} bytes>` : typeof v === "bigint" ? v.toString() : v);

/**
 * Runs the job on `db`, a read-only connection opened for it with the
 * length limit: installs the authorizer, reads at most `maxRows` rows and
 * closes the connection. Never throws: a failure is the answer.
 */
export function runSqlJob(db: DatabaseSync, job: SqlJob): SqlResult {
  try {
    db.setAuthorizer(sqlBoxAuthorizer(job.hidden));
    const started = performance.now();
    const stmt = db.prepare(job.sql);
    stmt.setReturnArrays(true);
    const columns = stmt.columns().map((c) => c.name);
    const rows: unknown[][] = [];
    let truncated = false;
    for (const row of stmt.iterate() as Iterable<unknown[]>) {
      if (rows.length >= job.maxRows) {
        truncated = true;
        break;
      }
      rows.push(row.map(cell));
    }
    return { ok: true, columns, rows, truncated, ms: Math.round(performance.now() - started) };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  } finally {
    try {
      db.close();
    } catch {
      // Already closed.
    }
  }
}
