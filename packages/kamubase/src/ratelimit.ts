import type { DatabaseSync } from "node:sqlite";
import { toBase64Url } from "./bytes.ts";
import { host } from "./host.ts";

// One small rate limiter for the library and the apps.
//
// A limit is named by its caller ("sign-in link"), says what it counts by
// (the client's address, an account, a recipient address), how many in how
// long, and whether the window is fixed (counts reset at each window's
// start) or sliding (the last `per` seconds, exactly).
//
// Storage:
//   - durable (the default for limits `by: "recipient"`, which guard
//     outgoing mail): rows in `_kamubase_rate_limits`, one per counted hit,
//     with the key hashed (no address is kept). Machines stop when idle, so
//     a limit on mail must outlive the process. Rows older than the longest
//     window are pruned, and the table never holds more than
//     `DURABLE_MAX_ROWS` rows (the oldest go first).
//   - memory (the default otherwise): per limit at most `MEMORY_MAX_KEYS`
//     keys; past that, expired keys are dropped first, then the oldest.
//
// The client's address is what `clientKey` makes of the caller's IP: an
// IPv4 address as it is, an IPv6 address as its /64 (one subscriber's
// whole prefix), an IPv4-mapped IPv6 address as its IPv4 address.

export const RATE_LIMIT_TABLE = "_kamubase_rate_limits";
export const MEMORY_MAX_KEYS = 10_000;
export const DURABLE_MAX_ROWS = 50_000;

export type LimitBy = "client" | "network" | "account" | "recipient";

export interface LimitRule {
  /** Names the limit in code, logs and the docs ("sign-in link"). Unique per app. */
  name: string;
  by: LimitBy;
  /** At most this many ... */
  max: number;
  /** ... per this many seconds. */
  per: number;
  /** `fixed` (default): counts reset at the start of each window. `sliding`: the last `per` seconds. */
  window?: "fixed" | "sliding";
  /** Kept in SQLite across restarts. Default true for `by: "recipient"`, else false. */
  durable?: boolean;
}

/**
 * The library's own limits, in one place (AGENTS.md has the same table).
 * Refused: a 429 with Retry-After, except `logged client error`, which only
 * stops writing more 4xx rows of that client to the request log. The two
 * `link` limits by recipient count only links asked for successfully, and
 * every address alike (with an account or not), so their 429 tells nothing
 * about which addresses have accounts.
 */
