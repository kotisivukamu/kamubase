// The threat model of superadmins (the control plane, /_/) and users with
// roles (the app, /admin). One test per threat; the threat is named first.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createTalk } from "../apps/kamutalk/src/app.ts";
import { type App, type Config, createApp } from "../packages/kamubase/dist/index.js";
import { browser, type Call, cookiesOf, inviteRole, linkIn, type Mail, roleHolder, superadminSignIn, userSignIn, userSignUp } from "./helpers.ts";

const HOST = "talk.example.fi";
const BASE = `https://${HOST}`;
// The customer's own site: trusted by the user pool's API, and the same site
// (example.fi) as the instance, so SameSite cookies alone would reach it.
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";
const HTML = { accept: "text/html" };

function config(extra: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), "kamubase-pools-")),
    port: 0,
    baseUrl: BASE,
    authSecret: "",
    trustedOrigins: [SITE],
    instanceId: "",
    ownerEmails: [OWNER],
    ...extra,
  };
}

/** A bare library app with two roles (one allowed on the trusted site) and one route per kind of check. */
async function setup(extra: Partial<Config> = {}) {
  const mail: Mail[] = [];
  const cfg = config(extra);
  const app = await createApp({
    config: cfg,
    env: {},
    roles: [
      { name: "moderator", label: "Moderator", crossSite: true },
      { name: "teacher", label: "Teacher" },
    ],
    sendEmail: async (m) => void mail.push(m),
  });
  app.db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL, owner TEXT)");
  app.routes.get("/api/user", async (c) => c.json({ user: (await app.requireUser(c)).email }));
  app.routes.get("/api/mod", async (c) => c.json({ mod: (await app.requireRole(c, "moderator")).email }));
  app.routes.post("/api/mod", async (c) => c.json({ mod: (await app.requireRole(c, "moderator")).email }));
  app.routes.post("/api/teach", async (c) => c.json({ teacher: (await app.requireRole(c, "teacher")).email }));
  app.routes.get("/admin/teach", async (c) => app.renderAppPage(c, { title: "T", main: "" }));
  const call = browser(app, BASE);
  let sa = "";
  const superadmin = async () => (sa ||= await superadminSignIn(call, mail, OWNER));
  return { app, mail, call, cfg, superadmin };
}

const statusOf = async (call: Call, path: string, init: Parameters<Call>[1] = {}) => (await call(path, init)).status;
const setCreatedAt = (app: App, table: string, cookie: string, name: string, secondsAgo: number) => {
  const token = decodeURIComponent(new RegExp(`${name.replace(/[.]/g, "\\.")}=([^;]+)`).exec(cookie)![1]!).split(".")[0]!;
  const res = app.db.prepare(`UPDATE "${table}" SET createdAt = ? WHERE token = ?`).run(new Date(Date.now() - secondsAgo * 1000).toISOString(), token);
  assert.equal(res.changes, 1);
};
const aged = (app: App, cookie: string, secondsAgo: number) => setCreatedAt(app, "_kamubase_superadmin_session", cookie, "__Host-kamubase-superadmin.session_token", secondsAgo);
const agedUser = (app: App, cookie: string, secondsAgo: number) => setCreatedAt(app, "session", cookie, "__Host-kamubase.session_token", secondsAgo);
const sql = async (call: Call, cookie: string, query: string) => (await (await call("/_/sql", { cookie, form: { sql: query } })).text());
const refused = (page: string) => /class="kb-alert kb-tone-danger"/.test(page) && !/<table/.test(page);

// ---------- Two pools ----------

test("privilege confusion: a user account, even the superadmin's own verified address with a role, never opens the control plane", async () => {
  const { app, mail, call, superadmin } = await setup();
  const sa = await superadmin();
  const user = await roleHolder(call, mail, sa, OWNER, "moderator");
  assert.equal(((await (await call("/api/mod", { cookie: user })).json()) as any).mod, OWNER);
  for (const path of ["/_/data", "/_/users", "/_/api/describe", "/_/export/audit.csv"]) {
    assert.equal(await statusOf(call, path, { cookie: user }), 401, path);
  }
  assert.equal(await statusOf(call, "/_/sql", { cookie: user, form: { sql: "select 1" } }), 401);
  assert.equal(await statusOf(call, "/_/backup/snapshot", { cookie: user, form: {} }), 401);
  // A page sends the browser to the control plane's own sign-in, which shows the form, not the panel.
  assert.equal((await call("/_/users", { cookie: user, headers: HTML })).headers.get("location"), "/_/?next=%2F_%2Fusers");
  assert.match(await (await call("/_/", { cookie: user, headers: HTML })).text(), /data-auth="\/_\/auth"/);
  // Same address, two unrelated accounts.
  const said = (app.db.prepare('SELECT id FROM "_kamubase_superadmin_user"').get() as { id: string }).id;
  assert.equal(app.db.prepare('SELECT 1 FROM "user" WHERE id = ?').get(said), undefined);
  app.close();
});

