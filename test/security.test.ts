// The library's findings of the security review (L*: library, R*: rate
// limits), one test per finding, named by it. Each fails without its fix.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { safeNext } from "../packages/kamubase/dist/controlplane.js";
import { runReadOnlySql } from "../packages/kamubase/dist/sql.js";
import { clientKey, type Config, createApp, type EmailMessage, networkKey } from "../packages/kamubase/dist/index.js";
import { isPrivateAddress } from "../packages/kamubase/dist/smtp.js";
import { browser, superadminSignIn, userSignIn } from "./helpers.ts";

const HOST = "base.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";

function config(extra: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), "kamubase-sec-")),
    port: 0,
    baseUrl: BASE,
    authSecret: "",
    trustedOrigins: [SITE],
    instanceId: "",
    ownerEmails: [OWNER],
    ...extra,
  };
}

async function setup(extra: Partial<Config> = {}, options: Partial<Parameters<typeof createApp>[0]> = {}) {
  const mail: EmailMessage[] = [];
  const app = await createApp({ config: config(extra), env: {}, sendEmail: async (m) => void mail.push(m), ...options });
  return { app, mail, call: browser(app, BASE) };
}

// ---------- L2 ----------

test("L2 open redirect: next= stays on this origin whatever a browser would strip or turn around", async () => {
  for (const evil of ["/\t/evil.example", "/\n/evil.example", "/\r/evil.example", "//evil.example", "/\\evil.example", "/\\/evil.example", "https://evil.example/", "/x\u0000y"]) {
    assert.equal(safeNext(evil, "/"), "/", JSON.stringify(evil));
  }
  for (const ok of ["/", "/_/data?q=1", "/admin/courses/3#lesson", "/a%20b"]) assert.equal(safeNext(ok, "/"), ok);
  // On the front door: a signed-in visitor with a hostile next= stays here.
  const { app, mail, call } = await setup();
  const cookie = await userSignIn(call, mail, "lukija@example.fi");
  for (const evil of ["/%09/evil.example", "/%0a/evil.example", "%2F%2Fevil.example"]) {
    const res = await call(`/?next=${evil}`, { cookie, headers: { accept: "text/html" } });
    assert.equal(res.status, 200, evil);
    assert.doesNotMatch(await res.text(), /evil\.example/, evil);
  }
  assert.equal((await call("/?next=/profile", { cookie })).headers.get("location"), "/profile");
  app.close();
});

// ---------- L3 ----------

test("L3 mail in the log: on an https instance without a send API only who and what, never the text with its link", async (t) => {
  const app = await createApp({ config: config(), env: {} });
  const log = t.mock.method(console, "log", () => {});
  await app.sendEmail({ to: "a@example.com", subject: "Kirjautumislinkki", text: "Avaa: https://base.example.fi/_/auth/magic-link/verify?token=SECRET" });
  const lines = log.mock.calls.map((c) => String(c.arguments[0]));
  assert.ok(lines.some((l) => l.includes("a@example.com") && l.includes("Kirjautumislinkki")), lines.join("\n"));
  assert.ok(lines.every((l) => !l.includes("SECRET") && !l.includes("magic-link")), lines.join("\n"));
  app.close();
});

// ---------- L11 ----------

