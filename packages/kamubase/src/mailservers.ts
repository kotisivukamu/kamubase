import type { DatabaseSync } from "node:sqlite";

// Which server a mail secret may be sent to. The settings of the
// customer's own mail (host, port, user name) are an app's, and in
// kamunews an editor's to change; the password is the owner's, set on the
// platform. So the library sends a secret only to the (host, port, user
// name) a superadmin confirmed for it in the control plane (Settings).
// Anything else is refused before a connection is made, and recorded as a
// request the control plane shows, so the superadmin confirms exactly the
// server an app asked for, never a typed one.

export const MAIL_SERVERS_TABLE = "_kamubase_mail_servers";

export interface MailServer {
  host: string;
  port: number;
  username: string;
}

export interface MailServerRow extends MailServer {
  secret: string;
  state: "confirmed" | "requested";
  at: string;
  by: string | null;
}

export interface MailServers {
  /** Whether `secret` may go to this server: a superadmin confirmed exactly this host, port and user name. */
  confirmed(secret: string, server: MailServer): boolean;
  /** An app tried this server: shown in the control plane until confirmed (or another request replaces it). */
  request(secret: string, server: MailServer): void;
  /** A superadmin confirms the server waiting for `secret`; false when that is not the one waiting. */
  confirm(secret: string, server: MailServer, by: string): boolean;
  list(): MailServerRow[];
}

const norm = (s: MailServer): MailServer => ({ host: s.host.trim().toLowerCase().replace(/\.$/, ""), port: s.port, username: s.username });

export function createMailServers(db: DatabaseSync): MailServers {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${MAIL_SERVERS_TABLE} (
       secret TEXT NOT NULL,
       state TEXT NOT NULL CHECK (state IN ('confirmed', 'requested')),
       host TEXT NOT NULL,
       port INTEGER NOT NULL,
       username TEXT NOT NULL,
       at TEXT NOT NULL,
       by TEXT,
       PRIMARY KEY (secret, state)
     )`,
  );
  const row = (secret: string, state: string) =>
    db.prepare(`SELECT host, port, username FROM ${MAIL_SERVERS_TABLE} WHERE secret = ? AND state = ?`).get(secret, state) as MailServer | undefined;
  const same = (a: MailServer | undefined, b: MailServer) => a !== undefined && a.host === b.host && a.port === b.port && a.username === b.username;
  return {
    confirmed: (secret, server) => same(row(secret, "confirmed"), norm(server)),
    request(secret, server) {
      const s = norm(server);
      if (same(row(secret, "confirmed"), s) || same(row(secret, "requested"), s)) return;
      db.prepare(
        `INSERT INTO ${MAIL_SERVERS_TABLE} (secret, state, host, port, username, at) VALUES (?, 'requested', ?, ?, ?, ?)
         ON CONFLICT (secret, state) DO UPDATE SET host = excluded.host, port = excluded.port, username = excluded.username, at = excluded.at`,
      ).run(secret, s.host, s.port, s.username, new Date().toISOString());
    },
    confirm(secret, server, by) {
      const s = norm(server);
      if (!same(row(secret, "requested"), s)) return false;
      db.exec("SAVEPOINT kamubase_mail_server");
      try {
        db.prepare(`DELETE FROM ${MAIL_SERVERS_TABLE} WHERE secret = ?`).run(secret);
        db.prepare(`INSERT INTO ${MAIL_SERVERS_TABLE} (secret, state, host, port, username, at, by) VALUES (?, 'confirmed', ?, ?, ?, ?, ?)`).run(
          secret,
          s.host,
          s.port,
          s.username,
          new Date().toISOString(),
          by,
        );
        db.exec("RELEASE kamubase_mail_server");
      } catch (err) {
        db.exec("ROLLBACK TO kamubase_mail_server");
        db.exec("RELEASE kamubase_mail_server");
        throw err;
      }
      return true;
    },
    list: () => db.prepare(`SELECT secret, state, host, port, username, at, by FROM ${MAIL_SERVERS_TABLE} ORDER BY secret, state`).all() as unknown as MailServerRow[],
  };
}
