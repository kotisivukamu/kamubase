import type { DatabaseSync } from "node:sqlite";
import { toBase64Url } from "./bytes.ts";
import { host } from "./host.ts";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { isAPIError } from "better-auth/api";
import { getMigrations } from "better-auth/db/migration";
import { emailOTP, magicLink, twoFactor } from "better-auth/plugins";
import { oauthProvider, verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { agentOAuthOptions, endAgents, ensureAgentGrants } from "./agentauth.ts";
import type { Audit } from "./audit.ts";
import { defaultName, endpointsOf, refuseName } from "./authsurface.ts";
import { cpTexts } from "./cptext.ts";
import type { SendEmail } from "./email.ts";
import { normalizeEmail } from "./roles.ts";
import { isLang, requestLang } from "./lang.ts";
import type { Site, SiteLang } from "./site.ts";

// The superadmin pool: the people who may open the control plane at /_/
// (data, users and roles, SQL, audit, backups). A second Better Auth
// instance, apart from the audience's in every way that matters:
//   - its own tables (`_kamubase_superadmin*`, hidden from every table
//     browser like every `_` table), so no row of the audience's `user`
//     table can ever be a superadmin;
//   - its own signing secret (derived from the instance secret), so an
//     audience session cookie does not even verify here;
//   - its own cookie names (`__Host-kamubase-superadmin.*` on https);
//   - its own base path, `/_/auth`, trusting this instance's own origin only;
//   - membership by address in `_kamubase_superadmins`: an account exists
//     only for an address the platform named (KAMUBASE_OWNER_EMAILS) or a
//     superadmin added, and only an emailed link (which proves the address)
//     creates one.
// One level. App roles (moderator, teacher, editor) are never here.
// The pool is also the agents' authorization server (Better Auth's
// oauth-provider plugin, see agentauth.ts and mcp.ts): an agent at /mcp
// acts for the superadmin who approved it.

export const SUPERADMIN_BASE_PATH = "/_/auth";
/** A superadmin session ends this long after sign-in. */
export const SUPERADMIN_SESSION_SECONDS = 12 * 3600;
/** Changes to who has power, and downloading a snapshot, need a sign-in at most this old. */
export const SUPERADMIN_FRESH_SECONDS = 15 * 60;
export const SUPERADMIN_INVITE_DAYS = 14;
export const SUPERADMIN_MIN_PASSWORD = 10;

export const SUPERADMIN_TABLES = {
  user: "_kamubase_superadmin_user",
  session: "_kamubase_superadmin_session",
  account: "_kamubase_superadmin_account",
  verification: "_kamubase_superadmin_verification",
  /** Better Auth's two-factor plugin: the TOTP secret and the backup codes, both encrypted (see "Two-step sign-in" in AGENTS.md). */
  twoFactor: "_kamubase_superadmin_two_factor",
} as const;
export const SUPERADMINS_TABLE = "_kamubase_superadmins";
/**
 * Sessions whose second factor was accepted, by session id. A superadmin
 * with two-factor on counts only on a session listed here, and only the
 * library's verification step writes a row (see `twoFactor.verify`).
 */
export const SECOND_FACTOR_TABLE = "_kamubase_superadmin_second_factor";
/** A TOTP code accepted once is refused for this long (the plugin takes the codes of the window before and after). */
const CODE_REUSE_MS = 90_000;
const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

export type MemberSource = "env" | "invite";
export type MemberStatus = "joined" | "invited" | "expired";

export interface SuperadminMember {
  email: string;
  /** `env`: named by the platform in KAMUBASE_OWNER_EMAILS; `invite`: added by a superadmin. */
  source: MemberSource;
  invitedBy: string | null;
  invitedAt: string;
  joinedAt: string | null;
  name: string | null;
  status: MemberStatus;
}

export interface SuperadminIdentity {
  id: string;
  email: string;
  name: string;
  /** When this session was made: by a link, a password, or a confirmation link. */
  signedInAt: Date;
  /** The Better Auth session's id (the second-factor mark is tied to it). */
  sessionId: string;
  /** Whether two-step sign-in is on for this superadmin (then this session passed it). */
  twoFactor: boolean;
}

export type TwoFactorMethod = "totp" | "backup";

/** Why a code was not accepted: a wrong or reused code, an expired password challenge, or the plugin's own account lock. */
export type TwoFactorRefusal = "code" | "expired" | "locked";

export interface TwoFactorState {
  /** On: every sign-in needs the code. */
  enabled: boolean;
  /** Turned on but not confirmed with a code yet: not in force. */
  pendingSetup: boolean;
  backupCodesLeft: number;
}

export interface TwoFactorSetup {
  /** The otpauth:// URI an authenticator app takes (as a QR code or typed). */
  uri: string;
  /** The secret in base32, for typing in by hand. */
  secret: string;
}

/**
 * Two-step sign-in (TOTP, Better Auth's two-factor plugin) for superadmins.
 * Every call that changes it is the library's own (controlplane.ts): the
 * plugin's HTTP endpoints are not reachable (index.ts answers 404 under
 * /_/auth/two-factor/*), so the checks (fresh sign-in, rate limits, audit)
 * cannot be walked around.
 */
export interface SuperadminTwoFactor {
  state(userId: string): Promise<TwoFactorState>;
  /** Addresses of the members who have it on. */
  enabledEmails(): Set<string>;
  /** A session that is signed in but still owes its second factor (an emailed link, a confirmation link), or null. */
  pending(headers: Headers): Promise<SuperadminIdentity | null>;
  /** The user whose password sign-in waits for its code (the plugin's challenge cookie), or null. For counting attempts only. */
  challengeUser(headers: Headers): string | null;
  /**
   * Checks a code for the pending session or the password challenge. On
   * success the session that results is marked as having passed, and the
   * cookies to send are given back.
   */
  verify(method: TwoFactorMethod, code: string, headers: Headers): Promise<{ ok: true; userId: string; email: string; setCookies: string[]; backupCodesLeft: number } | { ok: false; reason: TwoFactorRefusal }>;
  /** Starts the setup (a new secret, not in force until confirmed). `password` when the account has one (the plugin asks). */
  begin(headers: Headers, password?: string): Promise<TwoFactorSetup>;
  /** Confirms the setup with a code from the app: two-factor is then on. Answers the new backup codes and the cookies (the plugin replaces the session). */
  confirm(identity: SuperadminIdentity, code: string, headers: Headers): Promise<{ ok: true; backupCodes: string[]; setCookies: string[] } | { ok: false }>;
  /** Turns it off for oneself. */
  disable(headers: Headers, password?: string): Promise<string[]>;
  /** New backup codes; the old ones stop working. */
  regenerate(headers: Headers, password?: string): Promise<string[]>;
  /** Another superadmin turns it off for `email` (lost device and codes): their sessions end too. */
  reset(email: string): boolean;
  /** Marks the session named in `setCookies` as passed (a session the plugin or a password change replaced). */
  carry(setCookies: readonly string[]): void;
}

export type SuperadminError = "badEmail" | "already" | "last" | "platform" | "notMember" | "self";

interface MemberRow {
  email: string;
  source: MemberSource;
  invited_by: string | null;
  invited_at: string;
  joined_at: string | null;
  name: string | null;
  expired: number;
}

/** The pool's signing secret: its own, so a cookie signed for the audience never verifies here. */
export function superadminSecret(instanceSecret: string): string {
  return toBase64Url(host().crypto.hmacSha256(instanceSecret, "kamubase superadmin pool v2"));
}

export interface SuperadminAuth {
  handler(request: Request): Promise<Response>;
  /** The agents' approval: Better Auth's consent call, made on the server with the superadmin's cookies. */
  consent(headers: Headers, body: { accept: boolean; scope?: string; oauth_query: string }): Promise<{ url: string }>;
  /** Whether a login or consent page's query is the authorization server's own (signed, not expired). */
  verifyOAuthQuery(query: string): Promise<boolean>;
  /** A confirmation link (fresh sign-in, /_/reauth): the mail carries the link only, no code. */
  signInMagicLink(email: string, callbackURL: string, headers: Headers): Promise<void>;
  changePassword(currentPassword: string, newPassword: string, headers: Headers): Promise<Headers>;
  setPassword(newPassword: string, headers: Headers): Promise<void>;
}

export interface SuperadminPool {
  auth: SuperadminAuth;
  /** For the table browsers: which tables to hide. */
  options: BetterAuthOptions;
  /** Every Better Auth endpoint of the pool ("METHOD /path"), reachable over HTTP or not (authsurface.ts decides). */
  endpoints: string[];
  members(): SuperadminMember[];
  member(email: string): SuperadminMember | null;
  identify(headers: Headers): Promise<SuperadminIdentity | null>;
  /** The request's superadmin session whether or not it still owes its second factor (the control plane's form token is bound to it), or null. */
  session(headers: Headers): Promise<SuperadminIdentity | null>;
  add(by: string, email: unknown): SuperadminError | null;
  remove(by: string, email: unknown): SuperadminError | null;
  syncPlatform(emails: readonly string[]): void;
  hasPassword(userId: string): boolean;
  /** Ends every session of the superadmin, and every agent connected for them. */
  endSessions(userId: string): void;
  twoFactor: SuperadminTwoFactor;
  count(): number;
  doorUrl: string;
  send(to: string, mail: { subject: string; text: string }): void;
  /** The member's saved language (one of the site's), or null. */
  savedLang(email: string): SiteLang | null;
  /** The language of mail to `email`: their saved language, else the site's default. */
  langOf(email: string): SiteLang;
  /** Saves a member's language (the language switch). */
  setLang(email: string, lang: SiteLang): void;
}

export interface SuperadminPoolOptions {
  db: DatabaseSync;
  baseUrl: string;
  secret: string;
  site: Site;
  sendEmail: SendEmail;
  audit: Audit;
  /** The header Better Auth reads the client IP from (set by the library itself). */
  ipHeader: string;
}

function ensureSuperadminTable(db: DatabaseSync): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${SUPERADMINS_TABLE} (
       email TEXT PRIMARY KEY,
       source TEXT NOT NULL CHECK (source IN ('env', 'invite')),
       invited_by TEXT,
       invited_at TEXT NOT NULL DEFAULT (${NOW}),
       joined_at TEXT
     )`,
  );
  // The superadmin's language (lang.ts), saved when they switch; added to older tables.
  const columns = db.prepare(`PRAGMA table_info(${SUPERADMINS_TABLE})`).all() as { name: string }[];
  if (!columns.some((c) => c.name === "lang")) db.exec(`ALTER TABLE ${SUPERADMINS_TABLE} ADD COLUMN lang TEXT`);
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${SECOND_FACTOR_TABLE} (
       session_id TEXT PRIMARY KEY,
       user_id TEXT NOT NULL,
       passed_at TEXT NOT NULL DEFAULT (${NOW})
     )`,
  );
}