test("L11 local files on the instance origin: script, style, HTML and SVG come down as attachments, never in their own type; media stays inline", async () => {
  const LOCAL = "http://localhost:8080";
  const { app } = await setup({ baseUrl: LOCAL });
  const call = browser(app, LOCAL);
  const local = (url: string) => {
    const u = new URL(url);
    return u.pathname + u.search;
  };
  const upload = async (key: string, type: string, body: string) => {
    const u = local(await app.storage.uploadUrl(key, { contentType: type }));
    return app.fetch(new Request(`${LOCAL}${u}`, { method: "PUT", headers: { host: "localhost:8080", "content-type": type }, body }));
  };
  for (const [key, type] of [["a.js", "text/javascript"], ["b.mjs", "application/javascript"], ["c.css", "text/css"], ["d.html", "text/html"], ["e.svg", "image/svg+xml"], ["f.json", "application/json"], ["g.bin", "x/unknown"]]) {
    assert.equal((await upload(key!, type!, "alert(1)")).status, 200, key);
    const res = await call(local(await app.storage.downloadUrl(key!)));
    assert.equal(res.status, 200, key);
    assert.equal(res.headers.get("content-type"), "application/octet-stream", key);
    assert.match(res.headers.get("content-disposition") ?? "", /^attachment/, key);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  }
  for (const [key, type] of [["v.mp4", "video/mp4"], ["p.png", "image/png"], ["t.txt", "text/plain; charset=utf-8"], ["d.pdf", "application/pdf"]]) {
    assert.equal((await upload(key!, type!, "x")).status, 200, key);
    const res = await call(local(await app.storage.downloadUrl(key!)));
    assert.equal(res.headers.get("content-type"), type, key);
    assert.equal(res.headers.get("content-disposition"), null, key);
  }
  app.close();
});

// ---------- L12 ----------

test("L12 sign-up does not tell taken addresses from new ones; the new account signs in with its password next", async () => {
  const { app, call } = await setup();
  const signUp = (email: string, password: string) => call("/auth/sign-up/email", { json: { email, password, name: "N" } });
  const fresh = await signUp("uusi@example.fi", "correct horse battery");
  assert.equal(fresh.status, 200);
  assert.equal(fresh.headers.getSetCookie().length, 0, "no session from a sign-up");
  const taken = await signUp("uusi@example.fi", "another password here");
  assert.equal(taken.status, 200, "no USER_ALREADY_EXISTS");
  assert.equal(taken.headers.getSetCookie().length, 0);
  const shape = (body: { token: unknown; user: Record<string, unknown> }) => [body.token, Object.keys(body.user).sort().join()];
  assert.deepEqual(shape(await taken.json()), shape(await fresh.json()));
  // The real owner's password still works; the second try's does not.
  assert.equal((await call("/auth/sign-in/email", { json: { email: "uusi@example.fi", password: "correct horse battery" } })).status, 200);
  assert.equal((await call("/auth/sign-in/email", { json: { email: "uusi@example.fi", password: "another password here" } })).status, 401);
  app.close();
});

// ---------- L13 ----------

test("L13 user-pool sign-in links are stored hashed: the verification table holds no usable token", async () => {
  const { app, mail, call } = await setup();
  await call("/auth/sign-in/magic-link", { json: { email: "lukija@example.fi", callbackURL: "/" } });
  const token = new URL(/^(https:\/\/\S+)$/m.exec(mail.at(-1)!.text)![1]!).searchParams.get("token")!;
  const rows = app.db.prepare('SELECT identifier, value FROM "verification"').all() as { identifier: string; value: string }[];
  assert.ok(rows.length > 0);
  assert.ok(rows.every((r) => !r.identifier.includes(token) && !r.value.includes(token)));
  app.close();
});