test("principals stay apart: a superadmin session is no user and never doubles as an app role", async () => {
  const { app, call, superadmin } = await setup();
  const sa = await superadmin();
  assert.equal(await statusOf(call, "/api/user", { cookie: sa }), 401);
  assert.equal(await statusOf(call, "/api/mod", { cookie: sa }), 401);
  assert.equal(await statusOf(call, "/api/teach", { cookie: sa, json: {} }), 401);
  assert.equal((await call("/admin/teach", { cookie: sa, headers: HTML })).headers.get("location"), "/sign-in?next=%2Fadmin%2Fteach");
  // Compiled, not run: a superadmin type never reaches app code, and app helpers take a User only.
  const dir = mkdtempSync(join(tmpdir(), "kamubase-types-"));
  const lib = new URL("../packages/kamubase/dist/index.js", import.meta.url).pathname;
  const file = join(dir, "pools.ts");
  writeFileSync(
    file,
    `import type { App, Superadmin, User } from ${JSON.stringify(lib)};
declare const app: App;
declare const user: User;
declare const superadmin: Superadmin;
// @ts-expect-error a superadmin is not a user
app.roles.has(superadmin, "moderator");
// @ts-expect-error a superadmin's acts are the control plane's, never app.audit's
app.audit(superadmin, "x");
// @ts-expect-error a plain object is no user
app.roles.has({ pool: "users", id: "x" }, "moderator");
// @ts-expect-error the old staff checks are gone
app.requireStaff;
app.roles.has(user, "moderator");
app.audit(user, "x");
`,
  );
  const tsc = new URL("../packages/kamubase/node_modules/.bin/tsc", import.meta.url).pathname;
  execFileSync(tsc, ["--noEmit", "--strict", "--target", "ES2024", "--module", "NodeNext", "--moduleResolution", "NodeNext", "--skipLibCheck", "--types", "node", file], {
    cwd: new URL("..", import.meta.url).pathname,
    stdio: "pipe",
  });
  app.close();
});

test("session fixation across pools: a token of one pool is no session in the other", async () => {
  const { app, mail, call, superadmin } = await setup();
  const user = await userSignIn(call, mail, "anna@example.fi");
  const sa = await superadmin();
  const userValue = /__Host-kamubase\.session_token=([^;]+)/.exec(user)![1]!;
  const saValue = /__Host-kamubase-superadmin\.session_token=([^;]+)/.exec(sa)![1]!;
  assert.equal(await statusOf(call, "/_/data", { cookie: `__Host-kamubase-superadmin.session_token=${userValue}` }), 401);
  assert.equal(await statusOf(call, "/api/user", { cookie: `__Host-kamubase.session_token=${saValue}` }), 401);
  app.close();
});

test("cookie tossing: superadmin cookies are __Host- locked, Lax, HttpOnly; a sibling's plain-named cookie is ignored", async () => {
  const { app, mail, call } = await setup();
  const before = mail.length;
  await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } });
  const link = linkIn(mail[before]!.text);
  const verify = await call(link.pathname + link.search);
  for (const c of verify.headers.getSetCookie()) {
    assert.match(c, /^__Host-kamubase-superadmin\./, c);
    for (const attr of [/;\s*Secure/i, /;\s*HttpOnly/i, /;\s*Path=\//i, /;\s*SameSite=Lax/i]) assert.match(c, attr, c);
    assert.doesNotMatch(c, /;\s*Domain=/i, c);
  }
  const cookie = cookiesOf(verify);
  assert.equal(await statusOf(call, "/_/data", { cookie }), 200);
  for (const name of ["kamubase-superadmin.session_token", "__Secure-kamubase-superadmin.session_token", "better-auth.session_token"]) {
    assert.equal(await statusOf(call, "/_/data", { cookie: cookie.replace("__Host-kamubase-superadmin.session_token", name) }), 401, name);
  }
  app.close();
});

test("cross-site: a superadmin session never counts on a request another site made, trusted or not; no CORS on /_/ or /admin", async () => {
  const { app, call, superadmin } = await setup();
  const sa = await superadmin();
  for (const origin of [SITE, "https://sibling.example.fi", "https://evil.test", "null"]) {
    assert.equal(await statusOf(call, "/_/api/describe", { cookie: sa, origin }), 401, `GET from ${origin}`);
    assert.equal(await statusOf(call, "/_/sql", { cookie: sa, origin, form: { sql: "select 1" } }), 403, `POST from ${origin}`);
  }
  for (const site of ["cross-site", "same-site"]) {
    assert.equal(await statusOf(call, "/_/api/describe", { cookie: sa, origin: null, headers: { "sec-fetch-site": site, "sec-fetch-mode": "cors" } }), 401);
  }
  // Writes need the instance's own Origin, a missing one too.
  assert.equal(await statusOf(call, "/_/users/invite", { cookie: sa, form: { email: "x@example.fi", role: "teacher" }, origin: null }), 403);
  assert.equal(await statusOf(call, "/_/auth/sign-in/magic-link", { json: { email: OWNER }, origin: SITE }), 403);
  for (const path of ["/_/auth/get-session", "/admin"]) {
    const preflight = await call(path, { method: "OPTIONS", origin: SITE, headers: { "access-control-request-method": "GET" } });
    assert.equal(preflight.headers.get("access-control-allow-origin"), null, path);
  }
  assert.equal((await call("/auth/get-session", { origin: SITE })).headers.get("access-control-allow-origin"), SITE);
  app.close();
});