export const LIBRARY_LIMITS = {
  /** R1: sign-in links to one address (the users' pool); a 429 says when the next one can be asked for. */
  link: { name: "sign-in link", by: "recipient", max: 3, per: 15 * 60, window: "sliding" },
  /** R1: asking for sign-in links, per client. */
  linkRequest: { name: "sign-in link request", by: "client", max: 10, per: 15 * 60 },
  /** R1: tries of an emailed code for one address (each code also takes at most 3), silently counted, 429 while over. */
  code: { name: "sign-in code", by: "recipient", max: 10, per: 15 * 60, window: "sliding" },
  /** R1: code sign-ins, per client. */
  codeRequest: { name: "sign-in code request", by: "client", max: 20, per: 15 * 60 },
  /** R3: password sign-ins, per client. */
  password: { name: "password sign-in", by: "client", max: 20, per: 5 * 60 },
  /** R3: wrong passwords for one address; while over, that address's password sign-in answers 429. Kept across restarts (a machine stopped when idle must not reset it). */
  failedPassword: { name: "failed password", by: "account", max: 10, per: 15 * 60, window: "sliding", durable: true },
  /** R3: password sign-ups, per client. */
  signUp: { name: "sign-up", by: "client", max: 10, per: 60 * 60 },
  /** Every other POST to /auth/* and /_/auth/* (sign-out, password changes), per client. */
  authRequest: { name: "auth request", by: "client", max: 60, per: 60 },
  /** R4: control panel links to one address (also /_/reauth); a 429 says when the next one can be asked for. */
  cpLink: { name: "control panel link", by: "recipient", max: 5, per: 15 * 60, window: "sliding" },
  /** R4: asking for control panel links, per client. */
  cpLinkRequest: { name: "control panel link request", by: "client", max: 5, per: 60 },
  /** R4: tries of the code in a control panel sign-in mail for one address (each code also takes at most 3), from any client; 429 while over, the same for any address. */
  cpSignInCode: { name: "control panel sign-in code", by: "recipient", max: 10, per: 15 * 60, window: "sliding" },
  /** R4: control panel code sign-ins, per client. */
  cpSignInCodeRequest: { name: "control panel sign-in code request", by: "client", max: 10, per: 5 * 60 },
  /** R4: control panel password sign-ins, per client. */
  cpPassword: { name: "control panel password", by: "client", max: 5, per: 60 },
  /** R4: wrong control panel passwords for one address; kept across restarts. */
  cpFailedPassword: { name: "control panel failed password", by: "account", max: 5, per: 15 * 60, window: "sliding", durable: true },
  /** two-step sign-in codes and backup codes at /_/two-factor (and confirming the setup), per client. */
  cpCode: { name: "control panel code", by: "client", max: 10, per: 5 * 60 },
  /** wrong codes for one superadmin, from any client; kept across restarts (a machine stopped when idle must not reset it). */
  cpFailedCode: { name: "control panel failed code", by: "account", max: 5, per: 15 * 60, window: "sliding", durable: true },
  /** R8: mail a superadmin's actions send (role invites, adding a superadmin, the test mail, confirmation links), per superadmin. */
  cpMail: { name: "control panel mail", by: "account", max: 20, per: 60 * 60, window: "sliding", durable: true },
  /** Agents: requests to /mcp per connection (one agent of one person). */
  agentRequest: { name: "agent request", by: "account", max: 60, per: 60 },
  /** Agents: requests to /mcp per person, all their agents together. */
  agentPerson: { name: "agent person", by: "account", max: 120, per: 60 },
  /** Agents: calls of tools that change something (scope write), per person, on top of the two above. */
  agentWrite: { name: "agent write", by: "account", max: 30, per: 60 },
  /** Agents: requests to /mcp without a valid token, per client. */
  agentUnauthorized: { name: "agent unauthorized", by: "client", max: 30, per: 60 },
  /** Agents: registering an agent (RFC 7591, open to anyone), per client. */
  agentRegistration: { name: "agent registration", by: "client", max: 10, per: 60 * 60 },
  /** Scheduled jobs: the platform's wake-up call POST /_cron/tick, per network (it can only run what is due anyway). */
  cronTick: { name: "cron tick", by: "network", max: 10, per: 60 },
  /** R12: 4xx answers of one client written to the request log; past it they are counted, not logged. */
  loggedClientError: { name: "logged client error", by: "client", max: 30, per: 10 * 60 },
} as const satisfies Record<string, LimitRule>;

/** `Config.limits` / tests: a named limit made looser or tighter. Code only, never from env. */
export type LimitOverrides = Readonly<Record<string, { max?: number; per?: number }>>;

export type LimitResult = { ok: true; remaining: number } | { ok: false; retryAfter: number };

/** One limit's counters, keyed by whatever the caller counts by. */
export interface Limiter {
  readonly rule: Readonly<Required<LimitRule>>;
  /** Counts one hit for `key` if it is within the limit. A refused hit is not counted. */
  take(key: string): LimitResult;
  /** Whether a hit would be allowed now, without counting one. */
  peek(key: string): LimitResult;
  /** Counts one hit whatever the count (a failure noticed after the fact). */
  hit(key: string): void;
  /** Forgets the key's hits (a success that clears earlier failures). */
  reset(key: string): void;
}