test("L13 SMTP host check: IPv4-compatible, 6to4, Teredo and other non-global IPv6 forms are refused", () => {
  for (const ip of ["::127.0.0.1", "::a00:1", "2002:7f00:1::1", "2002:a00:1::", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "3fff::1", "::ffff:8.8.8.8", "fdaa::1", "ff02::1", "::"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ["2a00:1450:4010:c0e::6c", "2606:4700::1111", "2001:4860:4860::8888", "8.8.8.8"]) assert.equal(isPrivateAddress(ip), false, ip);
});

test("L13 control plane errors: SQLite's own message is shown, text from the address never is", async () => {
  const { app, mail, call } = await setup();
  const sa = await superadminSignIn(call, mail, OWNER);
  app.db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
  const html = { accept: "text/html" };
  const forged = await (await call("/_/data/notes?error=sql&message=Your+session+expired.+Sign+in+at+evil.example", { cookie: sa, headers: html })).text();
  assert.doesNotMatch(forged, /evil\.example|session expired/);
  const failed = await call("/_/data/notes/new", { cookie: sa, form: { "c:body": "" } });
  const location = failed.headers.get("location")!;
  assert.doesNotMatch(location, /message=/);
  assert.match(await (await call(location, { cookie: sa, headers: html })).text(), /NOT NULL constraint failed/);
  app.close();
});

// ---------- Rate limits ----------

const askLink = (call: ReturnType<typeof browser>, email: string, headers: Record<string, string> = {}, pool = "/auth") =>
  call(`${pool}/sign-in/magic-link`, { json: { email, callbackURL: pool === "/auth" ? "/" : "/_/" }, headers });

test("R1 sign-in links: 3 per address per 15 minutes, kept across a restart; over the limit a 429 with Retry-After; a refused request does not count", async () => {
  const cfg = config();
  const mail: EmailMessage[] = [];
  const first = await createApp({ config: cfg, env: {}, sendEmail: async (m) => void mail.push(m) });
  let call = browser(first, BASE);
  // A request refused before any mail (here a malformed callbackURL, 400) leaves the address its links.
  for (let i = 0; i < 3; i++) assert.equal((await call("/auth/sign-in/magic-link", { json: { email: "lukija@example.fi", callbackURL: 5 } })).status, 400);
  // Case does not buy a fresh count.
  for (const email of ["Lukija@example.fi", "lukija@example.fi", "LUKIJA@example.fi"]) assert.equal((await askLink(call, email)).status, 200);
  assert.equal(mail.filter((m) => m.to.toLowerCase() === "lukija@example.fi").length, 3);
  first.close();
  // The machine stopped and started again: the count is still there.
  const again = await createApp({ config: cfg, env: {}, sendEmail: async (m) => void mail.push(m) });
  call = browser(again, BASE);
  const over = await askLink(call, "lukija@example.fi");
  assert.equal(over.status, 429);
  const retryAfter = Number(over.headers.get("retry-after"));
  assert.ok(retryAfter > 0 && retryAfter <= 15 * 60, `Retry-After ${retryAfter}`);
  assert.equal(((await over.json()) as { code: string }).code, "RATE_LIMITED");
  assert.equal(mail.filter((m) => m.to.toLowerCase() === "lukija@example.fi").length, 3, "no fourth mail");
  // Another address is not affected; the table keeps no address.
  await askLink(call, "toinen@example.fi");
  assert.equal(mail.filter((m) => m.to === "toinen@example.fi").length, 1);
  const keys = (again.db.prepare("SELECT key FROM _kamubase_rate_limits").all() as { key: string }[]).map((r) => r.key).join(" ");
  assert.doesNotMatch(keys, /@/);
  again.close();
});

test("R1 sign-in links per client: 10 per 15 minutes, then 429 with Retry-After; another client (IPv6 /64) is not affected", async () => {
  const { app, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const from = (ip: string) => ({ "fly-client-ip": ip });
  for (let i = 0; i < 10; i++) assert.equal((await askLink(call, `x${i}@example.fi`, from("2001:db8:aa:bb::1"))).status, 200);
  // The same /64 is the same client.
  const refused = await askLink(call, "y@example.fi", from("2001:db8:aa:bb:ffff::9"));
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.equal(((await refused.json()) as { code: string }).code, "RATE_LIMITED");
  assert.equal((await askLink(call, "y@example.fi", from("2001:db8:aa:bc::1"))).status, 200);
  app.close();
});

test("R3 password sign-in: wrong passwords for one address are limited (also from many clients); sign-ups per client", async () => {
  const { app, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const email = "kayttaja@example.fi";
  await call("/auth/sign-up/email", { json: { email, password: "correct horse battery", name: "K" } });
  const tryPassword = (password: string, ip: string) => call("/auth/sign-in/email", { json: { email: email.toUpperCase(), password }, headers: { "fly-client-ip": ip } });
  for (let i = 0; i < 10; i++) assert.equal((await tryPassword("wrong password", `198.51.100.${i}`)).status, 401);
  // Now even the right password waits: a guesser cannot tell a hit from the limit.
  const locked = await tryPassword("correct horse battery", "198.51.100.200");
  assert.equal(locked.status, 429);
  assert.ok(Number(locked.headers.get("retry-after")) > 0);
  // Per client: at most 10 sign-ups an hour.
  for (let i = 0; i < 10; i++) assert.equal((await call("/auth/sign-up/email", { json: { email: `s${i}@example.fi`, password: "correct horse battery", name: "S" }, headers: { "fly-client-ip": "203.0.113.9" } })).status, 200);
  assert.equal((await call("/auth/sign-up/email", { json: { email: "s10@example.fi", password: "correct horse battery", name: "S" }, headers: { "fly-client-ip": "203.0.113.9" } })).status, 429);
  app.close();
});

test("R4 control panel sign-in: links and passwords per client, wrong passwords per address, links per address", async () => {
  const { app, mail, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const ip = (n: number) => ({ "fly-client-ip": `203.0.113.${n}` });
  for (let i = 0; i < 5; i++) await call("/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" }, headers: ip(1) });
  assert.equal((await call("/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" }, headers: ip(1) })).status, 429);
  // From another client the address is still locked: 5 wrong passwords per 15 minutes.
  assert.equal((await call("/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" }, headers: ip(2) })).status, 429);
  // Links: 5 per address per 15 minutes, then a 429 and no mail.
  const sent = () => mail.filter((m) => m.to === OWNER).length;
  for (let i = 0; i < 5; i++) assert.equal((await askLink(call, OWNER, ip(10 + i), "/_/auth")).status, 200);
  assert.equal(sent(), 5);
  const over = await askLink(call, OWNER, ip(20), "/_/auth");
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get("retry-after")) > 0);
  assert.equal(sent(), 5);
  // An address that is no member's counts alike: the 429 tells nothing about who is one.
  for (let i = 0; i < 5; i++) assert.equal((await askLink(call, "vieras@example.fi", ip(40 + i), "/_/auth")).status, 200);
  assert.equal((await askLink(call, "vieras@example.fi", ip(50), "/_/auth")).status, 429);
  // Asking from one client: 5 a minute.
  for (let i = 0; i < 5; i++) await askLink(call, `x${i}@example.fi`, ip(30), "/_/auth");
  assert.equal((await askLink(call, "y@example.fi", ip(30), "/_/auth")).status, 429);
  app.close();
});

