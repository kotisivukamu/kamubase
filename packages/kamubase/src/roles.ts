import type { DatabaseSync } from "node:sqlite";
import type { User } from "./pools.ts";
import type { SiteLang } from "./site.ts";

// Roles of ordinary user accounts: the people who do an app's daily work
// (kamutalk's moderators, kamulms's teachers, kamunews's editors) and any
// distinction inside the audience. They sign in where everyone signs in;
// their powers are code (`app.requireRole`).
//
// The rules, enforced here:
//   - A role is granted only by a superadmin in the control plane, by
//     address (`invite`). The grant lands on the account only once that
//     address is proven by an emailed sign-in link (`claim`, called when a
//     verified account signs in, and at once when a verified account
//     already exists). A password sign-up proves nothing, so an account
//     whose address is not verified never receives a role, and `has` is
//     false for it even if a grant row exists.
//   - Roles never reach the control plane: that is another pool.

const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";
export const ROLE_NAME = /^[a-z][a-z0-9_-]{0,63}$/;
/** An invite nobody signed in with lapses after this. */
export const ROLE_INVITE_DAYS = 14;

export const ROLES_TABLE = "_kamubase_roles";
export const ROLE_INVITES_TABLE = "_kamubase_role_invites";

/** One role an app knows. Declared with `createApp({ roles })`; the control plane grants only these. */
export interface RoleDefinition {
  /** `moderator`, `teacher`: lowercase letters, digits, - and _. */
  name: string;
  /** Its name in the control plane, per language (or one string). */
  label: string | Partial<Record<SiteLang, string>>;
  /** One sentence on what it may do, per language. */
  description?: string | Partial<Record<SiteLang, string>>;
  /**
   * Whether the role's powers also count on requests from the customer's
   * trusted sites (`KAMUBASE_TRUSTED_ORIGINS`), e.g. kamutalk's moderators
   * working in the comment widget on the customer's own page. Default
   * false: this instance's own pages only.
   */
  crossSite?: boolean;
}

export const roleText = (v: RoleDefinition["label"] | undefined, lang: SiteLang): string =>
  v === undefined ? "" : typeof v === "string" ? v : (v[lang] ?? v.en ?? v.fi ?? Object.values(v)[0] ?? "");

/** A user account. A superadmin, or a plain object, is refused here at compile time. */
export type RoleUser = Pick<User, "pool" | "id"> & User;

export interface RoleHolder {
  id: string;
  email: string;
  name: string;
}

/** What app code reads about roles. Grants come from the control plane only. */
export interface Roles {
  /** Whether the user holds the role now: a grant, and the account's address verified. False for null. */
  has(user: RoleUser | null, role: string): boolean;
  /** The roles the user holds now (verified accounts only). */
  of(user: RoleUser | null): string[];
  /** Accounts holding the role now (a "comments are waiting" mail's recipients). */
  holders(role: string): RoleHolder[];
  /** The roles this app declared. */
  definitions(): readonly RoleDefinition[];
}

export interface RoleInvite {
  email: string;
  role: string;
  invitedBy: string;
  invitedAt: string;
  expired: boolean;
}

export type InviteResult = "granted" | "invited" | "already" | "badEmail" | "badRole";

/** The library's side: the control plane's writes and the sign-in hook. */
export interface RoleStore extends Roles {
  /** Grants `role` to whoever proves `email`: at once to a verified account, else at that address's next link sign-in. */
  invite(email: string, role: string, by: string): InviteResult;
  invites(): RoleInvite[];
  cancelInvite(email: string, role: string): boolean;
  /** Applies pending invites for a verified account. Returns the roles granted. */
  claim(userId: string): string[];
  revoke(userId: string, role: string): boolean;
  /** Grant rows of a user, verified or not (for the control plane's view). */
  grantsOf(userId: string): string[];
  /** Whether an address has a live invite (an invite-only pool lets it sign up). */
  invitedAddress(email: string): boolean;
  isRole(name: string): boolean;
}

