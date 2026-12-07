import { constants as C, DatabaseSync } from "node:sqlite";

// Runs one query of the control plane's SQL box in its own process, on its
// own connection (sql.ts starts it and kills it at the time limit). Read-only
// is SQLite's, not ours to guess from the text:
//   - the file is opened with SQLITE_OPEN_READONLY, so no statement can write;
//   - an authorizer allows SELECT, reading columns of visible tables and
//     calling the functions in `FUNCTIONS`, and denies everything else:
//     reading a hidden table (`_*`, `sqlite_*`, the auth tables) even
//     through a join, subquery or view, PRAGMA, ATTACH, temp objects,
//     transactions, recursive CTEs, and functions that make big values
//     from small input (randomblob, zeroblob, printf/format, replace,
//     group_concat/string_agg, json_group_*), or are not needed to look;
//   - no string or blob over `MAX_LENGTH` (SQLITE_LIMIT_LENGTH).

interface Job {
  file: string;
  sql: string;
  hidden: string[];
  maxRows: number;
}

/** The largest string or blob a query may make or read (SQLITE_LIMIT_LENGTH). */
const MAX_LENGTH = 1_000_000;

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

const cell = (v: unknown): unknown => (v instanceof Uint8Array ? `<blob ${v.byteLength} bytes>` : typeof v === "bigint" ? v.toString() : v);

process.once("message", (job: Job) => {
  const hidden = new Set(job.hidden);
  const isHidden = (table: string) => hidden.has(table) || table.startsWith("_") || table.startsWith("sqlite_");
  let result: unknown;
  try {
    const db = new DatabaseSync(job.file, { readOnly: true, limits: { length: MAX_LENGTH } });
    db.setAuthorizer((code, arg1, arg2) => {
      if (code === C.SQLITE_SELECT) return C.SQLITE_OK;
      if (code === C.SQLITE_FUNCTION) return arg2 && FUNCTIONS.has(arg2.toLowerCase()) ? C.SQLITE_OK : C.SQLITE_DENY;
      if (code === C.SQLITE_READ) return arg1 && !isHidden(arg1) ? C.SQLITE_OK : C.SQLITE_DENY;
      return C.SQLITE_DENY;
    });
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
    db.close();
    result = { ok: true, columns, rows, truncated, ms: Math.round(performance.now() - started) };
  } catch (err) {
    result = { ok: false, error: (err as Error).message };
  }
  process.send!(result, () => process.exit(0));
});
