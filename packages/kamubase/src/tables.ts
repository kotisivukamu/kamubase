import type { DatabaseSync } from "node:sqlite";

// The control plane's table browser (/_/data) and its describe API see the
// app's tables only; these are the helpers that decide which.

/**
 * Library tables start with `_` (`_kamubase_roles`, `_kamubase_audit`, ...),
 * which hides them. `authTables` are the tables of the Better Auth setups
 * actually in use, so a plugin's table (two-factor secrets, signing keys) is
 * hidden too, not only the core four.
 */
export function isHidden(table: string, authTables: ReadonlySet<string>): boolean {
  return authTables.has(table) || table.startsWith("_") || table.startsWith("sqlite_");
}

export function quote(identifier: string): string {
  return `"${identifier.replaceAll('"', '""')}"`;
}

export interface TableInfo {
  name: string;
  /** False for WITHOUT ROWID tables: rows cannot be addressed, so they are read-only here. */
  editable: boolean;
  columns: { name: string; type: string; notNull: boolean; primaryKey: boolean }[];
}

export function describeTables(db: DatabaseSync, authTables: ReadonlySet<string>): TableInfo[] {
  const tables = db
    .prepare("SELECT name, wr FROM pragma_table_list WHERE schema = 'main' AND type = 'table' ORDER BY name")
    .all() as { name: string; wr: number }[];
  return tables
    .filter((t) => !isHidden(t.name, authTables))
    .map((t) => ({
      name: t.name,
      editable: t.wr === 0,
      columns: (
        db.prepare("SELECT name, type, \"notnull\" AS nn, pk FROM pragma_table_info(?)").all(t.name) as {
          name: string;
          type: string;
          nn: number;
          pk: number;
        }[]
      ).map((c) => ({ name: c.name, type: c.type, notNull: c.nn === 1, primaryKey: c.pk > 0 })),
    }));
}