export function validateRule(rule: LimitRule): Required<LimitRule> {
  if (!/^[a-z0-9][a-z0-9 .:_-]{0,60}$/.test(rule.name)) throw new Error(`rateLimit: name "${rule.name}" must be lowercase words (a-z, 0-9, space, . : _ -)`);
  if (!["client", "network", "account", "recipient"].includes(rule.by)) throw new Error(`rateLimit ${rule.name}: by must be client, network, account or recipient`);
  if (!Number.isSafeInteger(rule.max) || rule.max < 1) throw new Error(`rateLimit ${rule.name}: max must be a whole number of at least 1`);
  if (!Number.isSafeInteger(rule.per) || rule.per < 1 || rule.per > 7 * 86400) throw new Error(`rateLimit ${rule.name}: per must be 1 to 604800 seconds`);
  const window = rule.window ?? "fixed";
  if (window !== "fixed" && window !== "sliding") throw new Error(`rateLimit ${rule.name}: window must be fixed or sliding`);
  return { name: rule.name, by: rule.by, max: rule.max, per: rule.per, window, durable: rule.durable ?? rule.by === "recipient" };
}

/**
 * The key a client is counted by: IPv4 as is, IPv6 by its /64, an
 * IPv4-mapped IPv6 address by its IPv4 address. Unknown (no address at
 * all, which only an in-process test request has): one shared key.
 */
export function clientKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  const bare = ip.trim().replace(/^\[|\]$/g, "").replace(/%.*$/, "");
  const family = host().isIP(bare);
  if (family === 4) return bare;
  if (family !== 6) return "unknown";
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(bare);
  if (mapped) return mapped[1]!;
  return `${expandIpv6(bare).slice(0, 4).join(":")}::/64`;
}

/**
 * The key a client's network is counted by, wider than `clientKey`: an
 * IPv4 address by its /24, an IPv6 address by its /48 (one site's
 * allocation), an IPv4-mapped IPv6 address by the IPv4 /24. For a limit
 * that one host renting many addresses must not get around.
 */
export function networkKey(ip: string | undefined): string {
  const key = clientKey(ip);
  if (key === "unknown") return key;
  const v4 = /^(\d+\.\d+\.\d+)\.\d+$/.exec(key);
  if (v4) return `${v4[1]}.0/24`;
  return `${key.split(":").slice(0, 3).join(":")}::/48`;
}

/** The eight groups of an IPv6 address, lowercase, without leading zeros. */
function expandIpv6(ip: string): string[] {
  let text = ip.toLowerCase();
  // A trailing dotted IPv4 part is two groups.
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    text = text.slice(0, v4.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, tail] = text.split("::") as [string, string | undefined];
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const fill = tail === undefined ? [] : new Array(8 - left.length - right.length).fill("0");
  return [...left, ...fill, ...right].map((g) => Number.parseInt(g || "0", 16).toString(16));
}

/** How an account or a recipient is counted: lowercase and trimmed (an address), so case does not buy a fresh count. */
export const normalizeKey = (key: string): string => key.trim().toLowerCase().slice(0, 320);

export interface LimitStore {
  limiter(rule: LimitRule): Limiter;
  close(): void;
}