/** The value of a signed Better Auth cookie (`value.signature`, URL-encoded) in a Cookie or Set-Cookie header, unverified. */
function cookieValue(header: string, name: string): string | null {
  for (const part of header.split(/;\s*/)) {
    const eq = part.indexOf("=");
    if (eq < 0 || part.slice(0, eq).trim() !== name) continue;
    let v: string;
    try {
      v = decodeURIComponent(part.slice(eq + 1).trim());
    } catch {
      return null;
    }
    const dot = v.lastIndexOf(".");
    return dot > 0 ? v.slice(0, dot) : null;
  }
  return null;
}


export async function createSuperadminPool(o: SuperadminPoolOptions): Promise<SuperadminPool> {
  const { db, site } = o;
  const savedLang = (email: string): SiteLang | null => {
    const row = db.prepare(`SELECT lang FROM ${SUPERADMINS_TABLE} WHERE email = ?`).get(email.toLowerCase()) as { lang: string | null } | undefined;
    return isLang(row?.lang, site.langs) ? row.lang : null;
  };
  // Mail in the recipient's language: the sign-in mail in the language of
  // the page it was asked on, the rest in the member's saved language.
  const mailTexts = (email: string) => cpTexts(savedLang(email) ?? site.lang);
  const requestTexts = () => cpTexts(requestLang(site.lang));
  const base = o.baseUrl.replace(/\/+$/, "");
  const doorUrl = `${base}/_/`;
  const https = new URL(o.baseUrl).protocol === "https:";
  const audit = (actor: string, action: string, target: string | null = null, detail: string | null = null) =>
    o.audit.record(actor === "platform" ? "platform" : actor === "system" ? "system" : "superadmin", actor, action, target, detail);
  ensureSuperadminTable(db);

  const memberSelect = `SELECT m.email, m.source, m.invited_by, m.invited_at, m.joined_at, u.name,
       (m.source = 'invite' AND m.joined_at IS NULL AND m.invited_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${SUPERADMIN_INVITE_DAYS} days')) AS expired
     FROM ${SUPERADMINS_TABLE} m LEFT JOIN "${SUPERADMIN_TABLES.user}" u ON lower(u.email) = m.email`;
  let memberOf: ReturnType<DatabaseSync["prepare"]>;
  const toMember = (r: MemberRow): SuperadminMember => ({
    email: r.email,
    source: r.source,
    invitedBy: r.invited_by,
    invitedAt: r.invited_at,
    joinedAt: r.joined_at,
    name: r.name,
    status: r.joined_at ? "joined" : r.expired ? "expired" : "invited",
  });
  const member = (email: string): SuperadminMember | null => {
    const row = memberOf.get(email.toLowerCase()) as MemberRow | undefined;
    return row ? toMember(row) : null;
  };
  const activeMember = (email: string): SuperadminMember | null => {
    const m = member(email);
    return m && m.status !== "expired" ? m : null;
  };

  const send = (to: string, mail: { subject: string; text: string }) => {
    // Never awaited by the request: a member's address and a stranger's answer in the same time.
    void o.sendEmail({ to, ...mail }).catch((err) => console.error(`kamubase: superadmin mail to ${to} failed:`, err));
  };


  // Filled once the pool exists (below); called only while a request runs.
  let createCode: (email: string) => Promise<string | null> = async () => null;
  /** Deletes every sign-in link and code still out to `email` (lowercase). */
  const spendSignInMail = (email: string) =>
    db
      .prepare(
        `DELETE FROM "${SUPERADMIN_TABLES.verification}"
         WHERE identifier = ?
            OR (identifier LIKE 'magic-link:%' AND (CASE WHEN json_valid(value) THEN lower(json_extract(value, '$.email')) END) = ?)`,
      )
      .run(`sign-in-otp-${email}`, email);

  const names = (name: string) => (https ? { name: `__Host-kamubase-superadmin.${name}` } : {});
  const userEmailOf = (userId: string) =>
    (db.prepare(`SELECT email FROM "${SUPERADMIN_TABLES.user}" WHERE id = ?`).get(userId) as { email: string } | undefined)?.email;

  const poolSecret = superadminSecret(o.secret);
  const options = {
    appName: site.name,
    database: db,
    secret: poolSecret,
    baseURL: o.baseUrl,
    basePath: SUPERADMIN_BASE_PATH,
    // This instance's own origin only (Better Auth always trusts baseURL's).
    trustedOrigins: [],
    user: { modelName: SUPERADMIN_TABLES.user },
    session: { modelName: SUPERADMIN_TABLES.session, expiresIn: SUPERADMIN_SESSION_SECONDS, updateAge: SUPERADMIN_SESSION_SECONDS },
    account: { modelName: SUPERADMIN_TABLES.account },
    verification: { modelName: SUPERADMIN_TABLES.verification },
    // Passwords only after a link sign-in (set on the account page); never a sign-up.
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: SUPERADMIN_MIN_PASSWORD },
    plugins: [
      magicLink({
        expiresIn: 300,
        storeToken: "hashed",
        sendMagicLink: async ({ email, url, metadata }) => {
          const address = email.toLowerCase();
          // Links per address and per client are the library's rate limits (index.ts), before this runs.
          if (!activeMember(address)) return;
          // A confirmation link (/_/reauth) goes alone: there is no page to type its code on.
          const t = requestTexts();
          if (metadata?.confirm === true) return send(address, t.mailLink(site.name, url));
          // The door's mail carries a code too, for the device the person
          // asked on (the link may open in another browser, or a mail
          // scanner may spend it). Made here, not by the plugin's own send
          // endpoint (closed), so one request is one mail and one set of limits.
          const code = await createCode(address);
          send(address, code ? t.mailSignIn(site.name, url, code) : t.mailLink(site.name, url));
        },
      }),
      // The code: 6 digits, hashed at rest, 5 minutes like the link, 3 tries
      // per code, used once. Only POST /sign-in/email-otp is open over HTTP
      // (authsurface.ts), and index.ts answers every refusal there alike. A
      // code exists only for a member (made above); a sign-in with one spends
      // the address's links and the other way round (session hook below).
      emailOTP({
        storeOTP: "hashed",
        expiresIn: 300,
        allowedAttempts: 3,
        // Never called: the plugin's send endpoint is closed, the code goes out with the link.
        sendVerificationOTP: async () => {},
      }),
      // Two-step sign-in (TOTP). The plugin itself steps in only after a
      // password sign-in (its after-hook matches /sign-in/email and holds the
      // session back until /two-factor/verify-*); a link sign-in gets its
      // session at once. So the library also enforces it on the session:
      // `identify` counts a two-factor superadmin's session only once
      // SECOND_FACTOR_TABLE lists it, whatever made the session.
      twoFactor({
        issuer: site.name,
        twoFactorTable: SUPERADMIN_TABLES.twoFactor,
        // Superadmins who sign in by link only have no password to give. The
        // library asks for a fresh sign-in before every change instead
        // (controlplane.ts); with a password, the plugin still asks for it.
        allowPasswordless: true,
        // No codes by mail: a mailbox that already opens the link is not a second factor.
        backupCodeOptions: { storeBackupCodes: "encrypted", amount: 10, length: 10 },
        twoFactorCookieMaxAge: 600,
      }),
      // The agents' authorization server (agentauth.ts): its endpoints open over HTTP are in authsurface.ts.
      oauthProvider(agentOAuthOptions(base)),
    ],
    // The library's own rate limits apply in front of this pool (LIBRARY_LIMITS, ratelimit.ts).
    rateLimit: { enabled: false },
    advanced: {
      ...(https
        ? {
            useSecureCookies: false,
            defaultCookieAttributes: { secure: true, sameSite: "lax" as const },
            cookies: {
              session_token: names("session_token"),
              session_data: names("session_data"),
              account_data: names("account_data"),
              dont_remember: names("dont_remember"),
              two_factor: names("two_factor"),
              trust_device: names("trust_device"),
            },
          }
        : { cookiePrefix: "kamubase-superadmin", defaultCookieAttributes: { sameSite: "lax" as const } }),
      ipAddress: { ipAddressHeaders: [o.ipHeader] },
    },
    databaseHooks: {
      user: {
        create: {
          // Only a member's address becomes an account. The link goes to members only; this is the second lock.
          before: async (user) => {
            if (!activeMember(user.email)) return false;
            if (user.name) refuseName(user.name);
            return { data: { ...user, name: user.name || defaultName(user.email) } };
          },
        },
        update: {
          before: async (data) => {
            if ("name" in data) refuseName(data.name);
            return { data };
          },
        },
      },
      session: {
        create: {
          before: async (session) => {
            const email = userEmailOf(session.userId);
            return email !== undefined && activeMember(email) !== null;
          },
          after: async (session, ctx) => {
            const email = userEmailOf(session.userId)?.toLowerCase();
            if (!email) return;
            db.prepare(`UPDATE ${SUPERADMINS_TABLE} SET joined_at = ${NOW} WHERE email = ? AND joined_at IS NULL`).run(email);
            const how = ctx?.path === "/sign-in/email" ? "password" : ctx?.path === "/magic-link/verify" ? "link" : ctx?.path === "/sign-in/email-otp" ? "code" : null;
            if (!how) return;
            // One mail, one sign-in: a link or a code used spends the other, and any other link still out to this address.
            if (how !== "password") spendSignInMail(email);
            audit(email, "superadmin.sign_in", null, [how, session.ipAddress].filter(Boolean).join(" "));
            if (how === "password") {
              const when = new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC";
              send(email, mailTexts(email).mailPasswordSignIn(site.name, when, doorUrl));
            }
          },
        },
      },
    },
  } satisfies BetterAuthOptions;
  const ba = betterAuth(options);
  await (await getMigrations(options)).runMigrations();
  const codeApi = ba.api as unknown as { createVerificationOTP(o: { body: { email: string; type: "sign-in" } }): Promise<string> };
  createCode = (email) =>
    codeApi.createVerificationOTP({ body: { email, type: "sign-in" } }).catch((err: unknown) => {
      console.error("kamubase: control panel sign-in code not made:", err);
      return null;
    });
  ensureAgentGrants(db, SUPERADMIN_TABLES.user);
  const auth: SuperadminAuth = {
    handler: (request) => ba.handler(request),
    consent: async (headers, body) => (await (ba.api as unknown as { oauth2Consent(o: unknown): Promise<{ url: string }> }).oauth2Consent({ body, headers })),
    verifyOAuthQuery: async (query) => Boolean(await verifyOAuthQueryParams(query, poolSecret)),
    async signInMagicLink(email, callbackURL, headers) {
      await ba.api.signInMagicLink({ body: { email, callbackURL, errorCallbackURL: "/_/", metadata: { confirm: true } }, headers });
    },
    async changePassword(currentPassword, newPassword, headers) {
      const result = await ba.api.changePassword({ body: { currentPassword, newPassword, revokeOtherSessions: true }, headers, returnHeaders: true });
      return result.headers;
    },
    async setPassword(newPassword, headers) {
      await ba.api.setPassword({ body: { newPassword }, headers });
    },
  };
  memberOf = db.prepare(`${memberSelect} WHERE m.email = ?`);

  const removeMember = (email: string) => {
    db.exec("SAVEPOINT kamubase_superadmin_remove");
    try {
      db.prepare(`DELETE FROM ${SUPERADMINS_TABLE} WHERE email = ?`).run(email);
      const user = db.prepare(`SELECT id FROM "${SUPERADMIN_TABLES.user}" WHERE lower(email) = ?`).get(email) as { id: string } | undefined;
      if (user) {
        endAgents(db, user.id);
        for (const table of [SUPERADMIN_TABLES.session, SUPERADMIN_TABLES.account, SUPERADMIN_TABLES.twoFactor]) db.prepare(`DELETE FROM "${table}" WHERE userId = ?`).run(user.id);
        db.prepare(`DELETE FROM ${SECOND_FACTOR_TABLE} WHERE user_id = ?`).run(user.id);
        db.prepare(`DELETE FROM "${SUPERADMIN_TABLES.user}" WHERE id = ?`).run(user.id);
      }
      db.exec("RELEASE kamubase_superadmin_remove");
    } catch (err) {
      db.exec("ROLLBACK TO kamubase_superadmin_remove");
      db.exec("RELEASE kamubase_superadmin_remove");
      throw err;
    }
  };
  const count = () => (db.prepare(`SELECT count(*) AS n FROM ${SUPERADMINS_TABLE}`).get() as { n: number }).n;

  // ---------- Two-step sign-in ----------

  /** On for a user: the plugin's flag, or a confirmed secret (either one is enough, so a half-written state fails closed). */
  const twoFactorOn = (userId: string): boolean =>
    db
      .prepare(
        `SELECT 1 FROM "${SUPERADMIN_TABLES.user}" WHERE id = ? AND twoFactorEnabled = 1
         UNION ALL SELECT 1 FROM "${SUPERADMIN_TABLES.twoFactor}" WHERE userId = ? AND verified = 1`,
      )
      .get(userId, userId) !== undefined;
  const passed = (sessionId: string): boolean => db.prepare(`SELECT 1 FROM ${SECOND_FACTOR_TABLE} WHERE session_id = ?`).get(sessionId) !== undefined;
  const sessionOf = async (headers: Headers): Promise<SuperadminIdentity | null> => {
    const found = await ba.api.getSession({ headers, query: { disableRefresh: true } });
    if (!found) return null;
    const m = activeMember(found.user.email);
    if (!m) return null;
    const signedInAt = new Date(found.session.createdAt);
    if (Date.now() - signedInAt.getTime() > SUPERADMIN_SESSION_SECONDS * 1000) return null;
    return { id: found.user.id, email: m.email, name: found.user.name, signedInAt, sessionId: found.session.id, twoFactor: twoFactorOn(found.user.id) };
  };
  /** The one place a session is marked as having passed its second factor. */
  const markPassed = (sessionId: string, userId: string) => {
    db.prepare(`INSERT OR IGNORE INTO ${SECOND_FACTOR_TABLE} (session_id, user_id) VALUES (?, ?)`).run(sessionId, userId);
    db.prepare(`DELETE FROM ${SECOND_FACTOR_TABLE} WHERE session_id NOT IN (SELECT id FROM "${SUPERADMIN_TABLES.session}")`).run();
  };
  const sessionCookie = names("session_token").name ?? "kamubase-superadmin.session_token";
  const challengeCookie = names("two_factor").name ?? "kamubase-superadmin.two_factor";
  /** The session a Set-Cookie list starts (the plugin's verify after a password, its replaced session, a password change). */
  const sessionFromSetCookies = (setCookies: readonly string[]): { id: string; userId: string } | null => {
    for (const c of setCookies) {
      const token = cookieValue(c.split(";")[0] ?? "", sessionCookie);
      if (!token) continue;
      const row = db.prepare(`SELECT id, userId FROM "${SUPERADMIN_TABLES.session}" WHERE token = ?`).get(token) as { id: string; userId: string } | undefined;
      if (row) return row;
    }
    return null;
  };
  const backupCodesLeft = async (userId: string): Promise<number> => {
    try {
      const r = await ba.api.viewBackupCodes({ body: { userId } });
      return r.backupCodes.length;
    } catch {
      return 0;
    }
  };
  // A code accepted once is not taken again while it is still in the window (user id -> code -> when).
  const usedCodes = new Map<string, Map<string, number>>();
  const codeUsed = (userId: string, code: string): boolean => {
    const mine = usedCodes.get(userId);
    const at = mine?.get(code);
    return at !== undefined && Date.now() - at < CODE_REUSE_MS;
  };
  const rememberCode = (userId: string, code: string) => {
    const now = Date.now();
    for (const [u, codes] of usedCodes) {
      for (const [k, at] of codes) if (now - at >= CODE_REUSE_MS) codes.delete(k);
      if (codes.size === 0) usedCodes.delete(u);
    }
    if (!usedCodes.has(userId)) usedCodes.set(userId, new Map());
    usedCodes.get(userId)!.set(code, now);
  };
  const apiCode = (err: unknown): string => (isAPIError(err) ? ((err.body as { code?: string } | undefined)?.code ?? "") : "");
  const challengeUser = (headers: Headers): string | null => {
    const id = cookieValue(headers.get("cookie") ?? "", challengeCookie);
    if (!id || !id.startsWith("2fa-")) return null;
    const row = db.prepare(`SELECT value FROM "${SUPERADMIN_TABLES.verification}" WHERE identifier = ?`).get(id) as { value: string } | undefined;
    return row?.value ?? null;
  };

  const twoFactorApi: SuperadminTwoFactor = {
    async state(userId) {
      const row = db.prepare(`SELECT verified FROM "${SUPERADMIN_TABLES.twoFactor}" WHERE userId = ?`).get(userId) as { verified: number | null } | undefined;
      const enabled = twoFactorOn(userId);
      return { enabled, pendingSetup: !enabled && row !== undefined && row.verified === 0, backupCodesLeft: enabled ? await backupCodesLeft(userId) : 0 };
    },
    enabledEmails() {
      const rows = db
        .prepare(
          `SELECT lower(u.email) AS email FROM "${SUPERADMIN_TABLES.user}" u
           WHERE u.twoFactorEnabled = 1 OR EXISTS (SELECT 1 FROM "${SUPERADMIN_TABLES.twoFactor}" t WHERE t.userId = u.id AND t.verified = 1)`,
        )
        .all() as { email: string }[];
      return new Set(rows.map((r) => r.email));
    },
    async pending(headers) {
      const s = await sessionOf(headers);
      return s && s.twoFactor && !passed(s.sessionId) ? s : null;
    },
    challengeUser,
    async verify(method, rawCode, headers) {
      const code = rawCode.trim().replace(/\s+/g, "");
      const pendingSession = await twoFactorApi.pending(headers);
      const userId = pendingSession?.id ?? challengeUser(headers);
      if (!userId) return { ok: false, reason: "expired" };
      if (code === "" || code.length > 64) return { ok: false, reason: "code" };
      if (method === "totp" && codeUsed(userId, code)) return { ok: false, reason: "code" };
      let setCookies: string[];
      try {
        const r =
          method === "totp"
            ? await ba.api.verifyTOTP({ body: { code }, headers, returnHeaders: true })
            : await ba.api.verifyBackupCode({ body: { code }, headers, returnHeaders: true });
        setCookies = r.headers.getSetCookie();
      } catch (err) {
        const why = apiCode(err);
        if (why === "INVALID_CODE" || why === "INVALID_BACKUP_CODE") return { ok: false, reason: "code" };
        if (why === "ACCOUNT_TEMPORARILY_LOCKED") return { ok: false, reason: "locked" };
        if (isAPIError(err)) return { ok: false, reason: "expired" };
        throw err;
      }
      // A link's session goes on as it was; a password challenge ends in a new session (in the Set-Cookie).
      const session = sessionFromSetCookies(setCookies) ?? (pendingSession ? { id: pendingSession.sessionId, userId: pendingSession.id } : null);
      if (!session || session.userId !== userId) return { ok: false, reason: "expired" };
      markPassed(session.id, session.userId);
      if (method === "totp") rememberCode(userId, code);
      return { ok: true, userId, email: (userEmailOf(userId) ?? "").toLowerCase(), setCookies, backupCodesLeft: await backupCodesLeft(userId) };
    },
    async begin(headers, password) {
      const r = await ba.api.enableTwoFactor({ body: { ...(password ? { password } : {}), issuer: site.name }, headers });
      if (r.method !== "totp" || !r.totpURI) throw new Error("two-factor: the plugin did not answer a TOTP setup");
      return { uri: r.totpURI, secret: new URL(r.totpURI).searchParams.get("secret") ?? "" };
    },
    async confirm(identity, rawCode, headers) {
      const code = rawCode.trim().replace(/\s+/g, "");
      if (code === "" || code.length > 16) return { ok: false };
      let setCookies: string[];
      try {
        const r = await ba.api.verifyTOTP({ body: { code }, headers, returnHeaders: true });
        setCookies = r.headers.getSetCookie();
      } catch (err) {
        if (isAPIError(err)) return { ok: false };
        throw err;
      }
      // The plugin turned it on and replaced the session: the new one has passed (the code was just given).
      const session = sessionFromSetCookies(setCookies) ?? { id: identity.sessionId, userId: identity.id };
      markPassed(session.id, session.userId);
      rememberCode(identity.id, code);
      // The backup codes made with the secret are shown now, once; no page shows them again.
      const r = await ba.api.viewBackupCodes({ body: { userId: identity.id } });
      return { ok: true, backupCodes: r.backupCodes, setCookies };
    },
    async disable(headers, password) {
      const r = await ba.api.disableTwoFactor({ body: password ? { password } : {}, headers, returnHeaders: true });
      return r.headers.getSetCookie();
    },
    async regenerate(headers, password) {
      const r = await ba.api.generateBackupCodes({ body: password ? { password } : {}, headers });
      return r.backupCodes;
    },
    reset(email) {
      const user = db.prepare(`SELECT id FROM "${SUPERADMIN_TABLES.user}" WHERE lower(email) = ?`).get(email.toLowerCase()) as { id: string } | undefined;
      if (!user || !twoFactorOn(user.id)) return false;
      db.exec("SAVEPOINT kamubase_two_factor_reset");
      try {
        db.prepare(`DELETE FROM "${SUPERADMIN_TABLES.twoFactor}" WHERE userId = ?`).run(user.id);
        db.prepare(`UPDATE "${SUPERADMIN_TABLES.user}" SET twoFactorEnabled = 0 WHERE id = ?`).run(user.id);
        db.prepare(`DELETE FROM "${SUPERADMIN_TABLES.session}" WHERE userId = ?`).run(user.id);
        db.prepare(`DELETE FROM ${SECOND_FACTOR_TABLE} WHERE user_id = ?`).run(user.id);
        endAgents(db, user.id);
        db.exec("RELEASE kamubase_two_factor_reset");
      } catch (err) {
        db.exec("ROLLBACK TO kamubase_two_factor_reset");
        db.exec("RELEASE kamubase_two_factor_reset");
        throw err;
      }
      return true;
    },
    carry(setCookies) {
      const session = sessionFromSetCookies(setCookies);
      if (session) markPassed(session.id, session.userId);
    },
  };

  return {
    auth,
    options,
    endpoints: endpointsOf(ba.api as unknown as Record<string, unknown>),
    members: () => (db.prepare(`${memberSelect} ORDER BY m.source <> 'env', m.invited_at, m.email`).all() as unknown as MemberRow[]).map(toMember),
    member,

    /**
     * Who the request's superadmin session belongs to, or null. Null too for
     * a session that still owes its second factor (`twoFactor.pending` has
     * it). Cross-site checks are the caller's.
     */
    async identify(headers) {
      const s = await sessionOf(headers);
      return s && (!s.twoFactor || passed(s.sessionId)) ? s : null;
    },

    session: (headers) => sessionOf(headers),

    add(by, rawEmail) {
      const email = normalizeEmail(rawEmail);
      if (!email) return "badEmail";
      const existing = member(email);
      if (existing && existing.status !== "expired") return "already";
      if (existing) db.prepare(`DELETE FROM ${SUPERADMINS_TABLE} WHERE email = ?`).run(email);
      db.prepare(`INSERT INTO ${SUPERADMINS_TABLE} (email, source, invited_by) VALUES (?, 'invite', ?)`).run(email, by);
      audit(by, "superadmin.add", email);
      send(email, mailTexts(email).mailInvite(site.name, by, doorUrl));
      return null;
    },

    remove(by, rawEmail) {
      const email = normalizeEmail(rawEmail);
      const target = email ? member(email) : null;
      if (!email || !target) return "notMember";
      if (target.source === "env") return "platform";
      if (count() <= 1) return "last";
      removeMember(email);
      audit(by, "superadmin.remove", email);
      return null;
    },

    /**
     * Makes KAMUBASE_OWNER_EMAILS superadmins at each boot. An address the
     * platform no longer names leaves at once (account and sessions too), so
     * a changed address never leaves the old one in charge. Never syncs down
     * to nobody: an empty list with no other superadmin keeps the current ones.
     */
    syncPlatform(emails) {
      const wanted = new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean));
      for (const email of wanted) if (!normalizeEmail(email)) throw new Error(`KAMUBASE_OWNER_EMAILS has a bad address: ${email}`);
      for (const email of wanted) {
        const m = member(email);
        if (m?.source === "env") continue;
        if (m) db.prepare(`UPDATE ${SUPERADMINS_TABLE} SET source = 'env' WHERE email = ?`).run(email);
        else db.prepare(`INSERT INTO ${SUPERADMINS_TABLE} (email, source) VALUES (?, 'env')`).run(email);
        audit("platform", "superadmin.platform_add", email);
      }
      const stale = (db.prepare(`SELECT email FROM ${SUPERADMINS_TABLE} WHERE source = 'env'`).all() as { email: string }[])
        .map((r) => r.email)
        .filter((e) => !wanted.has(e));
      const others = (db.prepare(`SELECT count(*) AS n FROM ${SUPERADMINS_TABLE} WHERE source <> 'env'`).get() as { n: number }).n;
      if (stale.length > 0 && wanted.size === 0 && others === 0) {
        console.warn("kamubase: KAMUBASE_OWNER_EMAILS is empty and no other superadmin exists; keeping the current ones");
        return;
      }
      for (const email of stale) {
        removeMember(email);
        audit("platform", "superadmin.platform_remove", email);
        console.log(`kamubase: ${email} is no longer in KAMUBASE_OWNER_EMAILS and is no longer a superadmin`);
      }
      if (count() === 0) console.warn("kamubase: the instance has no superadmin (KAMUBASE_OWNER_EMAILS is empty)");
    },

    hasPassword: (userId) =>
      db.prepare(`SELECT 1 FROM "${SUPERADMIN_TABLES.account}" WHERE userId = ? AND providerId = 'credential' AND password IS NOT NULL`).get(userId) !== undefined,
    endSessions: (userId) => {
      db.prepare(`DELETE FROM "${SUPERADMIN_TABLES.session}" WHERE userId = ?`).run(userId);
      // Agents act for the superadmin's sessions: they end with them.
      endAgents(db, userId);
    },
    twoFactor: twoFactorApi,
    count,
    savedLang,
    langOf: (email) => savedLang(email) ?? site.lang,
    setLang: (email, lang) => void db.prepare(`UPDATE ${SUPERADMINS_TABLE} SET lang = ? WHERE email = ?`).run(lang, email.toLowerCase()),
    doorUrl,
    send,
  };
}
