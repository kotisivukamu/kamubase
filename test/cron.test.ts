// Scheduled jobs (app.cron, AGENTS.md "Scheduled jobs"): due times from the
// schedule in UTC or a named zone with DST, once on wake, no overlap,
// timeouts, errors, interrupted runs, the public tick endpoint, the public
// description, hidden tables, the control plane's page and shutdown. All on a
// fake clock.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type App, type CronClock, type CronJob, createApp, describeSchedule, nextDue, parseSchedule } from "../packages/kamubase/dist/index.js";
import { createCron } from "../packages/kamubase/dist/cron.js";
import { browser, type Mail, superadminSignIn, userSignIn } from "./helpers.ts";

const BASE = "https://app.example.fi";
const OWNER = "omistaja@example.fi";
const at = (iso: string) => Date.parse(iso);
const isoOf = (ms: number) => new Date(ms).toISOString();
const flush = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
};

/** Time that moves only when told to; timers fire in order as it passes them. */
class FakeClock implements CronClock {
  private timers = new Map<number, { at: number; fn: () => void }>();
  private id = 0;
  t: number;
  constructor(t: number) {
    this.t = t;
  }
  now = () => this.t;
  setTimeout = (fn: () => void, ms: number) => {
    const id = ++this.id;
    this.timers.set(id, { at: this.t + ms, fn });
    return id;
  };
  clearTimeout = (h: unknown) => void this.timers.delete(h as number);
  get pending() {
    return this.timers.size;
  }
  async advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const next = [...this.timers].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) break;
      this.t = Math.max(this.t, next[1].at);
      this.timers.delete(next[0]);
      next[1].fn();
      await flush();
    }
    this.t = end;
    await flush();
  }
}

/** A promise to finish by hand. */
function gate() {
  let open!: () => void;
  const promise = new Promise<void>((r) => (open = r));
  return { promise, open };
}

