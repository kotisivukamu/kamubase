// The apps' scheduled jobs (app.cron): kamunews forgets unconfirmed
// sign-ups and resumes an interrupted send, kamulms syncs orders. Run here
// through the control plane's "run now", the same run a due time makes.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLms } from "../apps/kamulms/src/app.ts";
import { createNews } from "../apps/kamunews/src/app.ts";
import { browser, type Mail, superadminSignIn } from "./helpers.ts";

const OWNER = "omistaja@example.fi";
const config = (baseUrl: string) => ({ dataDir: mkdtempSync(join(tmpdir(), "kamubase-cron-apps-")), port: 0, baseUrl, authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: [OWNER] });
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
};
const jobsOf = async (call: ReturnType<typeof browser>) =>
  ((await (await call("/.well-known/kamubase", { origin: null })).json()) as { cron: { jobs: { name: string; schedule: unknown }[] } }).cron.jobs.map((j) => [j.name, j.schedule]);

test("kamunews: forget-unconfirmed hourly and resume-sending every 5 minutes, as scheduled jobs", async () => {
  const BASE = "https://uutiskirje.example.fi";
  const mail: Mail[] = [];
  const news = await createNews({ config: config(BASE), env: { KAMUBASE_SITE_LANG: "fi" }, sendEmail: async (m) => void mail.push(m) });
  const call = browser(news, BASE);
  assert.deepEqual(await jobsOf(call), [
    ["forget-unconfirmed", { kind: "every", minutes: 60 }],
    ["resume-sending", { kind: "every", minutes: 5 }],
  ]);
  const sa = await superadminSignIn(call, mail, OWNER);
  news.db.prepare("INSERT INTO subscribers (email, status, token, source, created_at) VALUES ('old@example.com', 'pending', 'x1x1x1x1x1x1x1x1x1x1', 'form', '2020-01-01T00:00:00Z')").run();
  assert.equal((await call("/_/cron/forget-unconfirmed/run", { cookie: sa, form: {} })).status, 303);
  await settle();
  assert.equal(news.db.prepare("SELECT 1 FROM subscribers WHERE email = 'old@example.com'").get(), undefined);

  // A campaign left sending (the machine stopped mid-send, woken by the tick, not by a boot):
  // the job starts the send loop, which takes it on (here: stops it, since nothing is set up to send).
  news.db.prepare("INSERT INTO campaigns (subject, document, status, html, text, send_key) VALUES ('Hei', '{}', 'sending', '<p>x</p>', 'x', 'k1')").run();
  assert.equal((await call("/_/cron/resume-sending/run", { cookie: sa, form: {} })).status, 303);
  await settle();
  const campaign = news.db.prepare("SELECT status, error FROM campaigns WHERE subject = 'Hei'").get() as { status: string; error: string | null };
  assert.ok(campaign.status === "sent" || campaign.error !== null, "the loop picked it up");
  assert.deepEqual(
    news.db.prepare("SELECT job, status FROM _kamubase_cron_runs ORDER BY id").all().map((r) => ({ ...r })),
    [
      { job: "forget-unconfirmed", status: "ok" },
      { job: "resume-sending", status: "ok" },
    ],
  );
  news.close();
});

test("kamulms: order-sync every 15 minutes; a failed sync is the run's error, an integration that is off is a quiet no-op", async () => {
  const BASE = "https://kurssit.example.fi";
  const mail: Mail[] = [];
  const requests: string[] = [];
  const lms = await createLms({
    config: config(BASE),
    sendEmail: async (m) => void mail.push(m),
    env: { KAMULMS_COMMERCE_API_URL: "https://commerce.example/", KB_SECRET_KAMULMS_COMMERCE_TOKEN: "t".repeat(32), KB_SECRET_KAMULMS_COMMERCE_WEBHOOK_SECRET: "s".repeat(32) },
    fetch: async (input) => {
      requests.push(String(input));
      return new Response("down", { status: 503 });
    },
  });
  const call = browser(lms, BASE);
  assert.deepEqual(await jobsOf(call), [["order-sync", { kind: "every", minutes: 15 }]]);
  const sa = await superadminSignIn(call, mail, OWNER);
  const errors = console.error;
  console.error = () => {};
  try {
    await call("/_/cron/order-sync/run", { cookie: sa, form: {} });
    await settle();
  } finally {
    console.error = errors;
  }
  assert.ok(requests.some((r) => r.includes("/v1/orders")));
  const run = { ...lms.db.prepare("SELECT status, error FROM _kamubase_cron_runs WHERE job = 'order-sync'").get() };
  assert.equal(run.status, "error");
  assert.match(String(run.error), /answered 503/);
  lms.close();

  const off = await createLms({ config: config(BASE), sendEmail: async (m) => void mail.push(m), env: {}, fetch: async () => assert.fail("no request while off") });
  const offCall = browser(off, BASE);
  const offSa = await superadminSignIn(offCall, mail, OWNER);
  await offCall("/_/cron/order-sync/run", { cookie: offSa, form: {} });
  await settle();
  assert.equal({ ...off.db.prepare("SELECT status FROM _kamubase_cron_runs WHERE job = 'order-sync'").get() }.status, "ok");
  off.close();
});