export function createLimitStore(db: DatabaseSync, overrides: LimitOverrides = {}, now: () => number = Date.now): LimitStore {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${RATE_LIMIT_TABLE} (
       name TEXT NOT NULL,
       key TEXT NOT NULL,
       at INTEGER NOT NULL
     );
     CREATE INDEX IF NOT EXISTS ${RATE_LIMIT_TABLE}_key ON ${RATE_LIMIT_TABLE} (name, key, at);
     CREATE INDEX IF NOT EXISTS ${RATE_LIMIT_TABLE}_at ON ${RATE_LIMIT_TABLE} (at);`,
  );
  const insert = db.prepare(`INSERT INTO ${RATE_LIMIT_TABLE} (name, key, at) VALUES (?, ?, ?)`);
  const since = db.prepare(`SELECT count(*) AS n, min(at) AS first FROM ${RATE_LIMIT_TABLE} WHERE name = ? AND key = ? AND at >= ?`);
  const forget = db.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE name = ? AND key = ?`);
  const older = db.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE at < ?`);
  const total = db.prepare(`SELECT count(*) AS n FROM ${RATE_LIMIT_TABLE}`);
  const trim = db.prepare(`DELETE FROM ${RATE_LIMIT_TABLE} WHERE rowid IN (SELECT rowid FROM ${RATE_LIMIT_TABLE} ORDER BY at LIMIT ?)`);
  let longest = 0;
  let inserts = 0;
  const prune = () => {
    if (!db.isOpen) return;
    older.run(now() - longest * 1000);
    const n = (total.get() as { n: number }).n;
    if (n > DURABLE_MAX_ROWS) trim.run(n - DURABLE_MAX_ROWS);
  };
  const names = new Set<string>();

  return {
    limiter(given) {
      const o = overrides[given.name];
      const rule = validateRule({ ...given, ...(o?.max !== undefined ? { max: o.max } : {}), ...(o?.per !== undefined ? { per: o.per } : {}) });
      if (names.has(rule.name)) throw new Error(`rateLimit: a limit named "${rule.name}" exists already`);
      names.add(rule.name);
      const perMs = rule.per * 1000;
      // Where the counted window starts, and when the oldest counted hit stops counting.
      const windowStart = (t: number) => (rule.window === "fixed" ? Math.floor(t / perMs) * perMs : t - perMs + 1);
      const retryOf = (t: number, first: number) => Math.max(1, Math.ceil(((rule.window === "fixed" ? Math.floor(t / perMs) * perMs : first) + perMs - t) / 1000));

      if (rule.durable) {
        longest = Math.max(longest, rule.per);
        const hashed = (key: string) => toBase64Url(host().crypto.sha256(`${rule.name}\n${key}`)).slice(0, 22);
        const state = (key: string, t: number) => since.get(rule.name, hashed(key), windowStart(t)) as { n: number; first: number | null };
        const result = (n: number, first: number | null, t: number): LimitResult =>
          n < rule.max ? { ok: true, remaining: rule.max - n - 1 } : { ok: false, retryAfter: retryOf(t, first ?? t) };
        const add = (key: string, t: number) => {
          insert.run(rule.name, hashed(key), t);
          if (++inserts % 100 === 0) prune();
        };
        return {
          rule,
          take(key) {
            const t = now();
            const s = state(key, t);
            const r = result(s.n, s.first, t);
            if (r.ok) add(key, t);
            return r;
          },
          peek(key) {
            const t = now();
            const s = state(key, t);
            return result(s.n, s.first, t);
          },
          hit(key) {
            add(key, now());
          },
          reset(key) {
            forget.run(rule.name, hashed(key));
          },
        };
      }

      // In memory: a list of hit times per key (at most `max` of them are kept).
      const keys = new Map<string, number[]>();
      const live = (key: string, t: number): number[] => {
        const from = windowStart(t);
        const times = (keys.get(key) ?? []).filter((at) => at >= from);
        if (times.length) keys.set(key, times);
        else keys.delete(key);
        return times;
      };
      const make = (key: string, times: number[]) => {
        if (!keys.has(key) && keys.size >= MEMORY_MAX_KEYS) {
          const t = now();
          for (const k of [...keys.keys()]) live(k, t);
          // Still full: the oldest key goes (Map keeps insertion order).
          while (keys.size >= MEMORY_MAX_KEYS) keys.delete(keys.keys().next().value!);
        }
        keys.set(key, times);
      };
      const result = (times: number[], t: number): LimitResult =>
        times.length < rule.max ? { ok: true, remaining: rule.max - times.length - 1 } : { ok: false, retryAfter: retryOf(t, times[0] ?? t) };
      return {
        rule,
        take(key) {
          const t = now();
          const times = live(key, t);
          const r = result(times, t);
          if (r.ok) make(key, [...times, t]);
          return r;
        },
        peek(key) {
          const t = now();
          return result(live(key, t), t);
        },
        hit(key) {
          const t = now();
          make(key, [...live(key, t), t].slice(-rule.max));
        },
        reset(key) {
          keys.delete(key);
        },
      };
    },
    close: prune,
  };
}