async function setup(jobs: CronJob[], clock: FakeClock, opts: { dataDir?: string; env?: Record<string, string>; limits?: Record<string, { max: number }> } = {}) {
  const mail: Mail[] = [];
  const app = await createApp({
    clock,
    env: opts.env ?? {},
    config: {
      dataDir: opts.dataDir ?? mkdtempSync(join(tmpdir(), "kamubase-cron-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: ["https://example.fi"],
      instanceId: "",
      ownerEmails: [OWNER],
      limits: opts.limits,
    },
    sendEmail: async (m) => void mail.push(m),
  });
  for (const job of jobs) app.cron(job);
  // The app starts serving now (the jobs' first due times are set from here).
  if (jobs.length) await app.fetch(new Request(`${BASE}/healthz`));
  const call = browser(app, BASE);
  // The platform: no Origin, no cookie.
  const tick = (init: { origin?: string; body?: string; method?: string; headers?: Record<string, string> } = {}) =>
    app.fetch(
      new Request(`${BASE}/_cron/tick`, {
        method: init.method ?? "POST",
        body: init.body,
        headers: { host: new URL(BASE).host, ...(init.origin ? { origin: init.origin } : {}), ...init.headers },
      }),
    );
  return { app, mail, call, tick };
}
const runsOf = (app: App, job: string) => app.db.prepare("SELECT status, trigger, due_at, error FROM _kamubase_cron_runs WHERE job = ? ORDER BY id").all(job) as { status: string; trigger: string; due_at: string; error: string | null }[];

// ---------- Schedules ----------

test("schedule forms: intervals anchored to the epoch in UTC, wall-clock times in a named zone, days", () => {
  const every15 = parseSchedule({ every: "15m" }, "j");
  assert.equal(isoOf(nextDue(every15, at("2026-12-07T10:07:30Z"))), "2026-12-07T10:15:00.000Z");
  assert.equal(isoOf(nextDue(every15, at("2026-12-07T10:15:00Z"))), "2026-12-07T10:30:00.000Z", "strictly after");
  assert.equal(isoOf(nextDue(parseSchedule({ every: "1h" }, "j"), at("2026-12-07T10:07:00Z"))), "2026-12-07T11:00:00.000Z");
  assert.equal(isoOf(nextDue(parseSchedule({ every: "1d" }, "j"), at("2026-12-07T10:07:00Z"))), "2026-12-08T00:00:00.000Z");
  const helsinki = parseSchedule({ at: "03:00", timeZone: "Europe/Helsinki" }, "j");
  assert.equal(isoOf(nextDue(helsinki, at("2026-12-07T10:00:00Z"))), "2026-12-08T01:00:00.000Z", "winter: UTC+2");
  assert.equal(isoOf(nextDue(helsinki, at("2026-06-07T10:00:00Z"))), "2026-06-08T00:00:00.000Z", "summer: UTC+3");
  assert.equal(isoOf(nextDue(helsinki, at("2026-12-07T00:30:00Z"))), "2026-12-07T01:00:00.000Z", "later the same local day");
  // 2026-12-07 is a Monday.
  const weekly = parseSchedule({ at: ["18:00", "07:30"], days: ["thu", "mon"], timeZone: "Europe/Helsinki" }, "j");
  assert.deepEqual(weekly, { kind: "at", times: ["07:30", "18:00"], days: ["mon", "thu"], timeZone: "Europe/Helsinki" });
  assert.equal(isoOf(nextDue(weekly, at("2026-12-07T10:00:00Z"))), "2026-12-07T16:00:00.000Z", "Monday 18:00");
  assert.equal(isoOf(nextDue(weekly, at("2026-12-07T16:00:00Z"))), "2026-12-10T05:30:00.000Z", "then Thursday 07:30");
  const tokyo = parseSchedule({ at: "08:00", timeZone: "Asia/Tokyo" }, "j");
  assert.equal(isoOf(nextDue(tokyo, at("2026-12-07T22:00:00Z"))), "2026-12-07T23:00:00.000Z", "a zone ahead: tomorrow there is later today in UTC");
  const utc = parseSchedule({ at: "00:00", days: ["sun"], timeZone: "UTC" }, "j");
  assert.equal(isoOf(nextDue(utc, at("2026-12-07T10:00:00Z"))), "2026-12-13T00:00:00.000Z");
  assert.equal(describeSchedule(every15, "fi"), "15 minuutin välein");
  assert.equal(describeSchedule(parseSchedule({ every: "1h" }, "j"), "en"), "Every hour");
  assert.equal(describeSchedule(parseSchedule({ every: "1d" }, "j"), "en"), "Every day (at 00:00 UTC)");
  assert.equal(describeSchedule(weekly, "fi"), "Maanantaisin ja torstaisin klo 07.30, 18.00 (Europe/Helsinki)");
  assert.equal(describeSchedule(weekly, "en"), "Mondays and Thursdays at 07:30, 18:00 (Europe/Helsinki)");
  assert.equal(describeSchedule(helsinki, "sv"), "Varje dag kl. 03.00 (Europe/Helsinki)");
});

test("DST: a skipped time runs later by the jump that day, a repeated time runs once at its first occurrence", () => {
  // Helsinki 2026-03-29: 03:00 EET becomes 04:00 EEST (at 01:00Z).
  const gap = parseSchedule({ at: "03:30", timeZone: "Europe/Helsinki" }, "j");
  assert.equal(isoOf(nextDue(gap, at("2026-03-28T12:00:00Z"))), "2026-03-29T01:30:00.000Z", "04:30 EEST, once");
  assert.equal(isoOf(nextDue(gap, at("2026-03-29T01:30:00Z"))), "2026-03-30T00:30:00.000Z", "back to 03:30 the next day");
  // Times reordered by the jump: 03:30 moves to 04:30, after 04:15.
  const both = parseSchedule({ at: ["03:30", "04:15"], timeZone: "Europe/Helsinki" }, "j");
  assert.equal(isoOf(nextDue(both, at("2026-03-28T23:00:00Z"))), "2026-03-29T01:15:00.000Z");
  assert.equal(isoOf(nextDue(both, at("2026-03-29T01:15:00Z"))), "2026-03-29T01:30:00.000Z");
  // Helsinki 2026-10-25: 04:00 EEST goes back to 03:00 EET (at 01:00Z): 03:30 happens at 00:30Z and 01:30Z.
  const twice = parseSchedule({ at: "03:30", timeZone: "Europe/Helsinki" }, "j");
  assert.equal(isoOf(nextDue(twice, at("2026-10-24T12:00:00Z"))), "2026-10-25T00:30:00.000Z", "the first 03:30");
  assert.equal(isoOf(nextDue(twice, at("2026-10-25T00:30:00Z"))), "2026-10-26T01:30:00.000Z", "not again at the second 03:30");
  // New York 2026-03-08: 02:00 EST becomes 03:00 EDT; 02:30 does not exist.
  const ny = parseSchedule({ at: "02:30", timeZone: "America/New_York" }, "j");
  assert.equal(isoOf(nextDue(ny, at("2026-03-08T05:00:00Z"))), "2026-03-08T07:30:00.000Z", "03:30 EDT");
  // New York 2026-11-01: 01:30 happens twice (05:30Z EDT, 06:30Z EST).
  const nyTwice = parseSchedule({ at: "01:30", timeZone: "America/New_York" }, "j");
  assert.equal(isoOf(nextDue(nyTwice, at("2026-11-01T04:00:00Z"))), "2026-11-01T05:30:00.000Z");
  assert.equal(isoOf(nextDue(nyTwice, at("2026-11-01T05:30:00Z"))), "2026-11-02T06:30:00.000Z");
  // Intervals are UTC: no change across the switch.
  const hourly = parseSchedule({ every: "1h" }, "j");
  assert.equal(isoOf(nextDue(hourly, at("2026-03-29T00:59:00Z"))), "2026-03-29T01:00:00.000Z");
  assert.equal(isoOf(nextDue(hourly, at("2026-03-29T01:00:00Z"))), "2026-03-29T02:00:00.000Z");
});

test("declarations: bad names, schedules, timeouts and duplicates throw at once; nothing after the app serves", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const { app, call } = await setup([], clock);
  const ok = { name: "ok", schedule: { every: "15m" }, handler: () => {} } satisfies CronJob;
  const bad: [Partial<CronJob> & Record<string, unknown>, RegExp][] = [
    [{ name: "Bad Name" }, /name must match/],
    [{ name: "" }, /name must match/],
    [{ name: "x".repeat(49) }, /name must match/],
    [{ schedule: { every: "4m" } }, /at least 5 minutes/],
    [{ schedule: { every: "8d" } }, /at most 7 days/],
    [{ schedule: { every: "15" } }, /m, h or d/],
    [{ schedule: { every: "15m", timeZone: "UTC" } as never }, /takes nothing else/],
    [{ schedule: { at: "3:00", timeZone: "Europe/Helsinki" } }, /not a time HH:MM/],
    [{ schedule: { at: "24:00", timeZone: "Europe/Helsinki" } }, /not a time HH:MM/],
    [{ schedule: { at: "03:00" } as never }, /timeZone is required/],
    [{ schedule: { at: "03:00", timeZone: "Europe/Turku" } }, /not a time zone/],
    [{ schedule: { at: ["03:00", "03:04"], timeZone: "UTC" } }, /at least 5 minutes apart/],
    [{ schedule: { at: ["23:58", "00:01"], timeZone: "UTC" } }, /at least 5 minutes apart/],
    [{ schedule: { at: ["03:00", "03:00"], timeZone: "UTC" } }, /twice/],
    [{ schedule: { at: "03:00", days: ["monday"], timeZone: "UTC" } as never }, /not one of/],
    [{ schedule: { at: "03:00", days: [], timeZone: "UTC" } }, /non-empty/],
    [{ schedule: "*/5 * * * *" as never }, /schedule must be/],
    [{ timeoutSeconds: 0 }, /timeoutSeconds/],
    [{ timeoutSeconds: 601 }, /timeoutSeconds/],
    [{ timeoutSeconds: 1.5 }, /timeoutSeconds/],
    [{ handler: undefined }, /handler must be a function/],
  ];
  for (const [change, why] of bad) assert.throws(() => app.cron({ ...ok, ...change } as CronJob), why, JSON.stringify(change));
  app.cron(ok);
  assert.throws(() => app.cron(ok), /already declared/);
  await call("/healthz");
  assert.throws(() => app.cron({ ...ok, name: "late" }), /before it serves/);
  app.close();
});

// ---------- Running ----------

test("a job due while the machine slept runs once on wake, and its next time comes from the schedule, not from the last run", async () => {
  const clock = new FakeClock(at("2026-12-07T10:07:00Z"));
  let runs = 0;
  const { app, tick } = await setup([{ name: "sweep", schedule: { every: "15m" }, handler: () => void runs++ }], clock);
  const first = await tick();
  assert.deepEqual(await first.json(), { next: "2026-12-07T10:15:00.000Z" }, "new: due at its first time, not at once");
  assert.equal(runs, 0);
  // Asleep for three hours: twelve due times passed.
  clock.t = at("2026-12-07T13:08:20Z");
  assert.deepEqual(await (await tick()).json(), { next: "2026-12-07T13:15:00.000Z" });
  await flush();
  assert.equal(runs, 1, "once, no backlog");
  assert.deepEqual(runsOf(app, "sweep").map((r) => [r.status, r.trigger, r.due_at]), [["ok", "tick", "2026-12-07T10:15:00.000Z"]]);
  assert.deepEqual(await (await tick()).json(), { next: "2026-12-07T13:15:00.000Z" }, "nothing due: nothing runs");
  assert.equal(runs, 1);
  app.close();
});

test("the in-process scheduler: one unref'd timer to the next due time, runs what fell due at start, stops on close", async () => {
  const clock = new FakeClock(at("2026-12-07T10:07:00Z"));
  const db = new DatabaseSync(":memory:");
  const seen: string[] = [];
  const cron = createCron({ db, clock, context: () => ({}), audit: () => {}, redact: (s) => s });
  cron.define({ name: "a", schedule: { every: "15m" }, handler: (ctx) => void seen.push(`a ${isoOf(ctx.dueAt.getTime())}`) });
  cron.define({ name: "b", schedule: { at: "12:00", timeZone: "Europe/Helsinki" }, handler: (ctx) => void seen.push(`b ${isoOf(ctx.dueAt.getTime())} ${ctx.trigger}`) });
  cron.seal();
  // The machine slept past a's first time before it started.
  clock.t = at("2026-12-07T10:20:00Z");
  cron.start();
  await flush();
  assert.deepEqual(seen, ["a 2026-12-07T10:15:00.000Z"]);
  assert.equal(clock.pending, 1, "one timer");
  await clock.advance(60 * 60_000);
  assert.deepEqual(seen.slice(1), ["a 2026-12-07T10:30:00.000Z", "a 2026-12-07T10:45:00.000Z", "a 2026-12-07T11:00:00.000Z", "a 2026-12-07T11:15:00.000Z"]);
  assert.equal(clock.pending, 1, "still one timer");
  // b was declared after its time today (12:00 Helsinki = 10:00Z): first tomorrow.
  await clock.advance(23 * 60 * 60_000);
  assert.ok(seen.includes("b 2026-12-08T10:00:00.000Z schedule"));
  assert.equal(seen.filter((x) => x.startsWith("b")).length, 1);
  const count = seen.length;
  cron.stop();
  assert.equal(clock.pending, 0, "no timer after stop");
  await clock.advance(24 * 3600_000);
  assert.equal(seen.length, count, "nothing runs after stop");
  db.close();
});

test("a job never overlaps itself: a due time during a run is skipped, run now is refused", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const slow = gate();
  let starts = 0;
  const { app, tick } = await setup(
    [
      {
        name: "slow",
        schedule: { every: "5m" },
        timeoutSeconds: 600,
        handler: async () => {
          starts++;
          await slow.promise;
        },
      },
    ],
    clock,
  );
  await tick();
  clock.t = at("2026-12-07T10:05:00Z");
  await tick();
  assert.equal(starts, 1);
  clock.t = at("2026-12-07T10:10:00Z");
  assert.deepEqual(await (await tick()).json(), { next: "2026-12-07T10:15:00.000Z" }, "the skipped time moves on");
  assert.equal(starts, 1, "not again while running");
  slow.open();
  await flush();
  assert.deepEqual(runsOf(app, "slow").map((r) => r.status), ["ok"]);
  clock.t = at("2026-12-07T10:15:00Z");
  await tick();
  await flush();
  assert.equal(starts, 2);
  app.close();
});

