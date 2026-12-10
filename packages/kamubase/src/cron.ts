import type { DatabaseSync } from "node:sqlite";
import type { Localized } from "./mcp.ts";
import { type CronSchedule, nextDue, parseSchedule, type Schedule, scheduleKey } from "./schedule.ts";

// Scheduled jobs (`app.cron`). An instance runs on one machine that stops
// when idle, so a timer in the process cannot be the whole answer:
//
//   - while the machine is up, one timer (unref'd) waits for the next due
//     time and runs what is due;
//   - while it sleeps, the platform calls the public `POST /_cron/tick` at
//     the time the instance last told it (`next`), which wakes the machine
//     and runs what is due, answering at once.
//
// Due times come from the schedule, never from "last run + interval": a
// job that fell due while the machine slept runs once when it wakes (no
// backlog), and the next time is the schedule's next after now. A job
// never runs twice at once; a run still going when the job is due again
// skips that time. State is in `_kamubase_cron_jobs` (next due time per
// job) and `_kamubase_cron_runs` (the last CRON_HISTORY runs per job), both
// hidden like every `_` table and in the snapshot.

export const CRON_JOBS_TABLE = "_kamubase_cron_jobs";
export const CRON_RUNS_TABLE = "_kamubase_cron_runs";
/** Runs kept per job. */
export const CRON_HISTORY = 50;
/** A handler's time when the job does not say (`timeoutSeconds`). */
export const CRON_DEFAULT_TIMEOUT_SECONDS = 60;
/** The most `timeoutSeconds` may be. */
export const CRON_MAX_TIMEOUT_SECONDS = 600;
/** How long a stop (SIGTERM) waits for running jobs before closing: well inside the machine's 20 s kill timeout, leaving the backup add-on its final upload. */
export const CRON_SHUTDOWN_GRACE_MS = 5_000;
/** The public wake-up endpoint the platform calls (POST, no body). */
export const CRON_TICK_PATH = "/_cron/tick";
/** Error texts kept per run. */
export const CRON_ERROR_MAX = 500;
/** The longest the timer waits before looking again (the clock may have moved). */
const MAX_WAIT_MS = 3_600_000;

export type CronTrigger = "schedule" | "tick" | "manual";
export type CronStatus = "running" | "ok" | "error" | "timeout" | "interrupted";

