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
 * Applies `*.sql` files from each folder in the order given (an app's, then a
 * customer's), within a folder in filename order, each in its own
 * transaction. Files are recorded by bare filename, so names must be unique
 * across folders. An applied file must never change: a different checksum
 * stops the boot, because the database no longer matches what the repo says.
 */
export function runMigrations(db: DatabaseSync, dirs: string | string[]): string[] {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${MIGRATIONS_TABLE} (
       name TEXT PRIMARY KEY,
       checksum TEXT NOT NULL,
       applied_at TEXT NOT NULL DEFAULT (datetime('now'))
     )`,
  );
  const files: { name: string; dir: string }[] = [];
  const folderOf = new Map<string, string>();
  for (const dir of typeof dirs === "string" ? [dirs] : dirs) {
    let names: string[];
    try {
      names = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw err;
    }
    for (const name of names) {
      const other = folderOf.get(name);
      if (other !== undefined) {
        throw new Error(`Migration ${name} is in both ${other} and ${dir}. File names must be unique across migration folders.`);
      }
      folderOf.set(name, dir);
      files.push({ name, dir });
    }
  }
  const seen = db.prepare(`SELECT checksum FROM ${MIGRATIONS_TABLE} WHERE name = ?`);
  const record = db.prepare(`INSERT INTO ${MIGRATIONS_TABLE} (name, checksum) VALUES (?, ?)`);
  const applied: string[] = [];
  for (const { name, dir } of files) {
    const sql = readFileSync(join(dir, name), "utf8");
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

/** Which migration file made each table, and each column added later by ALTER TABLE. */
export type SchemaSources = Map<string, { file: string; columns: Map<string, string> }>;

/**
 * Reads the migration folders once (at boot) for the control plane's "defined
 * in": `CREATE TABLE name` gives a table its file, `ALTER TABLE name ADD
 * [COLUMN] col` a column its own. A rough reading of SQL, for showing where
 * to look, never for deciding anything.
 */
export function schemaSources(dirs: string[]): SchemaSources {
  const out: SchemaSources = new Map();
  const ident = String.raw`["\`\[]?([A-Za-z_][\w]*)["\`\]]?`;
  for (const dir of dirs) {
    let names: string[];
    try {
      names = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      const sql = readFileSync(join(dir, name), "utf8").replace(/--[^\n]*/g, "");
      for (const m of sql.matchAll(new RegExp(String.raw`CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${ident}`, "gi"))) {
        out.set(m[1]!, { file: name, columns: new Map() });
      }
      for (const m of sql.matchAll(new RegExp(String.raw`ALTER\s+TABLE\s+${ident}\s+ADD\s+(?:COLUMN\s+)?${ident}`, "gi"))) {
        out.get(m[1]!)?.columns.set(m[2]!, name);
      }
      for (const m of sql.matchAll(new RegExp(String.raw`ALTER\s+TABLE\s+${ident}\s+RENAME\s+TO\s+${ident}`, "gi"))) {
        const was = out.get(m[1]!);
        if (was) {
          out.delete(m[1]!);
          out.set(m[2]!, was);
        }
      }
      for (const m of sql.matchAll(new RegExp(String.raw`DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${ident}`, "gi"))) out.delete(m[1]!);
    }
  }
  return out;
}
