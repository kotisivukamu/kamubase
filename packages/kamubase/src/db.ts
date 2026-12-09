import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const MIGRATIONS_TABLE = "_kamubase_migrations";

export function openDatabase(dataDir: string, options: { replicated?: boolean } = {}): DatabaseSync {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(join(dataDir, "app.db"));
  // WAL is what Litestream replicates, and it lets reads run during a write.
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA synchronous = NORMAL");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec("PRAGMA busy_timeout = 5000");
  if (options.replicated) {
    // Under Litestream (the backup add-on) it checkpoints, as its docs ask:
    // https://litestream.io/tips/ ("Disable autocheckpoints"). The size
    // limit gives the volume back the space of a WAL a burst of writes grew,
    // at the first commit after Litestream's checkpoint restarts it.
    db.exec("PRAGMA wal_autocheckpoint = 0");
    db.exec(`PRAGMA journal_size_limit = ${64 * 1024 * 1024}`);
  }
  return db;
}

export interface AppliedMigration {
  name: string;
  applied_at: string;
}

/**
 * A folder of `*.sql` migration files and its label: a blueprint's name
 * (`comments` for migrations/comments/) or, for a folder an app passes
 * itself, the folder's own name (`app` for migrations/app/).
 */
export interface MigrationFolder {
  label: string;
  dir: string;
}

/** A migration folder's label: a folder name (letters, digits, ., - and _). */
export const MIGRATION_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function sqlFiles(dir: string): string[] | null {
  try {
    return readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/**
 * Applies `*.sql` files from each folder in the order given (the blueprints'
 * folders, then the app's own), within a folder in filename order, each in
 * its own transaction. The ledger records each file by its folder's label
 * and name, `comments/001_comments.sql`, so two folders may both have an
 * `001_init.sql`. An applied file must never change: a different checksum
 * stops the boot, because the database no longer matches what the repo says.
 */
export function runMigrations(db: DatabaseSync, folders: MigrationFolder[]): string[] {
  const labels = new Set<string>();
  for (const { label, dir } of folders) {
    if (!MIGRATION_LABEL.test(label)) throw new Error(`Migration folder ${dir}: its label "${label}" must be a folder name of letters, digits, ., - and _.`);
    if (labels.has(label)) throw new Error(`Two migration folders are both labelled "${label}" (${folders.filter((f) => f.label === label).map((f) => f.dir).join(" and ")}). Each folder needs a name of its own.`);
    labels.add(label);
  }
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
       name TEXT PRIMARY KEY,
       checksum TEXT NOT NULL,
       applied_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`,
  );
  const bare = db.prepare(`SELECT name FROM ${MIGRATIONS_TABLE} WHERE instr(name, '/') = 0 LIMIT 1`).get() as { name: string } | undefined;
  if (bare) {
    throw new Error(
      `Migration ${bare.name} was recorded without its folder: this database was made by a kamubase before migration folders (0.2). Start from an empty database.`,
    );
  }
  const files: { name: string; dir: string; file: string }[] = [];
  for (const { label, dir } of folders) {
    for (const file of sqlFiles(dir) ?? []) files.push({ name: `${label}/${file}`, dir, file });
  }
  const seen = db.prepare(`SELECT checksum FROM ${MIGRATIONS_TABLE} WHERE name = ?`);
  const record = db.prepare(`INSERT INTO ${MIGRATIONS_TABLE} (name, checksum) VALUES (?, ?)`);
  const applied: string[] = [];
  for (const { name, dir, file } of files) {
    const sql = readFileSync(join(dir, file), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const row = seen.get(name) as { checksum: string } | undefined;
    if (row) {
      if (row.checksum !== checksum) {
        throw new Error(
          `Migration ${name} was changed after it was applied. Add a new migration file instead of editing an old one.`,
        );
      }
      continue;
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(sql);
      record.run(name, checksum);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${name} failed: ${(err as Error).message}`, { cause: err });
    }
    applied.push(name);
  }
  return applied;
}