export function ensureRoleTables(db: DatabaseSync): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${ROLES_TABLE} (
       user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
       role TEXT NOT NULL,
       created_at TEXT NOT NULL DEFAULT (${NOW}),
       PRIMARY KEY (user_id, role)
     );
     CREATE TABLE IF NOT EXISTS ${ROLE_INVITES_TABLE} (
       email TEXT NOT NULL,
       role TEXT NOT NULL,
       invited_by TEXT NOT NULL,
       invited_at TEXT NOT NULL DEFAULT (${NOW}),
       PRIMARY KEY (email, role)
     );`,
  );
}

const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[^\s@<>()",;]+$/;
export const normalizeEmail = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
};

export function validateRoles(defs: readonly RoleDefinition[]): void {
  const seen = new Set<string>();
  for (const d of defs) {
    if (!ROLE_NAME.test(d.name)) throw new Error(`createApp: bad role name ${d.name} (lowercase letters, digits, - and _)`);
    if (seen.has(d.name)) throw new Error(`createApp: role ${d.name} is declared twice`);
    seen.add(d.name);
  }
}

export function createRoleStore(db: DatabaseSync, defs: readonly RoleDefinition[]): RoleStore {
  const expired = `invited_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${ROLE_INVITE_DAYS} days')`;
  const verifiedGrant = db.prepare(
    `SELECT 1 FROM ${ROLES_TABLE} r JOIN "user" u ON u.id = r.user_id WHERE r.user_id = ? AND r.role = ? AND u.emailVerified = 1`,
  );
  const rolesOf = db.prepare(
    `SELECT r.role FROM ${ROLES_TABLE} r JOIN "user" u ON u.id = r.user_id WHERE r.user_id = ? AND u.emailVerified = 1 ORDER BY r.role`,
  );
  const grant = db.prepare(`INSERT OR IGNORE INTO ${ROLES_TABLE} (user_id, role) VALUES (?, ?)`);
  const isRole = (name: string) => defs.some((d) => d.name === name);

  const claim = (userId: string): string[] => {
    const user = db.prepare(`SELECT lower(email) AS email, emailVerified AS v FROM "user" WHERE id = ?`).get(userId) as { email: string; v: number } | undefined;
    if (!user || user.v !== 1) return [];
    const pending = db
      .prepare(`DELETE FROM ${ROLE_INVITES_TABLE} WHERE email = ? AND NOT (${expired}) RETURNING role`)
      .all(user.email) as { role: string }[];
    const granted: string[] = [];
    for (const { role } of pending) {
      if (!isRole(role)) continue;
      if (grant.run(userId, role).changes > 0) granted.push(role);
    }
    return granted;
  };

  return {
    has: (user, role) => user !== null && verifiedGrant.get(user.id, role) !== undefined,
    of: (user) => (user ? (rolesOf.all(user.id) as { role: string }[]).map((r) => r.role) : []),
    holders: (role) =>
      db
        .prepare(
          `SELECT u.id, u.email, u.name FROM ${ROLES_TABLE} r JOIN "user" u ON u.id = r.user_id WHERE r.role = ? AND u.emailVerified = 1 ORDER BY u.email`,
        )
        .all(role) as unknown as RoleHolder[],
    definitions: () => defs,
    isRole,

    invite(rawEmail, role, by) {
      const email = normalizeEmail(rawEmail);
      if (!email) return "badEmail";
      if (!isRole(role)) return "badRole";
      const user = db.prepare(`SELECT id, emailVerified AS v FROM "user" WHERE lower(email) = ?`).get(email) as { id: string; v: number } | undefined;
      if (user && verifiedGrant.get(user.id, role)) return "already";
      db.prepare(`INSERT OR REPLACE INTO ${ROLE_INVITES_TABLE} (email, role, invited_by) VALUES (?, ?, ?)`).run(email, role, by);
      // Proven already: the address of a verified account opened a link before.
      if (user?.v === 1 && claim(user.id).includes(role)) return "granted";
      return "invited";
    },
    invites: () =>
      (
        db.prepare(`SELECT email, role, invited_by, invited_at, (${expired}) AS x FROM ${ROLE_INVITES_TABLE} ORDER BY invited_at DESC`).all() as {
          email: string;
          role: string;
          invited_by: string;
          invited_at: string;
          x: number;
        }[]
      ).map((r) => ({ email: r.email, role: r.role, invitedBy: r.invited_by, invitedAt: r.invited_at, expired: r.x === 1 })),
    cancelInvite: (email, role) => db.prepare(`DELETE FROM ${ROLE_INVITES_TABLE} WHERE email = ? AND role = ?`).run(email.toLowerCase(), role).changes > 0,
    claim,
    revoke: (userId, role) => db.prepare(`DELETE FROM ${ROLES_TABLE} WHERE user_id = ? AND role = ?`).run(userId, role).changes > 0,
    grantsOf: (userId) =>
      (db.prepare(`SELECT role FROM ${ROLES_TABLE} WHERE user_id = ? ORDER BY role`).all(userId) as { role: string }[]).map((r) => r.role),
    invitedAddress: (email) =>
      db.prepare(`SELECT 1 FROM ${ROLE_INVITES_TABLE} WHERE email = ? AND NOT (${expired})`).get(email.toLowerCase()) !== undefined,
  };
}
