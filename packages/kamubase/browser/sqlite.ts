// node:sqlite's DatabaseSync and StatementSync (the part the library and
// Kysely use) over the official SQLite WASM build's synchronous oo1 API.
//
// Where a database lives: a path in the OPFS SyncAccessHandle pool when the
// preview persists (opfs-sahpool: persistent, dedicated worker only), else a
// named in-memory database of SQLite's memdb VFS (`file:/<path>?vfs=memdb`),
// which a second connection (the SQL box's) can open too, unlike
// ":memory:". Neither VFS has shared memory, so `journal_mode = WAL` stays
// what it was; one worker is the only writer anyway.
//
// The class also has `aggregate` and no `createSession`, so Better Auth's
// Kysely adapter takes it as a better-sqlite3-like database (Kysely's
// SqliteDialect: `reader`, `all(paramsArray)`, `run(paramsArray)`), which
// StatementSync also speaks.

// The WASM module's API is wide and loosely typed; it stays `any` here, behind
// the node:sqlite shape the rest of the library sees.
type Sqlite3 = any;

export interface SqliteRuntime {
  sqlite3: Sqlite3;
  /** The opfs-sahpool VFS utility when the preview persists, else null. */
  pool: Sqlite3 | null;
}

let runtime: SqliteRuntime | undefined;

export function setSqliteRuntime(r: SqliteRuntime): void {
  runtime = r;
}

function rt(): SqliteRuntime {
  if (!runtime) throw new Error("kamubase: SQLite WASM is not loaded (boot the browser runtime first)");
  return runtime;
}

const finalizer = new FinalizationRegistry<{ finalize(): void }>((s) => {
  try {
    s.finalize();
  } catch {
    // The database is closed already.
  }
});

function normalizeValue(v: unknown): unknown {
  if (v === undefined) throw new TypeError("Provided value cannot be bound to SQLite parameter");
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.toISOString();
  return v;
}