export function listMigrations(db: DatabaseSync): AppliedMigration[] {
  // An app with no migration folder never made the table.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(MIGRATIONS_TABLE)) return [];
  return db
    .prepare(`SELECT name, applied_at FROM ${MIGRATIONS_TABLE} ORDER BY name`)
    .all() as unknown as AppliedMigration[];
}

/**
 * The session-signing secret of an instance that was given none. It lives on
 * the volume next to the sessions it signs, so a new instance needs no secret
 * provisioned from outside.
 */
export function volumeAuthSecret(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true });
  const file = join(dataDir, "auth-secret");
  try {
    return readFileSync(file, "utf8").trim();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const secret = randomBytes(48).toString("base64url");
  writeFileSync(file, secret, { mode: 0o600, flag: "wx" });
  return secret;
}

/** Which migration file made each table, and each column added later by ALTER TABLE (`<label>/<file>`). */
export type SchemaSources = Map<string, { file: string; columns: Map<string, string> }>;

const IDENT = String.raw`["\`\[]?([A-Za-z_][\w]*)["\`\]]?`;

/** The tables a migration's SQL creates (a rough reading, comments dropped). */
export function createdTables(sql: string): string[] {
  const text = sql.replace(/--[^\n]*/g, "");
  return [...text.matchAll(new RegExp(String.raw`CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${IDENT}`, "gi"))].map((m) => m[1]!);
}

/**
 * Reads the migration folders once (at boot) for the control plane's "defined
 * in": `CREATE TABLE name` gives a table its file, `ALTER TABLE name ADD
 * [COLUMN] col` a column its own. A rough reading of SQL, for showing where
 * to look and for telling two blueprints that make the same table apart,
 * never for deciding what runs.
 */
export function schemaSources(folders: MigrationFolder[]): SchemaSources {
  const out: SchemaSources = new Map();
  for (const { label, dir } of folders) {
    let names: string[];
    try {
      names = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    } catch {
      continue;
    }
    for (const file of names) {
      const name = `${label}/${file}`;
      const sql = readFileSync(join(dir, file), "utf8").replace(/--[^\n]*/g, "");
      for (const table of createdTables(sql)) out.set(table, { file: name, columns: new Map() });
      for (const m of sql.matchAll(new RegExp(String.raw`ALTER\s+TABLE\s+${IDENT}\s+ADD\s+(?:COLUMN\s+)?${IDENT}`, "gi"))) {
        out.get(m[1]!)?.columns.set(m[2]!, name);
      }
      for (const m of sql.matchAll(new RegExp(String.raw`ALTER\s+TABLE\s+${IDENT}\s+RENAME\s+TO\s+${IDENT}`, "gi"))) {
        const was = out.get(m[1]!);
        if (was) {
          out.delete(m[1]!);
          out.set(m[2]!, was);
        }
      }
      for (const m of sql.matchAll(new RegExp(String.raw`DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${IDENT}`, "gi"))) out.delete(m[1]!);
    }
  }
  return out;
}

/**
 * One line for each table that the migrations of two folders both create
 * (two blueprints with a `settings` table), naming both. Read before
 * anything runs, so such a pair never half-migrates.
 */
export function tableClashes(folders: MigrationFolder[]): string[] {
  const owner = new Map<string, string>();
  const problems: string[] = [];
  for (const { label, dir } of folders) {
    const mine = new Set<string>();
    for (const file of sqlFiles(dir) ?? []) for (const t of createdTables(readFileSync(join(dir, file), "utf8"))) mine.add(t.toLowerCase());
    for (const t of mine) {
      const other = owner.get(t);
      if (other !== undefined) problems.push(`The table ${t} is created by the migrations of both ${other} and ${label}.`);
      else owner.set(t, label);
    }
  }
  return problems;
}
