import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { AUDIT_TABLE, ensureAuditTable } from "./audit.ts";
import { ROLE_INVITES_TABLE, ROLES_TABLE } from "./roles.ts";
import { ensureSuperadminTable, SUPERADMIN_TABLES, SUPERADMINS_TABLE } from "./superadmin.ts";

// Once per instance (`_kamubase_meta` key `roles_v2`), from the model with a
// staff pool of owners and admins to superadmins plus user roles. Runs at
// boot after the app's migrations and before the superadmin pool starts.
// See AGENTS.md, "Superadmins and users", for the rules in words.

const META = "_kamubase_meta";
const OLD = {
  members: "_kamubase_staff",
  audit: "_kamubase_staff_audit",
  user: "_kamubase_staff_user",
  session: "_kamubase_staff_session",
  account: "_kamubase_staff_account",
  verification: "_kamubase_staff_verification",
};
const INVITE_DAYS = 14;

const exists = (db: DatabaseSync, name: string) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

export interface MigrationOptions {
  /** The app role the earlier staff admins become (kamutalk `moderator`, kamulms `teacher`, kamunews `editor`). */
  adminRole?: string;
  userPool: boolean;
}

export interface MigrationReport {
  ran: boolean;
  superadmins: number;
  granted: number;
  invited: number;
  dropped: number;
  unverifiedGrantsRemoved: number;
}