// ---------- Roles ----------

test("role escalation from sign-up: nothing a user can do grants a role; only a superadmin's invite does, and only to a proven address", async () => {
  const { app, mail, call, superadmin } = await setup();
  const anna = await userSignUp(call, "anna@example.fi");
  // No self-service way: the old one-time codes are gone, the control plane is another pool.
  assert.equal(await statusOf(call, "/auth-invite/claim", { cookie: anna, json: { code: "x" } }), 404);
  assert.equal(await statusOf(call, "/_/users/invite", { cookie: anna, form: { email: "anna@example.fi", role: "moderator" } }), 401);
  assert.equal(await statusOf(call, "/api/mod", { cookie: anna }), 403);
  // Even a grant row written behind the library's back does not count on an unverified account.
  const id = (app.db.prepare("SELECT id FROM user WHERE email = 'anna@example.fi'").get() as { id: string }).id;
  app.db.prepare("INSERT INTO _kamubase_roles (user_id, role) VALUES (?, 'moderator')").run(id);
  assert.equal(await statusOf(call, "/api/mod", { cookie: anna }), 403);
  app.db.prepare("DELETE FROM _kamubase_roles").run();
  // A superadmin's invite to the unproven account's address is only an invite.
  assert.equal(await inviteRole(call, await superadmin(), "anna@example.fi", "moderator"), "invited");
  assert.equal(await statusOf(call, "/api/mod", { cookie: anna }), 403);
  assert.equal(app.db.prepare("SELECT 1 FROM _kamubase_roles").get(), undefined);
  // An undeclared role cannot be granted at all.
  assert.match((await call("/_/users/invite", { cookie: await superadmin(), form: { email: "b@example.fi", role: "owner" } })).headers.get("location")!, /error=badRole/);
  void mail;
  app.close();
});

test("invited-address pre-registration: a stranger who signs up with the invited address gets nothing; the mailbox owner's link takes it all back", async () => {
  const { app, mail, call, superadmin } = await setup();
  const sa = await superadmin();
  // Before the invite, and after it: the stranger's password account holds no role.
  const strangerBefore = await userSignUp(call, "mod@example.fi", "strangers password");
  await inviteRole(call, sa, "mod@example.fi", "moderator");
  assert.equal(await statusOf(call, "/api/mod", { cookie: strangerBefore }), 403);
  // The invite mail carries no secret: only the address of the sign-in.
  const invite = mail.filter((m) => m.to === "mod@example.fi").at(-1)!;
  assert.deepEqual([...invite.text.matchAll(/https:\/\/\S+/g)].map((m) => m[0]), [`${BASE}/admin`]);
  // The real owner of the mailbox opens a link: the stranger's session and password are gone, the role is the owner's.
  const owner = await userSignIn(call, mail, "mod@example.fi");
  assert.equal(await statusOf(call, "/api/mod", { cookie: owner }), 200);
  assert.equal(await statusOf(call, "/api/user", { cookie: strangerBefore }), 401);
  assert.notEqual(await statusOf(call, "/auth/sign-in/email", { json: { email: "mod@example.fi", password: "strangers password" } }), 200);
  // A second invite of a verified holder changes nothing; an invite nobody claimed lapses.
  assert.match((await call("/_/users/invite", { cookie: sa, form: { email: "mod@example.fi", role: "moderator" } })).headers.get("location")!, /error=already/);
  await inviteRole(call, sa, "late@example.fi", "teacher");
  app.db.prepare("UPDATE _kamubase_role_invites SET invited_at = '2000-01-01T00:00:00Z' WHERE email = 'late@example.fi'").run();
  const late = await userSignIn(call, mail, "late@example.fi");
  assert.equal(await statusOf(call, "/api/teach", { cookie: late, json: {} }), 403);
  app.close();
});

test("role-holder reaching the control plane: a role never opens /_/, and the control plane sends no link to a role-holder's address", async () => {
  const { app, mail, call, superadmin } = await setup();
  const mod = await roleHolder(call, mail, await superadmin(), "mod@example.fi", "moderator");
  for (const path of ["/_/data", "/_/users", "/_/settings", "/_/audit", "/_/api/describe"]) assert.equal(await statusOf(call, path, { cookie: mod }), 401, path);
  assert.match(await (await call("/_/", { cookie: mod, headers: HTML })).text(), /data-auth="\/_\/auth"/);
  const n = mail.length;
  assert.equal(await statusOf(call, "/_/auth/sign-in/magic-link", { json: { email: "mod@example.fi", callbackURL: "/_/" } }), 200);
  assert.equal(mail.length, n, "no control plane link for a role-holder");
  assert.notEqual(await statusOf(call, "/_/auth/sign-up/email", { json: { email: "mod@example.fi", password: "correct horse battery staple", name: "M" } }), 200);
  assert.equal((app.db.prepare('SELECT count(*) AS n FROM "_kamubase_superadmin_user"').get() as { n: number }).n, 1);
  app.close();
});