test("a handler past its timeout is recorded timed out and its signal aborted; it holds its lock until it really returns", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const stuck = gate();
  let signal: AbortSignal | undefined;
  const { app, tick } = await setup(
    [
      {
        name: "stuck",
        schedule: { every: "5m" },
        timeoutSeconds: 2,
        handler: async (ctx) => {
          signal = ctx.signal;
          await stuck.promise; // ignores the signal
        },
      },
    ],
    clock,
  );
  clock.t = at("2026-12-07T10:05:00Z");
  await tick();
  await clock.advance(2000);
  assert.equal(signal?.aborted, true);
  assert.deepEqual(runsOf(app, "stuck").map((r) => [r.status, r.error]), [["timeout", "Did not finish in 2 s"]]);
  clock.t = at("2026-12-07T10:10:00Z");
  await tick();
  assert.equal(runsOf(app, "stuck").length, 1, "still running in fact: not started again");
  stuck.open();
  await flush();
  assert.deepEqual(runsOf(app, "stuck").map((r) => r.status), ["timeout"], "the late return does not rewrite the record");
  clock.t = at("2026-12-07T10:15:00Z");
  await tick();
  assert.equal(runsOf(app, "stuck").length, 2);
  app.close();
});

test("errors are caught, recorded capped and with secret values blanked, logged, and the app goes on", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const { app, tick, call } = await setup(
    [
      {
        name: "boom",
        schedule: { every: "5m" },
        handler: (ctx) => {
          throw new Error(`token ${ctx.secrets.get("API_KEY")} refused: ${"x".repeat(1000)}`);
        },
      },
      { name: "reject", schedule: { every: "5m" }, handler: () => Promise.reject("plain string") },
    ],
    clock,
    { env: { KB_SECRET_API_KEY: "sk_live_abcdef123" } },
  );
  const logged: unknown[][] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void logged.push(a);
  try {
    clock.t = at("2026-12-07T10:05:00Z");
    await tick();
    await flush();
  } finally {
    console.error = original;
  }
  const [boom] = runsOf(app, "boom");
  assert.equal(boom!.status, "error");
  assert.match(boom!.error!, /^token \[secret\] refused: x+$/);
  assert.equal(boom!.error!.length, 500);
  assert.equal(runsOf(app, "reject")[0]!.error, "plain string");
  assert.ok(logged.some((a) => String(a.join(" ")).includes("cron boom") && !String(a.join(" ")).includes("sk_live")), "logged without the secret");
  assert.equal((await call("/healthz")).status, 200);
  app.close();
});