test("R8 control panel mail: invites, added superadmins, test mails and confirmation links share 20 an hour per superadmin; the refusal is a 429 page", async () => {
  const { app, mail, call } = await setup({}, { roles: [{ name: "teacher", label: "Teacher" }] });
  const sa = await superadminSignIn(call, mail, OWNER);
  for (let i = 0; i < 18; i++) assert.equal((await call("/_/users/invite", { cookie: sa, form: { email: `t${i}@example.fi`, role: "teacher" } })).status, 303);
  assert.equal((await call("/_/settings/test-mail", { cookie: sa, form: {} })).status, 303);
  assert.equal((await call("/_/settings/superadmins/add", { cookie: sa, form: { email: "toinen@example.fi" } })).status, 303);
  const refused = await call("/_/settings/test-mail", { cookie: sa, form: {}, headers: { accept: "text/html" } });
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  const page = await refused.text();
  assert.match(page, /Liian monta yritystä/);
  assert.match(page, /Yritä uudelleen \d+ minuutin kuluttua\./);
  assert.match(page, /kb-result/);
  // The same through a partial update: a message the page shows as a toast.
  const partial = await call("/_/users/invite", { cookie: sa, form: { email: "x@example.fi", role: "teacher" }, headers: { "kb-partial": "users", accept: "text/html" } });
  assert.equal(partial.status, 429);
  assert.match(((await partial.json()) as { error: string }).error, /^Yritä uudelleen \d+ minuutin kuluttua\.$/);
  assert.equal((await call("/_/reauth", { cookie: sa, form: { next: "/_/" } })).status, 429);
  app.close();
});