/** Time and timers, replaceable in tests. The default timers are unref'd: they never keep the process alive. */
export interface CronClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: CronClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => {
    const timer: unknown = setTimeout(fn, ms);
    // Node's timers can be unref'd; a browser's are plain numbers.
    (timer as { unref?: () => void }).unref?.();
    return timer;
  },
  clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface CronLog {
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/** What a job's handler gets: the app's things, no request. `C` is the app-specific part (db, mail, storage, secrets). */
export interface CronRun {
  /** The job's name. */
  name: string;
  /** Aborted at the job's timeout and when the instance stops: stop work and return (see AGENTS.md on what cannot be cancelled). */
  signal: AbortSignal;
  /** The due time this run is for (for a manual run, when it was asked). */
  dueAt: Date;
  /** What started it: the in-process timer, the platform's tick, or a superadmin's "run now". */
  trigger: CronTrigger;
  /** Lines in the machine's log, prefixed with the job. Never a secret or a person's data. */
  log: CronLog;
  /** Records in the audit trail, actor `cron: <name>`. */
  audit(action: string, target?: string, detail?: string): void;
}

export interface CronDefinition<C = unknown> {
  /** `[a-z][a-z0-9_-]*`, at most 48 characters, unique in the app. */
  name: string;
  /** What people see in the control plane (`{ fi, en, sv }` or one string). */
  title?: Localized;
  schedule: CronSchedule;
  handler(ctx: C & CronRun): void | Promise<void>;
  /** Default 60, at most 600. The run is recorded as timed out then and its signal aborted. */
  timeoutSeconds?: number;
}

export interface CronJobView {
  name: string;
  title?: Localized;
  schedule: Schedule;
  timeoutSeconds: number;
  nextDue: number | null;
  running: boolean;
  last: CronRunRow | null;
}

export interface CronRunRow {
  id: number;
  job: string;
  trigger: CronTrigger;
  dueAt: string | null;
  startedAt: string;
  endedAt: string | null;
  status: CronStatus;
  error: string | null;
  durationMs: number | null;
}

interface Job {
  def: CronDefinition<any>;
  schedule: Schedule;
  timeoutMs: number;
}

interface Running {
  promise: Promise<void>;
  abort: AbortController;
  runId: number;
}

export interface Cron {
  define(def: CronDefinition<any>): void;
  /** Called once, when the app starts serving: writes each job's next due time, forgets jobs no longer declared. */
  seal(): void;
  /** Starts the in-process timer (listen()). */
  start(): void;
  /** Runs what is due, without waiting for it; the next due time over all jobs (ms) or null. */
  tick(trigger: Exclude<CronTrigger, "manual">): number | null;
  /** Starts one job now, whatever its schedule. */
  runNow(name: string): "started" | "running" | "unknown";
  /** The earliest next due time, or null without jobs. */
  next(): number | null;
  jobs(): CronJobView[];
  history(name: string, limit?: number): CronRunRow[];
  /** Resolves when no job is running (tests). */
  idle(): Promise<void>;
  /** Stops the timer and waits up to `graceMs` for running jobs (their signals aborted). */
  drain(graceMs: number): Promise<void>;
  /** Stops the timer; a run still going is recorded interrupted. Synchronous, before the database closes. */
  stop(): void;
  readonly count: number;
}

export interface CronOptions<C> {
  db: DatabaseSync;
  clock?: CronClock;
  /** The app's part of a handler's context. */
  context: () => C;
  /** Records an audit row for a job (`cron: <name>` as the actor). */
  audit(job: string, action: string, target?: string, detail?: string): void;
  /** Blanks secret values out of an error text before it is stored or logged. */
  redact(text: string): string;
}

const NAME = /^[a-z][a-z0-9_-]{0,47}$/;
const iso = (ms: number) => new Date(ms).toISOString();

export function ensureCronTables(db: DatabaseSync): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${CRON_JOBS_TABLE} (
       name TEXT PRIMARY KEY,
       schedule TEXT NOT NULL,
       next_due_at TEXT NOT NULL
     );
     CREATE TABLE IF NOT EXISTS ${CRON_RUNS_TABLE} (
       id INTEGER PRIMARY KEY,
       job TEXT NOT NULL,
       trigger TEXT NOT NULL,
       due_at TEXT,
       started_at TEXT NOT NULL,
       ended_at TEXT,
       status TEXT NOT NULL,
       error TEXT,
       duration_ms INTEGER
     );
     CREATE INDEX IF NOT EXISTS ${CRON_RUNS_TABLE}_job ON ${CRON_RUNS_TABLE} (job, id);`,
  );
}

export function createCron<C>(o: CronOptions<C>): Cron {
  const { db } = o;
  const clock = o.clock ?? systemClock;
  ensureCronTables(db);
  // One machine per volume: a run left 'running' is one the previous process never finished (a crash, a kill).
  db.prepare(`UPDATE ${CRON_RUNS_TABLE} SET status = 'interrupted', ended_at = ?, error = coalesce(error, 'The instance stopped during the run') WHERE status = 'running'`).run(
    iso(clock.now()),
  );

  const jobs = new Map<string, Job>();
  const running = new Map<string, Running>();
  let sealed = false;
  let started = false;
  let stopped = false;
  let timer: unknown;

  const open = () => db.isOpen;
  const dueOf = (name: string): number | null => {
    const row = db.prepare(`SELECT next_due_at FROM ${CRON_JOBS_TABLE} WHERE name = ?`).get(name) as { next_due_at: string } | undefined;
    return row ? Date.parse(row.next_due_at) : null;
  };
  const setDue = (name: string, at: number) => db.prepare(`UPDATE ${CRON_JOBS_TABLE} SET next_due_at = ? WHERE name = ?`).run(iso(at), name);
  const logOf = (name: string): CronLog => ({
    info: (...a) => console.log(`kamubase: cron ${name}:`, ...a),
    warn: (...a) => console.warn(`kamubase: cron ${name}:`, ...a),
    error: (...a) => console.error(`kamubase: cron ${name}:`, ...a),
  });
  const message = (err: unknown) => o.redact(err instanceof Error ? err.message || err.name : String(err)).slice(0, CRON_ERROR_MAX);

  /** Writes a run's end, once: a run already marked (interrupted at stop) stays as it is. */
  const finish = (id: number, startedAt: number, status: CronStatus, error: string | null) => {
    if (!open()) return;
    try {
      const end = clock.now();
      db.prepare(`UPDATE ${CRON_RUNS_TABLE} SET status = ?, error = ?, ended_at = ?, duration_ms = ? WHERE id = ? AND status = 'running'`).run(status, error, iso(end), end - startedAt, id);
    } catch (err) {
      console.error("kamubase: cron: recording a run failed:", err);
    }
  };

  const start = (job: Job, trigger: CronTrigger, dueAt: number): boolean => {
    const name = job.def.name;
    if (running.has(name) || !open()) return false;
    const startedAt = clock.now();
    const id = Number(
      db.prepare(`INSERT INTO ${CRON_RUNS_TABLE} (job, trigger, due_at, started_at, status) VALUES (?, ?, ?, ?, 'running')`).run(name, trigger, iso(dueAt), iso(startedAt)).lastInsertRowid,
    );
    db.prepare(
      `DELETE FROM ${CRON_RUNS_TABLE} WHERE job = ? AND id <= (SELECT id FROM ${CRON_RUNS_TABLE} WHERE job = ? ORDER BY id DESC LIMIT 1 OFFSET ${CRON_HISTORY})`,
    ).run(name, name);
    const abort = new AbortController();
    const log = logOf(name);
    const promise = (async () => {
      let handle: unknown;
      try {
        const ctx = Object.assign({}, o.context(), {
          name,
          signal: abort.signal,
          dueAt: new Date(dueAt),
          trigger,
          log,
          audit: (action: string, target?: string, detail?: string) => o.audit(name, action, target, detail),
        } satisfies CronRun);
        const work = Promise.resolve()
          .then(() => job.def.handler(ctx))
          .then(
            () => ({ status: "ok" as const, error: null }),
            (err: unknown) => ({ status: "error" as const, error: message(err) }),
          );
        const timeout = new Promise<"timeout">((resolve) => {
          handle = clock.setTimeout(() => resolve("timeout"), job.timeoutMs);
        });
        const first = await Promise.race([work, timeout]);
        if (first === "timeout") {
          abort.abort(new Error(`cron ${name}: timed out`));
          finish(id, startedAt, "timeout", `Did not finish in ${job.timeoutMs / 1000} s`);
          log.error(`did not finish in ${job.timeoutMs / 1000} s; its signal is aborted, and it does not run again until this run has returned`);
          // Promises cannot be cancelled: the lock holds until the handler really returns.
          const late = await work;
          log.warn(`the timed-out run returned after all (${late.status}${late.error ? `: ${late.error}` : ""})`);
          return;
        }
        // A handler that gave up because the instance is stopping did not fail: it was interrupted.
        if (first.status === "error" && stopped && abort.signal.aborted) {
          finish(id, startedAt, "interrupted", "The instance stopped during the run");
          return;
        }
        if (first.status === "error") log.error(`failed: ${first.error}`);
        finish(id, startedAt, first.status, first.error);
      } catch (err) {
        // Only the library's own steps can land here (the context); never the app's crash.
        log.error("could not run:", err);
        finish(id, startedAt, "error", message(err));
      } finally {
        if (handle !== undefined) clock.clearTimeout(handle);
        running.delete(name);
        arm();
      }
    })();
    running.set(name, { promise, abort, runId: id });
    return true;
  };

  const tick = (trigger: Exclude<CronTrigger, "manual">): number | null => {
    if (!sealed || stopped || !open()) return next();
    const now = clock.now();
    for (const job of jobs.values()) {
      const due = dueOf(job.def.name);
      if (due === null || due > now) continue;
      // From the schedule, after now: whatever was missed while asleep runs once.
      setDue(job.def.name, nextDue(job.schedule, now));
      if (running.has(job.def.name)) {
        logOf(job.def.name).warn("still running from before; this due time is skipped");
        continue;
      }
      start(job, trigger, due);
    }
    arm();
    return next();
  };

  const next = (): number | null => {
    if (!open() || jobs.size === 0) return null;
    const row = db.prepare(`SELECT min(next_due_at) AS at FROM ${CRON_JOBS_TABLE}`).get() as { at: string | null };
    return row.at ? Date.parse(row.at) : null;
  };

  function arm() {
    if (timer !== undefined) {
      clock.clearTimeout(timer);
      timer = undefined;
    }
    if (!started || stopped) return;
    const at = next();
    if (at === null) return;
    const wait = Math.min(Math.max(at - clock.now(), 0), MAX_WAIT_MS);
    timer = clock.setTimeout(() => {
      timer = undefined;
      try {
        tick("schedule");
      } catch (err) {
        console.error("kamubase: cron: the scheduler failed:", err);
        arm();
      }
    }, wait);
  }

  const rowOf = (r: Record<string, unknown>): CronRunRow => ({
    id: r.id as number,
    job: r.job as string,
    trigger: r.trigger as CronTrigger,
    dueAt: r.due_at as string | null,
    startedAt: r.started_at as string,
    endedAt: r.ended_at as string | null,
    status: r.status as CronStatus,
    error: r.error as string | null,
    durationMs: r.duration_ms as number | null,
  });
  const history = (name: string, limit = CRON_HISTORY): CronRunRow[] =>
    open() ? (db.prepare(`SELECT * FROM ${CRON_RUNS_TABLE} WHERE job = ? ORDER BY id DESC LIMIT ?`).all(name, limit) as Record<string, unknown>[]).map(rowOf) : [];

  return {
    get count() {
      return jobs.size;
    },
    define(def) {
      if (sealed) throw new Error(`app.cron(${def?.name}): declare jobs when the app is made, before it serves a request`);
      if (typeof def?.name !== "string" || !NAME.test(def.name)) throw new Error(`app.cron: name must match ${NAME} (lowercase, digits, - and _), not ${JSON.stringify(def?.name)}`);
      if (jobs.has(def.name)) throw new Error(`app.cron(${def.name}): a job of that name is already declared`);
      if (typeof def.handler !== "function") throw new Error(`app.cron(${def.name}): handler must be a function`);
      const seconds = def.timeoutSeconds ?? CRON_DEFAULT_TIMEOUT_SECONDS;
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > CRON_MAX_TIMEOUT_SECONDS) {
        throw new Error(`app.cron(${def.name}): timeoutSeconds must be a whole number from 1 to ${CRON_MAX_TIMEOUT_SECONDS}`);
      }
      jobs.set(def.name, { def, schedule: parseSchedule(def.schedule, def.name), timeoutMs: seconds * 1000 });
    },
    seal() {
      if (sealed) return;
      sealed = true;
      const now = clock.now();
      const known = new Map(
        (db.prepare(`SELECT name, schedule FROM ${CRON_JOBS_TABLE}`).all() as { name: string; schedule: string }[]).map((r) => [r.name, r.schedule]),
      );
      for (const [name, job] of jobs) {
        const key = scheduleKey(job.schedule);
        if (known.get(name) === key) continue;
        // New, or its schedule changed: due at the schedule's next time, never at once.
        db.prepare(`INSERT INTO ${CRON_JOBS_TABLE} (name, schedule, next_due_at) VALUES (?, ?, ?) ON CONFLICT (name) DO UPDATE SET schedule = excluded.schedule, next_due_at = excluded.next_due_at`).run(
          name,
          key,
          iso(nextDue(job.schedule, now)),
        );
      }
      // A job taken out of the code goes with its history.
      for (const name of known.keys()) {
        if (jobs.has(name)) continue;
        db.prepare(`DELETE FROM ${CRON_JOBS_TABLE} WHERE name = ?`).run(name);
        db.prepare(`DELETE FROM ${CRON_RUNS_TABLE} WHERE job = ?`).run(name);
      }
    },
    start() {
      if (started) return;
      started = true;
      // What fell due while the machine slept runs now, once.
      tick("schedule");
    },
    tick,
    runNow(name) {
      const job = jobs.get(name);
      if (!job || !sealed) return "unknown";
      if (stopped) return "running";
      return start(job, "manual", clock.now()) ? "started" : "running";
    },
    next,
    jobs: () =>
      [...jobs.values()].map((j) => ({
        name: j.def.name,
        title: j.def.title,
        schedule: j.schedule,
        timeoutSeconds: j.timeoutMs / 1000,
        nextDue: open() ? dueOf(j.def.name) : null,
        running: running.has(j.def.name),
        last: history(j.def.name, 1)[0] ?? null,
      })),
    history,
    async idle() {
      while (running.size > 0) await Promise.all([...running.values()].map((r) => r.promise));
    },
    async drain(graceMs) {
      stopped = true;
      arm();
      if (running.size === 0) return;
      for (const r of running.values()) r.abort.abort(new Error("The instance is stopping"));
      let handle: unknown;
      await Promise.race([
        Promise.all([...running.values()].map((r) => r.promise)),
        new Promise<void>((resolve) => {
          handle = clock.setTimeout(resolve, graceMs);
        }),
      ]);
      clock.clearTimeout(handle);
    },
    stop() {
      stopped = true;
      arm();
      for (const r of running.values()) {
        r.abort.abort(new Error("The instance is stopping"));
        if (open()) {
          db.prepare(`UPDATE ${CRON_RUNS_TABLE} SET status = 'interrupted', ended_at = ?, error = 'The instance stopped during the run' WHERE id = ? AND status = 'running'`).run(
            iso(clock.now()),
            r.runId,
          );
        }
      }
    },
  };
}