test("a run cut off by a crash is marked interrupted at the next boot", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-cron-"));
  const never = gate();
  const first = await setup([{ name: "long", schedule: { every: "5m" }, timeoutSeconds: 600, handler: () => never.promise }], clock, { dataDir });
  clock.t = at("2026-12-07T10:05:00Z");
  await first.tick();
  assert.deepEqual(runsOf(first.app, "long").map((r) => r.status), ["running"]);
  // The process dies (no close): the next one opens the same volume.
  const second = await setup([{ name: "long", schedule: { every: "5m" }, handler: () => {} }], clock, { dataDir });
  assert.deepEqual(runsOf(second.app, "long").map((r) => [r.status, r.error]), [["interrupted", "The instance stopped during the run"]]);
  // Its next due time is kept (same schedule): it is not run again at once.
  assert.deepEqual(await (await second.tick()).json(), { next: "2026-12-07T10:10:00.000Z" });
  second.app.close();
  first.app.db.close();
});

test("a changed schedule takes effect at the next start, and a job removed from the code goes with its history", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-cron-"));
  const a = await setup([{ name: "keep", schedule: { every: "1h" }, handler: () => {} }, { name: "gone", schedule: { every: "5m" }, handler: () => {} }], clock, { dataDir });
  clock.t = at("2026-12-07T10:05:00Z");
  await a.tick();
  await flush();
  a.app.close();
  const b = await setup([{ name: "keep", schedule: { every: "30m" }, handler: () => {} }], clock, { dataDir });
  assert.deepEqual(await (await b.tick()).json(), { next: "2026-12-07T10:30:00.000Z" });
  assert.equal(b.app.db.prepare("SELECT count(*) AS n FROM _kamubase_cron_runs WHERE job = 'gone'").get()!.n, 0);
  b.app.close();
});