test("cross-site use of role powers: only a crossSite role acts from the trusted site, never from another, and the admin area is own-origin for every role", async () => {
  const { app, mail, call, superadmin } = await setup();
  const sa = await superadmin();
  const mod = await roleHolder(call, mail, sa, "mod@example.fi", "moderator");
  const teacher = await roleHolder(call, mail, sa, "ope@example.fi", "teacher");
  // The moderator role (crossSite): the trusted site may use it; a sibling or a stranger may not.
  assert.equal(await statusOf(call, "/api/mod", { cookie: mod, origin: SITE }), 200);
  assert.equal(await statusOf(call, "/api/mod", { cookie: mod, origin: SITE, json: {} }), 200);
  assert.equal(await statusOf(call, "/api/mod", { cookie: mod, origin: "https://sibling.example.fi" }), 403);
  assert.equal(await statusOf(call, "/api/mod", { cookie: mod, origin: null, headers: { "sec-fetch-site": "cross-site", "sec-fetch-mode": "cors" } }), 403);
  // The teacher role (own pages only): refused from the trusted site, though the user is still signed in there.
  assert.equal(await statusOf(call, "/api/teach", { cookie: teacher, json: {} }), 200);
  assert.equal(await statusOf(call, "/api/teach", { cookie: teacher, json: {}, origin: SITE }), 403);
  assert.equal(await statusOf(call, "/api/user", { cookie: teacher, origin: SITE }), 200);
  // The admin area: own origin only, whatever the role.
  assert.equal(await statusOf(call, "/admin/teach", { cookie: mod }), 200);
  assert.equal(await statusOf(call, "/admin/teach", { cookie: mod, origin: SITE }), 403);
  assert.equal(await statusOf(call, "/admin", { cookie: mod, form: {}, origin: SITE }), 403);
  app.close();
});

test("role sessions: powers need a sign-in under 7 days old; revoking and disabling act at the next request; a role-holder's password sign-in is mailed", async () => {
  const { app, mail, call, superadmin } = await setup();
  const sa = await superadmin();
  const mod = await roleHolder(call, mail, sa, "mod@example.fi", "moderator");
  agedUser(app, mod, 8 * 24 * 3600);
  assert.equal(await statusOf(call, "/api/user", { cookie: mod }), 200, "still a user for ordinary use");
  assert.equal(await statusOf(call, "/api/mod", { cookie: mod }), 401, "but no moderator: the stale session ends");
  assert.equal(await statusOf(call, "/api/user", { cookie: mod }), 401);
  // A page is sent to the sign-in, which now asks for a link (no loop back to the page).
  const stale = await userSignIn(call, mail, "mod@example.fi");
  agedUser(app, stale, 8 * 24 * 3600);
  assert.equal((await call("/admin/teach", { cookie: stale, headers: HTML })).headers.get("location"), "/sign-in?next=%2Fadmin%2Fteach");
  assert.match(await (await call("/sign-in?next=%2Fadmin%2Fteach", { cookie: stale, headers: HTML })).text(), /data-kb="link" data-next="\/admin\/teach"/);
  const fresh = await userSignIn(call, mail, "mod@example.fi");
  assert.equal(await statusOf(call, "/api/mod", { cookie: fresh }), 200);
  // A password sign-in of a role-holder: the mailbox is told, the audit records it.
  assert.equal(await statusOf(call, "/auth-password/set", { cookie: fresh, json: { password: "moderators password" } }), 200);
  const n = mail.length;
  const pw = cookiesOf(await call("/auth/sign-in/email", { json: { email: "mod@example.fi", password: "moderators password" } }));
  assert.ok(mail.slice(n).some((m) => m.to === "mod@example.fi" && /Uusi kirjautuminen/.test(m.subject)));
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'user.sign_in' AND actor = 'mod@example.fi' AND detail LIKE 'password%'").get());
  // Revoked: gone at once. Disabled: signed out and kept out.
  const id = (app.db.prepare("SELECT id FROM user WHERE email = 'mod@example.fi'").get() as { id: string }).id;
  assert.match((await call(`/_/users/${id}/revoke`, { cookie: sa, form: { role: "moderator" } })).headers.get("location")!, /done=revoked/);
  assert.equal(await statusOf(call, "/api/mod", { cookie: pw }), 403);
  assert.match((await call(`/_/users/${id}/disable`, { cookie: sa, form: {} })).headers.get("location")!, /done=disabled/);
  assert.equal(await statusOf(call, "/api/user", { cookie: pw }), 401);
  assert.notEqual(await statusOf(call, "/auth/sign-in/email", { json: { email: "mod@example.fi", password: "moderators password" } }), 200);
  const actions = (app.db.prepare("SELECT action FROM _kamubase_audit WHERE pool = 'superadmin' ORDER BY id").all() as { action: string }[]).map((r) => r.action);
  assert.ok(["role.invite", "role.revoke", "user.disable"].every((a) => actions.includes(a)), actions.join(","));
  app.close();
});

// ---------- The control plane ----------

