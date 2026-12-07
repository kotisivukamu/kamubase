import type { DatabaseSync, SQLInputValue } from "node:sqlite";

// One audit trail per instance, `_kamubase_audit`: what superadmins did in
// the control plane, what role-holders did in the app (approve, send,
// enrol), what the platform and the library did on their own. Read in the
// control plane's Audit view.

export const AUDIT_TABLE = "_kamubase_audit";
/** Rows kept; older ones are pruned at each write. */
export const AUDIT_KEEP = 20_000;

/** Who acted: a superadmin, a user (a role-holder, or someone deleting their own account), the platform's owner sync, the library itself. */
export type AuditPool = "superadmin" | "users" | "platform" | "system";

export interface AuditRow {
  id: number;
  at: string;
  pool: AuditPool;
  actor: string;
  action: string;
  target: string | null;
  detail: string | null;
  /** Set when a role-holder acted through an agent (the MCP endpoint): `agent: <client name>`. */
  via: string | null;
}

export interface AuditFilter {
  actor?: string;
  /** An action, or a prefix ending in "." (`role.`). */
  action?: string;
  pool?: AuditPool;
  /** ISO day (YYYY-MM-DD), inclusive. */
  from?: string;
  to?: string;
}

export interface Audit {
  record(pool: AuditPool, actor: string, action: string, target?: string | null, detail?: string | null, via?: string | null): void;
  recent(limit?: number): AuditRow[];
  query(filter: AuditFilter, limit: number, offset: number): { total: number; rows: AuditRow[] };
  actions(): string[];
}

export function ensureAuditTable(db: DatabaseSync): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${AUDIT_TABLE} (
       id INTEGER PRIMARY KEY,
       at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
       pool TEXT NOT NULL DEFAULT 'superadmin',
       actor TEXT NOT NULL,
       action TEXT NOT NULL,
       target TEXT,
       detail TEXT
     );
     CREATE INDEX IF NOT EXISTS ${AUDIT_TABLE}_at ON ${AUDIT_TABLE} (at);`,
  );
  // Added with the MCP endpoint: what a person did through an agent says so.
  const columns = (db.prepare(`SELECT name FROM pragma_table_info('${AUDIT_TABLE}')`).all() as { name: string }[]).map((r) => r.name);
  if (!columns.includes("via")) db.exec(`ALTER TABLE ${AUDIT_TABLE} ADD COLUMN via TEXT`);
}

export function createAudit(db: DatabaseSync): Audit {
  ensureAuditTable(db);
  const insert = db.prepare(`INSERT INTO ${AUDIT_TABLE} (pool, actor, action, target, detail, via) VALUES (?, ?, ?, ?, ?, ?)`);
  const prune = db.prepare(`DELETE FROM ${AUDIT_TABLE} WHERE id <= (SELECT max(id) FROM ${AUDIT_TABLE}) - ?`);
  const where = (f: AuditFilter): [string, SQLInputValue[]] => {
    const parts: string[] = [];
    const args: SQLInputValue[] = [];
    if (f.actor) {
      parts.push("actor LIKE ? ESCAPE '\\'");
      args.push(`%${f.actor.replace(/[\\%_]/g, "\\$&")}%`);
    }
    if (f.action) {
      if (f.action.endsWith(".")) {
        parts.push("substr(action, 1, ?) = ?");
        args.push(f.action.length, f.action);
      } else {
        parts.push("action = ?");
        args.push(f.action);
      }
    }
    if (f.pool) {
      parts.push("pool = ?");
      args.push(f.pool);
    }
    if (f.from) {
      parts.push("at >= ?");
      args.push(f.from);
    }
    if (f.to) {
      parts.push("at < date(?, '+1 day')");
      args.push(f.to);
    }
    return [parts.length ? `WHERE ${parts.join(" AND ")}` : "", args];
  };
  return {
    record(pool, actor, action, target = null, detail = null, via = null) {
      insert.run(pool, actor, action, target, detail, via);
      prune.run(AUDIT_KEEP);
    },
    recent(limit = 25) {
      return db.prepare(`SELECT * FROM ${AUDIT_TABLE} ORDER BY id DESC LIMIT ?`).all(limit) as unknown as AuditRow[];
    },
    query(filter, limit, offset) {
      const [w, args] = where(filter);
      const total = (db.prepare(`SELECT count(*) AS n FROM ${AUDIT_TABLE} ${w}`).get(...args) as { n: number }).n;
      const rows = db.prepare(`SELECT * FROM ${AUDIT_TABLE} ${w} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as unknown as AuditRow[];
      return { total, rows };
    },
    actions() {
      return (db.prepare(`SELECT DISTINCT action FROM ${AUDIT_TABLE} ORDER BY action`).all() as { action: string }[]).map((r) => r.action);
    },
  };
}