test("R12 the request log: one client's flood of 4xx answers does not push the others' rows out", async () => {
  const { app, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const logged = () => (app.db.prepare("SELECT count(*) AS n FROM _kamubase_request_log").get() as { n: number }).n;
  for (let i = 0; i < 100; i++) await call("/api/nothing-here", { method: "POST", json: {}, headers: { "fly-client-ip": "198.51.100.66" }, origin: "https://evil.example" });
  assert.equal(logged(), 30);
  await call("/api/nothing-here", { method: "POST", json: {}, headers: { "fly-client-ip": "198.51.100.67" }, origin: "https://evil.example" });
  assert.equal(logged(), 31);
  app.close();
});

test("app.rateLimit: the apps' own limits, by client, account or recipient; config.limits overrides by name; bad rules stop the boot", async () => {
  const { app, call } = await setup({ clientIpHeader: "fly-client-ip", limits: { "comment": { max: 2 } } });
  const comment = app.rateLimit({ name: "comment", by: "account", max: 10, per: 3600 });
  assert.equal(comment.rule.max, 2);
  const subscribe = app.rateLimit({ name: "subscribe", by: "client", max: 1, per: 60, window: "sliding" });
  assert.throws(() => app.rateLimit({ name: "subscribe", by: "client", max: 1, per: 60 }), /exists already/);
  assert.throws(() => app.rateLimit({ name: "sign-in link", by: "client", max: 1, per: 60 }), /exists already/);
  assert.throws(() => app.rateLimit({ name: "Bad Name", by: "client", max: 1, per: 60 }), /lowercase/);
  app.routes.post("/api/comment", async (c) => {
    comment.enforce(c, "user-1");
    return c.json({ ok: true });
  });
  app.routes.post("/subscribe", async (c) => {
    const r = subscribe.check(c);
    return r.ok ? c.json({ ok: true }) : app.tooMany(c, r.retryAfter);
  });
  app.routes.post("/needs-key", async (c) => (comment.check(c), c.json({})));
  const post = (path: string, ip = "203.0.113.1") => call(path, { json: {}, headers: { "fly-client-ip": ip } });
  assert.equal((await post("/api/comment")).status, 200);
  assert.equal((await post("/api/comment", "203.0.113.2")).status, 200);
  assert.equal((await post("/api/comment", "203.0.113.3")).status, 429, "by account, whatever the client");
  assert.equal((await post("/subscribe")).status, 200);
  assert.equal((await post("/subscribe")).status, 429);
  assert.equal((await post("/subscribe", "203.0.113.4")).status, 200);
  assert.equal((await post("/needs-key")).status, 500, "a limit by account without a key is a bug");
  app.close();
});

// ---------- L9, R10 ----------

/** An instance with a table big enough that a triple join runs for minutes. */
async function bigTable() {
  const s = await setup();
  s.app.db.exec("CREATE TABLE t (x INTEGER); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000) INSERT INTO t SELECT i FROM n");
  return s;
}
const HEAVY = "SELECT count(*) FROM t a, t b, t c WHERE a.x + b.x + c.x = 3";

test("L9 SQL box: functions that make big values are refused, values are capped, and a query over time is stopped for real", async () => {
  const { app } = await bigTable();
  const dir = app.config.dataDir;
  for (const q of ["SELECT randomblob(100000000)", "SELECT zeroblob(100000000)", "SELECT printf('%.*c', 100000000, 'x')", "SELECT replace(hex(x), '', '')  FROM t", "SELECT group_concat(x) FROM t", "SELECT string_agg(x, ',') FROM t", "SELECT json_group_array(x) FROM t", "SELECT load_extension('x')"]) {
    const r = await runReadOnlySql(dir, q, []);
    assert.equal(r.ok, false, q);
    assert.match((r as { error: string }).error, /not authorized/, q);
  }
  assert.deepEqual(await runReadOnlySql(dir, "SELECT count(*), max(x), lower('A'), date('2026-01-02') FROM t", []).then((r) => r.ok && r.rows), [[3000, 3000, "a", "2026-01-02"]]);
  assert.equal((await runReadOnlySql(dir, "SELECT substr(hex(x) || char(65), 1, 20) || concat(hex(x), unhex('41')) FROM t LIMIT 1", [])).ok, true);
  // A query that runs over its time is killed: its process is gone when the answer comes.
  let pid = 0;
  const started = Date.now();
  const r = await runReadOnlySql(dir, HEAVY, [], { timeoutMs: 300, onSpawn: (p) => (pid = p) });
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /was stopped/);
  assert.ok(Date.now() - started < 3000);
  assert.ok(pid > 0);
  assert.throws(() => process.kill(pid, 0), /ESRCH/);
  app.close();
});