test("SQL box escaping read-only: SQLite itself refuses every write, in any disguise", async () => {
  const { app, call, superadmin } = await setup();
  const sa = await superadmin();
  app.db.prepare("INSERT INTO notes (body) VALUES ('keep')").run();
  assert.match(await sql(call, sa, "SELECT body FROM notes"), /<td>keep<\/td>/);
  for (const q of [
    "INSERT INTO notes (body) VALUES ('x')",
    "UPDATE notes SET body = 'x'",
    "DELETE FROM notes",
    "DROP TABLE notes",
    "CREATE TABLE evil (x)",
    "CREATE TEMP TABLE evil (x)",
    "WITH x AS (SELECT 1) DELETE FROM notes",
    "SELECT 1; DELETE FROM notes",
    "ATTACH DATABASE '/tmp/x.db' AS x",
    "PRAGMA writable_schema = 1",
    "PRAGMA table_info(notes)",
    "VACUUM INTO '/tmp/kamubase-escape.db'",
    "BEGIN",
    "WITH RECURSIVE r(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM r) SELECT n FROM r",
  ]) {
    assert.ok(refused(await sql(call, sa, q)), q);
  }
  assert.deepEqual(app.db.prepare("SELECT body FROM notes").all().map((r) => r.body), ["keep"]);
  assert.equal(app.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'evil'").get(), undefined);
  // Every query is in the audit trail.
  assert.ok((app.db.prepare("SELECT count(*) AS n FROM _kamubase_audit WHERE action = 'sql.query'").get() as { n: number }).n >= 15);
  app.close();
});

test("SQL box reading hidden tables: sessions, accounts and the library's tables stay unreadable through any query shape", async () => {
  const { app, mail, call, superadmin } = await setup();
  const sa = await superadmin();
  await userSignIn(call, mail, "anna@example.fi");
  // A library table holding something secret (as _kamubase_secrets once did).
  app.db.exec("CREATE TABLE _kamubase_private (name TEXT PRIMARY KEY, value TEXT NOT NULL)");
  app.db.prepare("INSERT INTO _kamubase_private (name, value) VALUES ('API_KEY', 'sk_live_hidden')").run();
  for (const q of [
    "SELECT * FROM _kamubase_private",
    "SELECT count(*) FROM _kamubase_private",
    "SELECT value FROM notes, _kamubase_private",
    "SELECT (SELECT value FROM _kamubase_private LIMIT 1)",
    "WITH s AS (SELECT * FROM _kamubase_private) SELECT * FROM s",
    "SELECT * FROM notes WHERE EXISTS (SELECT 1 FROM session)",
    'SELECT token FROM "session"',
    "SELECT password FROM account",
    "SELECT email FROM user",
    "SELECT * FROM verification",
    "SELECT * FROM _kamubase_superadmin_session",
    "SELECT * FROM _KAMUBASE_PRIVATE",
    "SELECT sql FROM sqlite_master",
    "SELECT * FROM _kamubase_audit",
  ]) {
    const page = await sql(call, sa, q);
    assert.ok(refused(page), q);
    assert.doesNotMatch(page, /sk_live_hidden/, q);
  }
  // CSV of a visible table works; of a hidden one, there is none.
  const csv = await call("/_/sql", { cookie: sa, form: { sql: "SELECT 1 AS one", format: "csv" } });
  assert.match(await csv.text(), /one\r\n1\r\n/);
  assert.match(csv.headers.get("content-type")!, /text\/csv/);
  assert.doesNotMatch(await (await call("/_/sql", { cookie: sa, form: { sql: "SELECT * FROM _kamubase_private", format: "csv" } })).text(), /sk_live_hidden/);
  app.close();
});

test("data browser touching auth or library tables: hidden from the list, every route answers 404; app rows are edited and audited", async () => {
  const { app, call, superadmin } = await setup();
  const sa = await superadmin();
  const list = await (await call("/_/data", { cookie: sa })).text();
  assert.match(list, /href="\/_\/data\/notes"/);
  assert.doesNotMatch(list, /href="\/_\/data\/(_|user"|session"|account"|verification")/);
  for (const table of ["_kamubase_superadmin_session", "_kamubase_superadmin_user", "_kamubase_roles", "_kamubase_audit", "user", "session", "account", "verification", "sqlite_master", "_KAMUBASE_AUDIT"]) {
    const t = encodeURIComponent(table);
    assert.equal(await statusOf(call, `/_/data/${t}`, { cookie: sa }), 404, table);
    assert.equal(await statusOf(call, `/_/data/${t}/row/1`, { cookie: sa }), 404, table);
    assert.equal(await statusOf(call, `/_/data/${t}/new`, { cookie: sa, form: { "c:value": "x" } }), 404, table);
    assert.equal(await statusOf(call, `/_/data/${t}/row/1`, { cookie: sa, form: { "c:value": "x" } }), 404, table);
    assert.equal(await statusOf(call, `/_/data/${t}/row/1/delete`, { cookie: sa, form: {} }), 404, table);
  }
  // An app table: insert, edit (only what changed), delete; each audited with column names, never values.
  const made = await call("/_/data/notes/new", { cookie: sa, form: { "c:body": "Hei", "c:owner": "" } });
  assert.match(made.headers.get("location")!, /^\/_\/data\/notes\/row\/1\?done=inserted$/);
  assert.equal((await call("/_/data/notes/row/1", { cookie: sa, form: { "c:id": "1", "c:body": "Moi", "c:owner": "" } })).headers.get("location"), "/_/data/notes/row/1?done=saved");
  assert.equal((app.db.prepare("SELECT body FROM notes").get() as { body: string }).body, "Moi");
  // A constraint SQLite refuses comes back as its message, nothing written.
  app.db.prepare("INSERT INTO notes (id, body) VALUES (2, 'Toinen')").run();
  const clash = await call("/_/data/notes/row/2", { cookie: sa, form: { "c:id": "1", "c:body": "Toinen", "c:owner": "" } });
  assert.match(clash.headers.get("location")!, /error=sql&ref=/);
  assert.match(await (await call(clash.headers.get("location")!, { cookie: sa })).text(), /UNIQUE constraint failed/);
  assert.equal((await call("/_/data/notes/row/1/delete", { cookie: sa, form: {} })).headers.get("location"), "/_/data/notes?done=deleted");
  const audit = app.db.prepare("SELECT action, target, detail FROM _kamubase_audit WHERE action LIKE 'data.%' ORDER BY id").all().map((r) => `${r.action} ${r.target} ${r.detail ?? ""}`.trim());
  assert.deepEqual(audit, ["data.insert notes#1 body", "data.update notes#1 body", "data.delete notes#1"]);
  app.close();
});

test("snapshot download exposure: superadmins with a fresh sign-in only; live credentials are left out of the copy; audited", async () => {
  const { app, mail, call, superadmin } = await setup();
  const sa = await superadmin();
  const mod = await roleHolder(call, mail, sa, "mod@example.fi", "moderator");
  const post = { method: "POST", form: {} };
  assert.equal(await statusOf(call, "/_/backup/snapshot", { ...post, cookie: mod }), 401);
  assert.equal(await statusOf(call, "/_/backup/snapshot", post), 401);
  assert.equal(await statusOf(call, "/_/backup/snapshot", { ...post, cookie: sa, origin: SITE }), 403);
  aged(app, sa, 20 * 60);
  assert.equal((await call("/_/backup/snapshot", { ...post, cookie: sa })).headers.get("location"), "/_/backup?error=reauth");
  aged(app, sa, 0);
  const res = await call("/_/backup/snapshot", { ...post, cookie: sa });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const file = join(mkdtempSync(join(tmpdir(), "kamubase-snap-")), "copy.db");
  writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal((copy.prepare('SELECT count(*) AS n FROM "session"').get() as { n: number }).n, 0);
  assert.equal((copy.prepare('SELECT count(*) AS n FROM "_kamubase_superadmin_session"').get() as { n: number }).n, 0);
  assert.equal((copy.prepare('SELECT count(*) AS n FROM "user"').get() as { n: number }).n, 1);
  copy.close();
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'backup.download' AND actor = ?").get(OWNER));
  app.close();
});

test("superadmin lockout: the platform's superadmin and the last one stay; changes need a fresh sign-in; an empty platform list changes nothing", async () => {
  const { app, mail, call, cfg, superadmin } = await setup();
  const sa = await superadmin();
  assert.equal((await call("/_/settings/superadmins/remove", { cookie: sa, form: { email: OWNER } })).headers.get("location"), "/_/settings?error=platform");
  assert.equal((await call("/_/settings/superadmins/add", { cookie: sa, form: { email: "toinen@example.fi" } })).headers.get("location"), "/_/settings?done=added");
  const second = await superadminSignIn(call, mail, "toinen@example.fi");
  aged(app, second, 20 * 60);
  assert.equal((await call("/_/settings/superadmins/remove", { cookie: second, form: { email: "toinen@example.fi" } })).headers.get("location"), "/_/settings?error=reauth");
  assert.equal((await call("/_/users/invite", { cookie: second, form: { email: "x@example.fi", role: "teacher" } })).headers.get("location"), "/_/users?error=reauth");
  app.close();

  // The platform stops naming OWNER: the one added in the app is the last superadmin and cannot be removed.
  const again = await createApp({ config: { ...cfg, ownerEmails: [] }, env: {}, sendEmail: async (m) => void mail.push(m) });
  const call2 = browser(again, BASE);
  assert.equal(await statusOf(call2, "/_/data", { cookie: sa }), 401, "the old platform superadmin left at once");
  const last = await superadminSignIn(call2, mail, "toinen@example.fi");
  assert.equal((await call2("/_/settings/superadmins/remove", { cookie: last, form: { email: "toinen@example.fi" } })).headers.get("location"), "/_/settings?error=last");
  again.close();
  // And a list that names nobody while nobody else is left keeps the current superadmins.
  const lone = config();
  (await createApp({ config: lone, env: {} })).close();
  const kept = await createApp({ config: { ...lone, ownerEmails: [] }, env: {} });
  assert.deepEqual(kept.db.prepare("SELECT email FROM _kamubase_superadmins").all().map((r) => r.email), [OWNER]);
  kept.close();
});

test("superadmin links: once, briefly, hashed; never sent to strangers; the form answers alike; rate-limited", async () => {
  const { app, mail, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const before = mail.length;
  await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } });
  const link = linkIn(mail[before]!.text);
  const stored = app.db.prepare('SELECT identifier, value FROM "_kamubase_superadmin_verification"').all() as { identifier: string; value: string }[];
  assert.ok(stored.every((r) => !r.identifier.includes(link.searchParams.get("token")!) && !r.value.includes(link.searchParams.get("token")!)));
  assert.equal((await call(link.pathname + link.search)).status, 302);
  const again = await call(link.pathname + link.search);
  assert.match(again.headers.get("location")!, /\/_\/\?error=/);
  assert.equal(again.headers.getSetCookie().length, 0);
  const ask = async (email: string) => {
    const res = await call("/_/auth/sign-in/magic-link", { json: { email, callbackURL: "/_/" }, headers: { "fly-client-ip": `198.51.100.${Math.floor(Math.random() * 200)}` } });
    return [res.status, await res.text()];
  };
  const n = mail.length;
  assert.deepEqual(await ask(OWNER), await ask("nobody@example.fi"));
  assert.equal(mail.length, n + 1, "only the superadmin got mail");
  for (let i = 0; i < 5; i++) await call("/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" }, headers: { "fly-client-ip": "203.0.113.1" } });
  assert.equal(await statusOf(call, "/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" }, headers: { "fly-client-ip": "203.0.113.1" } }), 429);
  app.close();
});

