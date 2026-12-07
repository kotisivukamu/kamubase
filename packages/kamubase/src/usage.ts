import type { DatabaseSync } from "node:sqlite";

// The lightest usage tracking that answers "how is this used?" in the
// control plane, all in SQLite on the volume:
//   - `_kamubase_usage_daily` (day, metric, n): requests, errors (5xx), slow
//     requests (over 1 s), sign-ups, sign-ins. No person in it. Counted in
//     memory and written once a minute (and at close). Kept 400 days.
//   - `_kamubase_active_daily` (day, user_id): who was signed in on a day,
//     for "active users"; the user id only, gone with the account. Kept 90 days.
//   - `_kamubase_request_log`: the latest 500 failed (4xx except 404, 5xx) or
//     slow requests: time, method, route (tokens in paths masked), status,
//     duration, and for a 5xx the error's message. No query string, no IP,
//     no user.

export const USAGE_TABLE = "_kamubase_usage_daily";
export const ACTIVE_TABLE = "_kamubase_active_daily";
export const REQUEST_LOG_TABLE = "_kamubase_request_log";
export const USAGE_KEEP_DAYS = 400;
export const ACTIVE_KEEP_DAYS = 90;
export const REQUEST_LOG_KEEP = 500;
export const SLOW_MS = 1000;
const FLUSH_MS = 60_000;

export type Metric = "requests" | "errors" | "slow" | "sign_ups" | "sign_ins";
export const METRICS: readonly Metric[] = ["requests", "errors", "slow", "sign_ups", "sign_ins"];

export interface DayUsage {
  day: string;
  metrics: Record<Metric, number>;
  active: number;
}

export interface RequestLogRow {
  id: number;
  at: string;
  method: string;
  path: string;
  status: number;
  ms: number;
  error: string | null;
}

export interface Usage {
  count(metric: Metric, n?: number): void;
  /** A signed-in user made a request today. Written once per user per day per process. */
  active(userId: string): void;
  /** Counts a request; a failed or slow one is also logged unless `log` is false (a client over its share of the log). */
  request(method: string, path: string, status: number, ms: number, error?: string, log?: boolean): void;
  flush(): void;
  /** The last `days` days, oldest first, today included. */
  daily(days: number): DayUsage[];
  recentRequests(limit: number, onlyErrors?: boolean): RequestLogRow[];
  close(): void;
}

/** A path as logged: long token-like segments (confirmation links, file keys) masked. */
export function maskPath(path: string): string {
  return path
    .split("/")
    .map((s) => (s.length >= 16 && /^[A-Za-z0-9_.~-]+$/.test(s) && (/\d/.test(s) || (/[a-z]/.test(s) && /[A-Z]/.test(s))) ? ":token" : s))
    .join("/")
    .slice(0, 300);
}

const today = () => new Date().toISOString().slice(0, 10);

export function createUsage(db: DatabaseSync, userPool: boolean): Usage {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${USAGE_TABLE} (
       day TEXT NOT NULL, metric TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, metric)
     );
     CREATE TABLE IF NOT EXISTS ${ACTIVE_TABLE} (
       day TEXT NOT NULL,
       user_id TEXT NOT NULL${userPool ? " REFERENCES user(id) ON DELETE CASCADE" : ""},
       PRIMARY KEY (day, user_id)
     );
     CREATE TABLE IF NOT EXISTS ${REQUEST_LOG_TABLE} (
       id INTEGER PRIMARY KEY,
       at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
       method TEXT NOT NULL, path TEXT NOT NULL, status INTEGER NOT NULL, ms INTEGER NOT NULL, error TEXT
     );`,
  );
  const pending = new Map<Metric, number>();
  let seenDay = today();
  let seen = new Set<string>();
  const add = db.prepare(`INSERT INTO ${USAGE_TABLE} (day, metric, n) VALUES (?, ?, ?) ON CONFLICT (day, metric) DO UPDATE SET n = n + excluded.n`);
  const activeInsert = db.prepare(`INSERT OR IGNORE INTO ${ACTIVE_TABLE} (day, user_id) VALUES (?, ?)`);
  const logInsert = db.prepare(`INSERT INTO ${REQUEST_LOG_TABLE} (method, path, status, ms, error) VALUES (?, ?, ?, ?, ?)`);
  const logPrune = db.prepare(`DELETE FROM ${REQUEST_LOG_TABLE} WHERE id <= (SELECT max(id) FROM ${REQUEST_LOG_TABLE}) - ?`);
  const prune = () => {
    db.prepare(`DELETE FROM ${USAGE_TABLE} WHERE day < date('now', '-${USAGE_KEEP_DAYS} days')`).run();
    db.prepare(`DELETE FROM ${ACTIVE_TABLE} WHERE day < date('now', '-${ACTIVE_KEEP_DAYS} days')`).run();
  };
  prune();

  const flush = () => {
    if (!db.isOpen || pending.size === 0) return;
    const day = today();
    for (const [metric, n] of pending) add.run(day, metric, n);
    pending.clear();
  };
  const timer = setInterval(() => {
    flush();
    if (today() !== seenDay) {
      seenDay = today();
      seen = new Set();
      prune();
    }
  }, FLUSH_MS);
  timer.unref?.();

  return {
    count(metric, n = 1) {
      pending.set(metric, (pending.get(metric) ?? 0) + n);
    },
    active(userId) {
      const day = today();
      if (day !== seenDay) {
        seenDay = day;
        seen = new Set();
      }
      if (seen.has(userId)) return;
      seen.add(userId);
      try {
        activeInsert.run(day, userId);
      } catch {
        // The account went in the meantime (foreign key): nothing to count.
      }
    },
    request(method, path, status, ms, error, log = true) {
      pending.set("requests", (pending.get("requests") ?? 0) + 1);
      if (status >= 500) pending.set("errors", (pending.get("errors") ?? 0) + 1);
      if (ms >= SLOW_MS) pending.set("slow", (pending.get("slow") ?? 0) + 1);
      if (log && (status >= 500 || (status >= 400 && status !== 404) || ms >= SLOW_MS)) {
        logInsert.run(method, maskPath(path), status, Math.round(ms), error ? error.slice(0, 500) : null);
        logPrune.run(REQUEST_LOG_KEEP);
      }
    },
    flush,
    daily(days) {
      flush();
      const from = new Date(Date.now() - (days - 1) * 86400_000).toISOString().slice(0, 10);
      const rows = db.prepare(`SELECT day, metric, n FROM ${USAGE_TABLE} WHERE day >= ?`).all(from) as { day: string; metric: Metric; n: number }[];
      const active = db.prepare(`SELECT day, count(*) AS n FROM ${ACTIVE_TABLE} WHERE day >= ? GROUP BY day`).all(from) as { day: string; n: number }[];
      const out: DayUsage[] = [];
      for (let i = days - 1; i >= 0; i--) {
        const day = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
        const metrics = Object.fromEntries(METRICS.map((m) => [m, 0])) as Record<Metric, number>;
        for (const r of rows) if (r.day === day && r.metric in metrics) metrics[r.metric] = r.n;
        out.push({ day, metrics, active: active.find((a) => a.day === day)?.n ?? 0 });
      }
      return out;
    },
    recentRequests(limit, onlyErrors = false) {
      return db
        .prepare(`SELECT * FROM ${REQUEST_LOG_TABLE} ${onlyErrors ? "WHERE status >= 500" : ""} ORDER BY id DESC LIMIT ?`)
        .all(limit) as unknown as RequestLogRow[];
    },
    close() {
      clearInterval(timer);
      flush();
    },
  };
}