test("history is bounded per job", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const { app, tick } = await setup([{ name: "often", schedule: { every: "5m" }, handler: () => {} }], clock, { limits: { "cron tick": { max: 100 } } });
  for (let i = 1; i <= 55; i++) {
    clock.t = at("2026-12-07T10:00:00Z") + i * 5 * 60_000;
    await tick();
    await flush();
  }
  assert.equal(runsOf(app, "often").length, 50);
  app.close();
});

test("a handler gets the app's things and audits as cron: <name>; sendEmail works", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const { app, tick, mail } = await setup(
    [
      {
        name: "digest",
        title: { fi: "Päivän kooste", en: "Daily digest" },
        schedule: { at: "12:30", timeZone: "Europe/Helsinki" },
        handler: async (ctx) => {
          assert.equal(ctx.app.db, ctx.db);
          assert.equal(ctx.name, "digest");
          assert.equal(ctx.trigger, "tick");
          assert.equal(ctx.dueAt.toISOString(), "2026-12-07T10:30:00.000Z");
          assert.ok(ctx.storage && ctx.secrets);
          await ctx.sendEmail({ to: "a@example.fi", subject: "Kooste", text: "..." });
          ctx.audit("digest.send", "a@example.fi", "1 message");
        },
      },
    ],
    clock,
  );
  clock.t = at("2026-12-07T10:31:00Z");
  await tick();
  await flush();
  assert.deepEqual(runsOf(app, "digest").map((r) => r.status), ["ok"]);
  assert.equal(mail.length, 1);
  assert.deepEqual({ ...app.db.prepare("SELECT pool, actor, action, target, detail FROM _kamubase_audit WHERE action = 'digest.send'").get() }, {
    pool: "system",
    actor: "cron: digest",
    action: "digest.send",
    target: "a@example.fi",
    detail: "1 message",
  });
  app.close();
});