test("SQL box: rows that outgrow the child's heap end the child, not the instance", async () => {
  const { app } = await bigTable();
  const dir = app.config.dataDir;
  // One 900 kB text, read 1000 times: each row is its own string in the child, far over SQL_HEAP_MB.
  app.db.exec("CREATE TABLE big (s TEXT)");
  app.db.prepare("INSERT INTO big VALUES (?)").run("x".repeat(900_000));
  const r = await runReadOnlySql(dir, "SELECT big.s FROM big, t LIMIT 1000", []);
  assert.equal(r.ok, false);
  assert.match((r as { error: string }).error, /stopped/);
  assert.equal((await runReadOnlySql(dir, "SELECT length(s) FROM big", [])).ok, true);
  app.close();
});

test("R10 SQL box: one query at a time per instance; a second one meanwhile gets a 429", async () => {
  const { app, mail, call } = await bigTable();
  const sa = await superadminSignIn(call, mail, OWNER);
  const first = call("/_/sql", { cookie: sa, form: { sql: HEAVY } });
  await new Promise((r) => setTimeout(r, 200));
  const second = await call("/_/sql", { cookie: sa, form: { sql: "SELECT 1" } });
  assert.equal(second.status, 429);
  assert.match(await (await first).text(), /was stopped/);
  // The first one is over: the next runs.
  assert.equal((await call("/_/sql", { cookie: sa, form: { sql: "SELECT 1" } })).status, 200);
  app.close();
});

// ---------- L10 ----------

test("L10 snapshot: a POST from this instance's own page, one at a time, streamed, without OAuth tokens", async () => {
  const { app, mail, call } = await setup();
  const sa = await superadminSignIn(call, mail, OWNER);
  await userSignIn(call, mail, "lukija@example.fi");
  app.db.prepare(`INSERT INTO account (id, accountId, providerId, userId, accessToken, refreshToken, idToken, createdAt, updatedAt) SELECT 'oauth1', 'g1', 'google', id, 'ACCESS', 'REFRESH', 'IDTOKEN', '2026-01-01', '2026-01-01' FROM "user" LIMIT 1`).run();
  // A cross-site page can no longer start one: a GET does nothing, a POST needs this instance's Origin.
  assert.notEqual((await call("/_/backup/snapshot", { cookie: sa, headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "navigate" } })).status, 200);
  assert.equal((await call("/_/backup/snapshot", { cookie: sa, form: {}, origin: "https://evil.example" })).status, 403);
  const first = await call("/_/backup/snapshot", { cookie: sa, form: {} });
  assert.equal(first.status, 200);
  assert.ok(Number(first.headers.get("content-length")) > 0);
  // While the first is still being sent, a second one waits.
  assert.equal((await call("/_/backup/snapshot", { cookie: sa, form: {} })).status, 429);
  const bytes = new Uint8Array(await first.arrayBuffer());
  await new Promise((r) => setTimeout(r, 20));
  const { writeFileSync, readdirSync } = await import("node:fs");
  assert.deepEqual(readdirSync(app.config.dataDir).filter((f) => f.startsWith(".snapshot")), [], "no copy left on the volume");
  const file = join(mkdtempSync(join(tmpdir(), "kamubase-snap-")), "copy.db");
  writeFileSync(file, bytes);
  const { DatabaseSync } = await import("node:sqlite");
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.deepEqual({ ...copy.prepare("SELECT accessToken, refreshToken, idToken FROM account WHERE id = 'oauth1'").get() }, { accessToken: null, refreshToken: null, idToken: null });
  copy.close();
  assert.equal((await call("/_/backup/snapshot", { cookie: sa, form: {} })).status, 200);
  app.close();
});

// ---------- L1 ----------