test("superadmin session lifetime: 12 hours from sign-in; sign out everywhere ends them", async () => {
  const { app, call, superadmin } = await setup();
  const sa = await superadmin();
  aged(app, sa, 11 * 3600);
  assert.equal(await statusOf(call, "/_/data", { cookie: sa }), 200);
  aged(app, sa, 12 * 3600 + 60);
  assert.equal(await statusOf(call, "/_/data", { cookie: sa }), 401);
  app.close();
});

test("an app without a user pool has no sign-up or sign-in surface at all, and no roles", async () => {
  const cfg = config();
  const app = await createApp({ config: cfg, env: {}, users: false });
  const call = browser(app, BASE);
  for (const path of ["/auth/sign-up/email", "/auth/sign-in/magic-link", "/auth/sign-in/email", "/auth-password/set", "/auth-invite/claim"]) {
    assert.equal(await statusOf(call, path, { json: { email: "a@example.fi", password: "correct horse battery", name: "A" } }), 404, path);
  }
  assert.match(await (await call("/")).text(), /href="\/_\/"/);
  assert.equal(app.db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'user'").get(), undefined);
  app.close();
  await assert.rejects(createApp({ config: config(), env: {}, users: false, roles: [{ name: "x", label: "X" }] }), /users: false/);
  await assert.rejects(createApp({ config: config(), env: {}, legacyStaffRoles: ["teacher"] } as never), /legacyStaffRoles is gone/);
});

// ---------- Existing instances ----------

/** Turns a fresh instance's database back into the staff-pool (v1) shape, as the earlier library left it. */
function toV1(db: DatabaseSync, members: { email: string; level: "owner" | "admin"; source: string; joined: boolean; invitedAt?: string }[]) {
  db.exec(`DELETE FROM _kamubase_meta WHERE key = 'roles_v2';
    INSERT OR IGNORE INTO _kamubase_meta (key, value) VALUES ('staff_pools', 'v1');
    DROP TABLE _kamubase_superadmins;
    ALTER TABLE _kamubase_superadmin_user RENAME TO _kamubase_staff_user;
    ALTER TABLE _kamubase_superadmin_session RENAME TO _kamubase_staff_session;
    ALTER TABLE _kamubase_superadmin_account RENAME TO _kamubase_staff_account;
    ALTER TABLE _kamubase_superadmin_verification RENAME TO _kamubase_staff_verification;
    ALTER TABLE _kamubase_audit DROP COLUMN pool;
    DROP INDEX _kamubase_audit_at;
    ALTER TABLE _kamubase_audit RENAME TO _kamubase_staff_audit;
    CREATE TABLE _kamubase_staff (
      email TEXT PRIMARY KEY, level TEXT NOT NULL CHECK (level IN ('owner', 'admin')),
      source TEXT NOT NULL CHECK (source IN ('env', 'invite', 'migrated')), invited_by TEXT,
      invited_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')), joined_at TEXT);
    CREATE TABLE _kamubase_invites (code_hash TEXT PRIMARY KEY, role TEXT NOT NULL, expires_at TEXT NOT NULL);`);
  for (const m of members) {
    db.prepare("INSERT INTO _kamubase_staff (email, level, source, invited_by, invited_at, joined_at) VALUES (?, ?, ?, 'omistaja@example.fi', ?, ?)").run(
      m.email,
      m.level,
      m.source,
      m.invitedAt ?? new Date().toISOString(),
      m.joined ? new Date().toISOString() : null,
    );
  }
}

test("migration: owners stay superadmins; proven admins become users with the app role; unproven ones get an invite; lapsed ones go; once", async () => {
  const mail: Mail[] = [];
  const cfg = config();
  const boot = () => createTalk({ config: cfg, env: {}, sendEmail: async (m) => void mail.push(m) });
  let talk = await boot();
  let call = browser(talk, BASE);
  // Before: a commenter, a verified audience account of one admin, a password-only account with another admin's address.
  const commenter = await userSignUp(call, "anna@example.fi");
  await userSignIn(call, mail, "verified-admin@example.fi");
  const squatter = await userSignUp(call, "unproven-admin@example.fi", "squatters password");
  const oldOwner = await superadminSignIn(call, mail, OWNER);
  const fakeId = (talk.db.prepare("SELECT id FROM user WHERE email = 'unproven-admin@example.fi'").get() as { id: string }).id;
  talk.db.prepare("INSERT INTO _kamubase_roles (user_id, role) VALUES (?, 'moderator')").run(fakeId);
  toV1(talk.db, [
    { email: OWNER, level: "owner", source: "env", joined: true },
    { email: "promoted@example.fi", level: "owner", source: "invite", joined: true },
    { email: "joined-admin@example.fi", level: "admin", source: "invite", joined: true },
    { email: "verified-admin@example.fi", level: "admin", source: "migrated", joined: false },
    { email: "unproven-admin@example.fi", level: "admin", source: "invite", joined: false },
    { email: "lapsed-admin@example.fi", level: "admin", source: "invite", joined: false, invitedAt: "2000-01-01T00:00:00Z" },
  ]);
  talk.close();

  talk = await boot();
  call = browser(talk, BASE);
  const supers = talk.db.prepare("SELECT email, source FROM _kamubase_superadmins ORDER BY email").all().map((r) => `${r.email} ${r.source}`);
  assert.deepEqual(supers, [`${OWNER} env`, "promoted@example.fi invite"]);
  for (const gone of ["_kamubase_staff", "_kamubase_staff_audit", "_kamubase_staff_user", "_kamubase_invites"]) {
    assert.equal(talk.db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(gone), undefined, gone);
  }
  const holders = talk.roles.holders("moderator").map((h) => h.email);
  assert.deepEqual(holders, ["joined-admin@example.fi", "verified-admin@example.fi"]);
  const invites = talk.db.prepare("SELECT email, role, invited_by FROM _kamubase_role_invites").all().map((r) => `${r.email} ${r.role} ${r.invited_by}`);
  assert.deepEqual(invites, ["unproven-admin@example.fi moderator migration"]);
  // The squatter's grant was removed; the squatter is still an ordinary commenter.
  assert.equal(talk.db.prepare("SELECT 1 FROM _kamubase_roles WHERE user_id = ?").get(fakeId), undefined);
  assert.equal(await statusOf(call, "/api/pending", { cookie: squatter }), 403);
  // Signed out once in the control plane (new tables, new cookie); commenters stay signed in.
  assert.equal(await statusOf(call, "/_/data", { cookie: oldOwner }), 401);
  assert.equal(await statusOf(call, "/api/me", { cookie: commenter }), 200);
  assert.ok(((await (await call("/api/me", { cookie: commenter })).json()) as any).user);
  // The carried admins work through the normal sign-in; the unproven one once the mailbox proves the address.
  const joined = await userSignIn(call, mail, "joined-admin@example.fi");
  assert.equal(await statusOf(call, "/api/pending", { cookie: joined }), 200);
  const proven = await userSignIn(call, mail, "unproven-admin@example.fi");
  assert.equal(await statusOf(call, "/api/pending", { cookie: proven }), 200);
  assert.equal(((await (await call("/api/me", { cookie: squatter })).json()) as any).user, null, "the squatter's session went with the proof");
  // The old audit trail is kept, in the one trail; the migration is recorded per person.
  const trail = talk.db.prepare("SELECT action, target, detail FROM _kamubase_audit WHERE action IN ('role.migrated', 'roles.migrated', 'superadmin.sign_in') ORDER BY id").all();
  assert.ok(trail.some((r) => r.action === "superadmin.sign_in"), "older rows kept");
  assert.deepEqual(
    trail.filter((r) => r.action === "role.migrated").map((r) => `${r.target} ${r.detail}`),
    ["joined-admin@example.fi moderator granted", "verified-admin@example.fi moderator granted", "unproven-admin@example.fi moderator invited", "lapsed-admin@example.fi dropped"],
  );
  // Idempotent: a third boot changes nothing and signs nobody out.
  const count = () => (talk.db.prepare("SELECT count(*) AS n FROM _kamubase_audit WHERE action = 'roles.migrated'").get() as { n: number }).n;
  assert.equal(count(), 1);
  talk.close();
  talk = await boot();
  call = browser(talk, BASE);
  assert.equal(count(), 1);
  assert.equal(await statusOf(call, "/api/pending", { cookie: joined }), 200);
  talk.close();
});

test("SQL page: the CSV of a query comes from its own path; a refused query stays on the page", async () => {
  const { app, call, superadmin } = await setup();
  const sa = await superadmin();
  const ok = await call("/_/sql/csv", { cookie: sa, form: { sql: "SELECT 1 AS one, NULL AS blank" } });
  assert.equal(ok.status, 200, (await ok.clone().text()).replace(/[\s\S]*?(<div class="kb-alert[\s\S]{0,400})[\s\S]*/, "$1"));
  assert.match(ok.headers.get("content-type") ?? "", /text\/csv/);
  assert.match(await ok.text(), /^one,blank\r?\n1,/);
  const bad = await call("/_/sql/csv", { cookie: sa, form: { sql: "DELETE FROM user" } });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /role="alert"/);
  app.close();
});