// ---------- The public endpoints ----------

test("POST /_cron/tick: answers next only, at once, takes nothing in, refuses browsers, rate limited by network", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const never = gate();
  const { app, tick } = await setup(
    [
      { name: "secret-sounding-job", schedule: { every: "5m" }, timeoutSeconds: 600, handler: () => never.promise },
      { name: "fails", schedule: { every: "5m" }, handler: () => Promise.reject(new Error("db password wrong")) },
    ],
    clock,
  );
  clock.t = at("2026-12-07T10:05:00Z");
  const res = await tick();
  // Answered although a job it started never finishes.
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  const text = await res.text();
  assert.deepEqual(JSON.parse(text), { next: "2026-12-07T10:10:00.000Z" });
  assert.doesNotMatch(text, /secret-sounding|fails|password/);
  await flush();
  // Again: the failure is not told either.
  const again = await (await tick()).text();
  assert.deepEqual(JSON.parse(again), { next: "2026-12-07T10:10:00.000Z" });
  // A query string changes nothing; a body is refused before anything runs.
  assert.equal((await tick({ body: "x" })).status, 413);
  assert.equal((await tick({ body: JSON.stringify({ job: "fails" }), headers: { "content-type": "application/json" } })).status, 413);
  // Browsers: any Origin, the instance's own too.
  assert.equal((await tick({ origin: "https://evil.example" })).status, 403);
  assert.equal((await tick({ origin: BASE })).status, 403);
  assert.equal((await tick({ method: "GET" })).status, 404);
  // Other hosts: not this instance.
  assert.equal((await app.fetch(new Request(`http://10.0.0.1:8080/_cron/tick`, { method: "POST" }))).status, 404);
  // 10 a minute per network (these calls have no address: one shared client); 2 above reached the route.
  let last: Response | undefined;
  for (let i = 0; i < 10; i++) last = await tick();
  assert.equal(last!.status, 429);
  assert.ok(Number(last!.headers.get("retry-after")) > 0);
  assert.equal(runsOf(app, "fails").length, 1, "nothing extra ran");
  app.close();
});

test("/.well-known/kamubase describes the jobs for the platform without results; /healthz says only the next time", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const { app, call, tick } = await setup(
    [
      { name: "sweep", title: "Sweep", schedule: { every: "15m" }, handler: () => {} },
      { name: "report", title: { fi: "Raportti", en: "Report" }, schedule: { at: ["07:00", "19:00"], days: ["mon", "fri"], timeZone: "Europe/Helsinki" }, handler: () => Promise.reject(new Error("leak me")) },
    ],
    clock,
  );
  clock.t = at("2026-12-07T17:01:00Z");
  await tick();
  await flush();
  const res = await call("/.well-known/kamubase", { origin: null });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("access-control-allow-origin"), null);
  const doc = (await res.json()) as Record<string, any>;
  assert.deepEqual(doc, {
    version: 1,
    app: { type: "base", name: "app.example.fi", lang: "fi", langs: ["fi", "en"] },
    mcp: { url: `${BASE}/mcp`, metadata: `${BASE}/.well-known/oauth-protected-resource/mcp` },
    cron: {
      tick: `${BASE}/_cron/tick`,
      next: "2026-12-07T17:15:00.000Z",
      jobs: [
        { name: "sweep", title: { en: "Sweep" }, schedule: { kind: "every", minutes: 15 }, next: "2026-12-07T17:15:00.000Z" },
        { name: "report", title: { fi: "Raportti", en: "Report" }, schedule: { kind: "at", times: ["07:00", "19:00"], days: ["mon", "fri"], timeZone: "Europe/Helsinki" }, next: "2026-12-11T05:00:00.000Z" },
      ],
    },
  });
  assert.doesNotMatch(JSON.stringify(doc), /leak me|error|status/);
  // Reading it runs nothing.
  const before = app.db.prepare("SELECT count(*) AS n FROM _kamubase_cron_runs").get()!.n;
  clock.t = at("2026-12-07T18:00:00Z");
  await call("/.well-known/kamubase", { origin: null });
  await flush();
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM _kamubase_cron_runs").get()!.n, before);
  assert.deepEqual(await (await app.fetch(new Request("http://10.0.0.1:8080/healthz"))).json(), { ok: true, cron: { next: "2026-12-07T17:15:00.000Z" } });
  app.close();
  // Without jobs /healthz stays as it was; an app without users still has /mcp (agents are superadmins').
  const bare = await createApp({ users: false, config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-cron-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "" } });
  assert.deepEqual(await (await bare.fetch(new Request(`${BASE}/healthz`))).json(), { ok: true });
  assert.deepEqual(await (await bare.fetch(new Request(`${BASE}/.well-known/kamubase`, { headers: { host: new URL(BASE).host } }))).json(), {
    version: 1,
    app: { type: "base", name: "app.example.fi", lang: "fi", langs: ["fi", "en"] },
    mcp: { url: `${BASE}/mcp`, metadata: `${BASE}/.well-known/oauth-protected-resource/mcp` },
    cron: { tick: `${BASE}/_cron/tick`, next: null, jobs: [] },
  });
  bare.close();
});