export class StatementSync {
  #db: DatabaseSync;
  #stmt: Sqlite3;
  #arrays = false;
  #names: string[] = [];
  readonly sourceSQL: string;
  constructor(db: DatabaseSync, stmt: Sqlite3, sql: string) {
    this.#db = db;
    this.#stmt = stmt;
    this.sourceSQL = sql;
    const { capi } = rt().sqlite3;
    for (let i = 1; i <= stmt.parameterCount; i++) this.#names.push(capi.sqlite3_bind_parameter_name(stmt.pointer, i) ?? "");
    finalizer.register(this, stmt);
  }
  /** better-sqlite3's flag that Kysely reads: does the statement return rows. */
  get reader(): boolean {
    return this.#stmt.columnCount > 0;
  }
  setReturnArrays(on: boolean): void {
    this.#arrays = on;
  }
  setReadBigInts(): void {}
  setAllowBareNamedParameters(): void {}
  columns(): { name: string; column: string | null; table: string | null; database: string | null; type: string | null }[] {
    return this.#stmt.getColumnNames([]).map((name: string) => ({ name, column: null, table: null, database: null, type: null }));
  }
  #bind(params: unknown[]): void {
    const s = this.#stmt;
    s.reset(true);
    // Kysely passes one array; node:sqlite takes the values spread, or one object of named values first.
    let args = params.length === 1 && Array.isArray(params[0]) ? (params[0] as unknown[]) : params;
    let named: Record<string, unknown> | null = null;
    if (args.length > 0 && args[0] !== null && typeof args[0] === "object" && !ArrayBuffer.isView(args[0])) {
      named = args[0] as Record<string, unknown>;
      args = args.slice(1);
    }
    let pos = 0;
    this.#names.forEach((name, i) => {
      if (name === "" || name.startsWith("?")) {
        if (pos < args.length) s.bind(i + 1, normalizeValue(args[pos++]));
        return;
      }
      if (!named) return;
      const bare = name.slice(1);
      const v = name in named ? named[name] : named[bare];
      if (v !== undefined) s.bind(i + 1, normalizeValue(v));
    });
  }
  #row(): unknown {
    if (this.#arrays) return this.#stmt.get([]);
    const row: Record<string, unknown> = Object.create(null);
    const names: string[] = this.#stmt.getColumnNames([]);
    const values: unknown[] = this.#stmt.get([]);
    names.forEach((n, i) => (row[n] = values[i]));
    return row;
  }
  run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint } {
    this.#bind(params);
    try {
      while (this.#stmt.step()) {
        // Drained: a write's RETURNING rows are not wanted here.
      }
    } finally {
      this.#stmt.reset();
    }
    const { capi } = rt().sqlite3;
    const p = this.#db.pointer;
    const rowid = capi.sqlite3_last_insert_rowid(p);
    return { changes: capi.sqlite3_changes(p), lastInsertRowid: typeof rowid === "bigint" && rowid <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(rowid) : rowid };
  }
  get(...params: unknown[]): unknown {
    this.#bind(params);
    try {
      return this.#stmt.step() ? this.#row() : undefined;
    } finally {
      this.#stmt.reset();
    }
  }
  all(...params: unknown[]): unknown[] {
    this.#bind(params);
    const out: unknown[] = [];
    try {
      while (this.#stmt.step()) out.push(this.#row());
    } finally {
      this.#stmt.reset();
    }
    return out;
  }
  *iterate(...params: unknown[]): IterableIterator<unknown> {
    this.#bind(params);
    try {
      while (this.#stmt.step()) yield this.#row();
    } finally {
      this.#stmt.reset();
    }
  }
}

/** Open databases by path, for their size (the control plane's figures). */
const open = new Map<string, Set<DatabaseSync>>();

export interface OpenOptions {
  readOnly?: boolean;
  /** SQLITE_LIMIT_LENGTH: the largest string or blob. */
  maxLength?: number;
}

export class DatabaseSync {
  #db: Sqlite3;
  readonly path: string;
  constructor(path: string, options: OpenOptions = {}) {
    const { sqlite3, pool } = rt();
    const flags = options.readOnly ? "r" : "c";
    this.path = path;
    if (path === ":memory:") this.#db = new sqlite3.oo1.DB(":memory:", flags);
    else if (path.startsWith("file:")) this.#db = new sqlite3.oo1.DB(path, flags);
    else if (pool) this.#db = new pool.OpfsSAHPoolDb(path, flags);
    else this.#db = new sqlite3.oo1.DB(`file:${encodeURI(path)}?vfs=memdb`, flags);
    if (options.maxLength !== undefined) sqlite3.capi.sqlite3_limit(this.#db.pointer, sqlite3.capi.SQLITE_LIMIT_LENGTH, options.maxLength);
    let set = open.get(path);
    if (!set) open.set(path, (set = new Set()));
    set.add(this);
  }
  get pointer(): number {
    return this.#db.pointer;
  }
  get isOpen(): boolean {
    return this.#db.isOpen();
  }
  get isTransaction(): boolean {
    return rt().sqlite3.capi.sqlite3_get_autocommit(this.#db.pointer) === 0;
  }
  exec(sql: string): void {
    this.#db.exec(sql);
  }
  prepare(sql: string): StatementSync {
    return new StatementSync(this, this.#db.prepare(sql), sql);
  }
  close(): void {
    open.get(this.path)?.delete(this);
    this.#db.close();
  }
  /** Present so Better Auth's adapter takes this for a SQLite database (see the top); the library never calls it. */
  aggregate(): never {
    throw new Error("aggregate() is not available in the browser runtime");
  }
  function(name: string, fn: (...args: unknown[]) => unknown): void {
    this.#db.createFunction(name, (_ctx: unknown, ...args: unknown[]) => fn(...args));
  }
  /** node:sqlite's authorizer: `(code, arg1, arg2, dbName, trigger) => SQLITE_OK | SQLITE_DENY | SQLITE_IGNORE`. */
  setAuthorizer(fn: ((code: number, arg1: string | null, arg2: string | null, db: string | null, trigger: string | null) => number) | null): void {
    const { capi } = rt().sqlite3;
    const str = (v: unknown) => (typeof v === "string" ? v : null);
    const rc = capi.sqlite3_set_authorizer(
      this.#db.pointer,
      fn ? (_ctx: unknown, code: number, a1: unknown, a2: unknown, a3: unknown, a4: unknown) => fn(code, str(a1), str(a2), str(a3), str(a4)) : 0,
      0,
    );
    if (rc !== 0) throw new Error(`setAuthorizer failed (${rc})`);
  }
  /** Stops a running statement (SQLITE_INTERRUPT) once `stop()` says so, checked every 1000 VM steps. */
  setProgressHandler(stop: (() => boolean) | null): void {
    rt().sqlite3.capi.sqlite3_progress_handler(this.#db.pointer, stop ? 1000 : 0, stop ? () => (stop() ? 1 : 0) : 0, 0);
  }
  /** The database as one SQLite file. */
  serialize(): Uint8Array {
    return rt().sqlite3.capi.sqlite3_js_db_export(this.#db.pointer);
  }
}

/** The size of a database file at `path` while it is open (page count times page size), or 0. */
export function databaseBytes(path: string): number {
  const db = [...(open.get(path) ?? [])].find((d) => d.isOpen);
  if (!db) return 0;
  const row = db.prepare("SELECT page_count * page_size AS n FROM pragma_page_count(), pragma_page_size()").get() as { n: number } | undefined;
  return Number(row?.n ?? 0);
}