test("L1 request bodies: 1 MiB unless the app sets another limit for the route, with or without Content-Length; file uploads keep their own cap", async () => {
  const { app } = await setup();
  app.routes.post("/import", async (c) => c.json({ bytes: (await c.req.text()).length }));
  app.routes.post("/hooks/ses", async (c) => c.json({ bytes: (await c.req.text()).length }));
  app.routes.post("/api/echo", async (c) => c.json({ bytes: (await c.req.text()).length }));
  app.bodyLimit("/import", 6 * 1024 * 1024);
  app.bodyLimit("/hooks/*", 64 * 1024);
  const big = "x".repeat(2 * 1024 * 1024);
  const post = (path: string, body: string, chunked = false, origin: string | null = null) => {
    const headers: Record<string, string> = { host: HOST, "content-type": "application/json" };
    if (origin) headers.origin = origin;
    const payload = chunked
      ? new ReadableStream({
          start(c) {
            for (let i = 0; i < body.length; i += 65536) c.enqueue(new TextEncoder().encode(body.slice(i, i + 65536)));
            c.close();
          },
        })
      : body;
    return app.fetch(new Request(`${BASE}${path}`, { method: "POST", headers, body: payload, duplex: "half" } as RequestInit));
  };
  // Anonymous, no Origin: the sign-in form is reached but the body is refused before Better Auth reads it.
  assert.equal((await post("/auth/sign-in/email", JSON.stringify({ email: "a@example.fi", password: big }))).status, 413);
  assert.equal((await post("/auth/sign-in/email", JSON.stringify({ email: "a@example.fi", password: big }), true)).status, 413);
  assert.equal((await post("/_/auth/sign-in/email", JSON.stringify({ email: "a@example.fi", password: big }), true)).status, 413);
  assert.equal((await post("/import", big, true)).status, 200);
  assert.equal((await post("/import", "x".repeat(7 * 1024 * 1024))).status, 413);
  assert.equal((await post("/hooks/ses", "x".repeat(70 * 1024), true)).status, 413);
  assert.equal((await post("/hooks/ses", "x".repeat(60 * 1024))).status, 200);
  assert.equal((await post("/api/echo", big)).status, 413);
  assert.equal((await post("/api/echo", "x".repeat(900 * 1024), true)).status, 200);
  assert.throws(() => app.bodyLimit("/auth/*", 10 * 1024 * 1024), /library's/);
  assert.throws(() => app.bodyLimit("/_/data", 10), /library's/);
  assert.throws(() => app.bodyLimit("/x", 1024 ** 3), /maxBytes/);
  // A local file upload is not a route body: it streams to disk under KAMUBASE_MAX_UPLOAD_BYTES.
  const url = new URL(await app.storage.uploadUrl("v/big.mp4", { contentType: "video/mp4" }));
  const up = await app.fetch(new Request(`${BASE}${url.pathname}${url.search}`, { method: "PUT", headers: { host: HOST, "content-type": "video/mp4" }, body: big }));
  assert.equal(up.status, 200);
  app.close();
});

test("app.rateLimit by network: one count for an IPv4 /24 or an IPv6 /48", async () => {
  assert.equal(networkKey("203.0.113.77"), "203.0.113.0/24");
  assert.equal(networkKey("::ffff:203.0.113.77"), "203.0.113.0/24");
  assert.equal(networkKey("2001:db8:aa:bb::1"), "2001:db8:aa::/48");
  assert.equal(networkKey("2001:db8:aa:ff::9"), networkKey("2001:db8:aa:bb::1"));
  assert.notEqual(clientKey("2001:db8:aa:ff::9"), clientKey("2001:db8:aa:bb::1"));
  assert.equal(networkKey(undefined), "unknown");
  const { app, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const wide = app.rateLimit({ name: "wide", by: "network", max: 2, per: 60 });
  app.routes.post("/wide", async (c) => (wide.enforce(c), c.json({ ok: true })));
  const post = (ip: string) => call("/wide", { json: {}, headers: { "fly-client-ip": ip } });
  assert.equal((await post("198.51.100.1")).status, 200);
  assert.equal((await post("198.51.100.2")).status, 200);
  assert.equal((await post("198.51.100.3")).status, 429);
  assert.equal((await post("198.51.101.1")).status, 200);
  app.close();
});