// ---------- The control plane ----------

test("the cron tables are hidden from the data browser and the SQL box, listed as hidden in describe, and in the snapshot", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const { app, call, mail, tick } = await setup([{ name: "sweep", schedule: { every: "15m" }, handler: () => {} }], clock);
  const sa = await superadminSignIn(call, mail, OWNER);
  for (const table of ["_kamubase_cron_jobs", "_kamubase_cron_runs"]) {
    assert.equal((await call(`/_/data/${table}`, { cookie: sa })).status, 404, table);
    const page = await (await call("/_/sql", { cookie: sa, form: { sql: `SELECT * FROM ${table}` } })).text();
    assert.match(page, /class="alert" data-variant="destructive"/, table);
  }
  const describe = (await (await call("/_/api/describe", { cookie: sa })).json()) as { hiddenTables: { names: string[] }; cron: unknown[] };
  assert.ok(describe.hiddenTables.names.includes("_kamubase_cron_runs"));
  assert.deepEqual(describe.cron, [{ name: "sweep", schedule: { kind: "every", minutes: 15 }, timeoutSeconds: 60, next: "2026-12-07T10:15:00.000Z", last: null }]);
  clock.t = at("2026-12-07T10:15:00Z");
  await tick();
  await flush();
  const res = await call("/_/backup/snapshot", { cookie: sa, form: {} });
  assert.equal(res.status, 200);
  const file = join(mkdtempSync(join(tmpdir(), "kamubase-snap-")), "copy.db");
  writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal(copy.prepare("SELECT next_due_at FROM _kamubase_cron_jobs WHERE name = 'sweep'").get()!.next_due_at, "2026-12-07T10:30:00.000Z");
  assert.equal(copy.prepare("SELECT count(*) AS n FROM _kamubase_cron_runs").get()!.n, 1);
  copy.close();
  app.close();
});