export function migrateToRolesV2(db: DatabaseSync, o: MigrationOptions): MigrationReport {
  const report: MigrationReport = { ran: false, superadmins: 0, granted: 0, invited: 0, dropped: 0, unverifiedGrantsRemoved: 0 };
  db.exec(`CREATE TABLE IF NOT EXISTS ${META} (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')))`);
  if (db.prepare(`SELECT 1 FROM ${META} WHERE key = 'roles_v2'`).get()) return report;
  db.exec("BEGIN IMMEDIATE");
  try {
    // 1. One audit trail: the staff's becomes the instance's.
    if (exists(db, OLD.audit) && !exists(db, AUDIT_TABLE)) {
      db.exec(`ALTER TABLE ${OLD.audit} RENAME TO ${AUDIT_TABLE};
        ALTER TABLE ${AUDIT_TABLE} ADD COLUMN pool TEXT NOT NULL DEFAULT 'superadmin';
        UPDATE ${AUDIT_TABLE} SET pool = 'platform' WHERE actor = 'platform';
        UPDATE ${AUDIT_TABLE} SET pool = 'system' WHERE actor = 'system';
        UPDATE ${AUDIT_TABLE} SET pool = 'users' WHERE actor = 'self';`);
    }
    ensureAuditTable(db);
    const audit = db.prepare(`INSERT INTO ${AUDIT_TABLE} (pool, actor, action, target, detail) VALUES ('system', 'system', ?, ?, ?)`);

    if (exists(db, OLD.members)) {
      report.ran = true;
      // 2. The staff pool's auth tables become the superadmins'. Every
      //    session and pending link ends: everyone signs in once more.
      for (const k of ["user", "account", "verification", "session"] as const) {
        if (exists(db, OLD[k]) && !exists(db, SUPERADMIN_TABLES[k])) db.exec(`ALTER TABLE "${OLD[k]}" RENAME TO "${SUPERADMIN_TABLES[k]}"`);
      }
      for (const k of ["session", "verification"] as const) if (exists(db, SUPERADMIN_TABLES[k])) db.exec(`DELETE FROM "${SUPERADMIN_TABLES[k]}"`);
      ensureSuperadminTable(db);

      const members = db.prepare(`SELECT email, level, source, invited_by, invited_at, joined_at,
          (source = 'invite' AND joined_at IS NULL AND invited_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${INVITE_DAYS} days')) AS lapsed
          FROM ${OLD.members}`).all() as {
        email: string;
        level: "owner" | "admin";
        source: "env" | "invite" | "migrated";
        invited_by: string | null;
        invited_at: string;
        joined_at: string | null;
        lapsed: number;
      }[];
      const staffName = (email: string) =>
        exists(db, SUPERADMIN_TABLES.user)
          ? (db.prepare(`SELECT name FROM "${SUPERADMIN_TABLES.user}" WHERE lower(email) = ?`).get(email) as { name: string } | undefined)?.name
          : undefined;
      const roleTables = o.userPool && exists(db, "user") && exists(db, ROLES_TABLE) && exists(db, ROLE_INVITES_TABLE);
      for (const m of members) {
        // 3. Owners stay: they are the superadmins.
        if (m.level === "owner") {
          db.prepare(`INSERT OR IGNORE INTO ${SUPERADMINS_TABLE} (email, source, invited_by, invited_at, joined_at) VALUES (?, ?, ?, ?, ?)`).run(
            m.email,
            m.source,
            m.invited_by,
            m.invited_at,
            m.joined_at,
          );
          report.superadmins++;
          continue;
        }
        // 4. Admins become users holding the app's role, only where the
        //    address is proven: a link sign-in to the staff area (joined), or
        //    a verified user account. An unverified user account with the
        //    address (anyone can type an address into a password sign-up)
        //    gets no role now: an invite, claimed at the next link sign-in,
        //    which strips that account's password and sessions first.
        if (!roleTables || !o.adminRole || m.lapsed === 1) {
          report.dropped++;
          audit.run("role.migrated", m.email, "dropped");
          continue;
        }
        const user = db.prepare(`SELECT id, emailVerified AS v FROM "user" WHERE lower(email) = ?`).get(m.email) as { id: string; v: number } | undefined;
        let userId = user?.v === 1 ? user.id : null;
        if (!user && m.joined_at) {
          userId = randomBytes(16).toString("hex");
          const now = new Date().toISOString();
          db.prepare(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)`).run(
            userId,
            staffName(m.email) || m.email.split("@")[0]!,
            m.email,
            now,
            now,
          );
        }
        if (userId) {
          db.prepare(`INSERT OR IGNORE INTO ${ROLES_TABLE} (user_id, role) VALUES (?, ?)`).run(userId, o.adminRole);
          report.granted++;
          audit.run("role.migrated", m.email, `${o.adminRole} granted`);
        } else {
          db.prepare(`INSERT OR REPLACE INTO ${ROLE_INVITES_TABLE} (email, role, invited_by) VALUES (?, ?, 'migration')`).run(m.email, o.adminRole);
          report.invited++;
          audit.run("role.migrated", m.email, `${o.adminRole} invited`);
        }
      }
      // Admins have no account in the superadmin pool any more.
      if (exists(db, SUPERADMIN_TABLES.user)) {
        const gone = db
          .prepare(`SELECT id FROM "${SUPERADMIN_TABLES.user}" WHERE lower(email) NOT IN (SELECT email FROM ${SUPERADMINS_TABLE})`)
          .all() as { id: string }[];
        for (const { id } of gone) {
          if (exists(db, SUPERADMIN_TABLES.account)) db.prepare(`DELETE FROM "${SUPERADMIN_TABLES.account}" WHERE userId = ?`).run(id);
          db.prepare(`DELETE FROM "${SUPERADMIN_TABLES.user}" WHERE id = ?`).run(id);
        }
      }
      db.exec(`DROP TABLE ${OLD.members}`);
    }

    // 5. A role never sits on an unproven account. (Also cleans grants an
    //    instance from before the staff pool still carries.)
    if (o.userPool && exists(db, ROLES_TABLE) && exists(db, "user")) {
      report.unverifiedGrantsRemoved = Number(
        db.prepare(`DELETE FROM ${ROLES_TABLE} WHERE user_id IN (SELECT id FROM "user" WHERE emailVerified <> 1)`).run().changes,
      );
    }
    // 6. One-time role codes are gone: roles are granted by address from the control plane.
    if (exists(db, "_kamubase_invites")) db.exec("DROP TABLE _kamubase_invites");

    if (report.ran || report.unverifiedGrantsRemoved > 0) {
      audit.run(
        "roles.migrated",
        null,
        `superadmins ${report.superadmins}, granted ${report.granted}, invited ${report.invited}, dropped ${report.dropped}, unverified grants removed ${report.unverifiedGrantsRemoved}`,
      );
      console.log(`kamubase: roles v2 migration: ${JSON.stringify(report)}`);
    }
    db.prepare(`INSERT INTO ${META} (key, value) VALUES ('roles_v2', 'v2')`).run();
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return report;
}