test("Ajastukset: jobs, schedule in words, next and last run, history; run now is the superadmin's and audited", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  let runs = 0;
  const { app, call, mail, tick } = await setup(
    [
      { name: "sweep", title: { fi: "Siivous", en: "Sweep" }, schedule: { every: "15m" }, handler: () => void runs++ },
      { name: "fails", schedule: { at: "03:00", timeZone: "Europe/Helsinki" }, handler: () => Promise.reject(new Error("upstream said no")) },
    ],
    clock,
  );
  const sa = await superadminSignIn(call, mail, OWNER);
  const list = await (await call("/_/cron", { cookie: sa, headers: { accept: "text/html" } })).text();
  assert.match(list, /href="\/_\/cron" aria-current="page"><svg[^]*?<span>Ajastukset<\/span>/);
  assert.match(list, /Siivous[\s\S]*?15 minuutin välein[\s\S]*?Ei vielä ajettu/);
  // One time zone for every job: named once in the description, the rows say the time alone.
  assert.match(list, /Kellonajat aikavyöhykkeellä Europe\/Helsinki\./);
  assert.match(list, /<span class="kb-nowrap">Joka päivä klo 03\.00<\/span>/);
  assert.doesNotMatch(list, /\sstyle=|<script>|\son[a-z]+=/i);
  // Run now: a POST from the page, audited; the next scheduled time stays.
  const run = await call("/_/cron/fails/run", { cookie: sa, form: {} });
  assert.equal(run.status, 303);
  assert.equal(run.headers.get("location"), "/_/cron/fails?done=cronStarted");
  await flush();
  assert.deepEqual(runsOf(app, "fails").map((r) => [r.status, r.trigger]), [["error", "manual"]]);
  assert.deepEqual({ ...app.db.prepare("SELECT pool, actor, action, target FROM _kamubase_audit WHERE action = 'cron.run'").get() }, { pool: "superadmin", actor: OWNER, action: "cron.run", target: "fails" });
  assert.deepEqual(await (await tick()).json(), { next: "2026-12-07T10:15:00.000Z" });
  const detail = await (await call("/_/cron/fails?done=cronStarted", { cookie: sa })).text();
  assert.match(detail, /Työ on käynnissä/);
  assert.match(detail, /Epäonnistui[\s\S]*?upstream said no/);
  assert.match(detail, /ajettu heti/);
  assert.match(await (await call("/_/cron", { cookie: sa })).text(), /Epäonnistui/);
  assert.equal((await call("/_/cron/nope", { cookie: sa })).status, 404);
  assert.equal((await call("/_/cron/nope/run", { cookie: sa, form: {} })).status, 404);
  // Not for anyone else: signed out, a user, another site.
  assert.equal((await call("/_/cron/sweep/run", { form: {} })).status, 401);
  const user = await userSignIn(call, mail, "anna@example.fi");
  assert.equal((await call("/_/cron/sweep/run", { cookie: user, form: {} })).status, 401);
  assert.equal((await call("/_/cron/sweep/run", { cookie: sa, form: {}, origin: "https://example.fi" })).status, 403);
  assert.equal((await call("/_/cron", { cookie: user, headers: { accept: "text/html" } })).status, 303);
  assert.equal(runs, 0);
  app.close();
});

test("run now while the job runs says so and starts nothing", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const slow = gate();
  const { app, call, mail } = await setup([{ name: "slow", schedule: { every: "15m" }, handler: () => slow.promise }], clock);
  const sa = await superadminSignIn(call, mail, OWNER);
  await call("/_/cron/slow/run", { cookie: sa, form: {} });
  const again = await call("/_/cron/slow/run", { cookie: sa, form: {} });
  assert.equal(again.headers.get("location"), "/_/cron/slow?error=cronRunning");
  assert.match(await (await call("/_/cron/slow?error=cronRunning", { cookie: sa })).text(), /Työ on jo käynnissä[\s\S]*Käynnissä/);
  assert.equal(runsOf(app, "slow").length, 1);
  slow.open();
  await flush();
  app.close();
});

// ---------- Stopping ----------

test("shutdown: running jobs get their signal and a grace period; one still running then is recorded interrupted", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  const never = gate();
  const { app, tick } = await setup(
    [
      {
        name: "polite",
        schedule: { every: "5m" },
        timeoutSeconds: 600,
        handler: (ctx) =>
          new Promise<void>((resolve, reject) => {
            ctx.signal.addEventListener("abort", () => reject(ctx.signal.reason));
          }),
      },
      { name: "deaf", schedule: { every: "5m" }, timeoutSeconds: 600, handler: () => never.promise },
    ],
    clock,
  );
  clock.t = at("2026-12-07T10:05:00Z");
  await tick();
  const db = app.db;
  const done = app.shutdown(3000);
  await flush();
  const polite = { ...db.prepare("SELECT status, error FROM _kamubase_cron_runs WHERE job = 'polite'").get() };
  assert.deepEqual(polite, { status: "interrupted", error: "The instance stopped during the run" }, "gave up when told: not a failure");
  await clock.advance(3000);
  await done;
  assert.equal(db.isOpen, false, "closed after the grace");
  never.open();
  await flush();
  // Reopen the volume to read what was recorded before the close.
  const reopened = new DatabaseSync(join(app.config.dataDir, "app.db"));
  assert.deepEqual(reopened.prepare("SELECT job, status FROM _kamubase_cron_runs ORDER BY job").all().map((r) => ({ ...r })), [
    { job: "deaf", status: "interrupted" },
    { job: "polite", status: "interrupted" },
  ]);
  reopened.close();
});

test("shutdown with nothing running closes at once and leaves no timer", async () => {
  const clock = new FakeClock(at("2026-12-07T10:00:00Z"));
  let runs = 0;
  const { app } = await setup([{ name: "sweep", schedule: { every: "5m" }, handler: () => void runs++ }], clock);
  await app.fetch(new Request(`${BASE}/healthz`));
  await app.shutdown();
  assert.equal(app.db.isOpen, false);
  assert.equal(clock.pending, 0);
  assert.equal(runs, 0);
});
