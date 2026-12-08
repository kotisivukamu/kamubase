// The findings of the review before the source went public (P1-P7), one
// test per threat, named by the finding. Each fails without its fix.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { authSurface, SUPERADMIN_AUTH_CLOSED, SUPERADMIN_AUTH_OPEN, USER_AUTH_CLOSED, USER_AUTH_OPEN } from "../packages/kamubase/dist/authsurface.js";
import { pageHeaders } from "../packages/kamubase/dist/layout.js";
import { type Config, createApp, type EmailMessage, loadSite } from "../packages/kamubase/dist/index.js";
import { browser, callTool, pageCsrf, connectAgent, inviteRole, mergeCookies, superadminSignIn, tokenRequest, userSignIn, userSignUp } from "./helpers.ts";

const HOST = "base.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";

function config(extra: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), "kamubase-prepublic-")),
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
  const cfg = config(extra);
  const app = await createApp({ config: cfg, env: {}, sendEmail: async (m) => void mail.push(m), ...options });
  return { app, mail, call: browser(app, cfg.baseUrl), cfg };
}

// ---------- P6 ----------

test("P6 HSTS: every answer of an https instance carries Strict-Transport-Security (a year, no subdomains, no preload); plain http in development none", async () => {
  const { app, mail, call } = await setup();
  const sa = await superadminSignIn(call, mail, OWNER);
  const answers = [
    await call("/"),
    await call("/healthz"),
    await call("/_kamubase/ui.css"),
    await call("/auth/get-session"),
    await call("/no-such-page"),
    await call("/_/", { cookie: sa }),
    await call("/_/api/describe", { cookie: sa }),
    await call("/favicon.ico"),
    await call("/auth/sign-in/email", { json: { email: "x@example.fi", password: "wrong password" } }),
  ];
  for (const res of answers) assert.equal(res.headers.get("strict-transport-security"), "max-age=31536000", res.url);
  app.close();

  const dev = await setup({ baseUrl: "http://localhost:19999" });
  for (const path of ["/", "/healthz", "/_kamubase/ui.css", "/no-such-page"]) {
    assert.equal((await dev.call(path)).headers.get("strict-transport-security"), null, path);
  }
  dev.app.close();
});

// ---------- P7 ----------

test("P7 an agent returning to http://[::1]: the approval page answers 200 with that origin in form-action, not a 500", async () => {
  const site = loadSite({}, BASE);
  assert.match(pageHeaders(site, { form: ["http://[::1]:43117"] })["content-security-policy"], /form-action 'self' http:\/\/\[::1\]:43117/);
  assert.throws(() => pageHeaders(site, { form: ["http://[::1]:43117/path"] }));
  assert.throws(() => pageHeaders(site, { form: ["http://[::1;script-src *]"] }));
  const { app, mail, call } = await setup({}, { roles: [{ name: "editor", label: { fi: "Toimittaja", en: "Editor" } }] });
  const sa = await superadminSignIn(call, mail, OWNER);
  await inviteRole(call, sa, "toimittaja@example.fi", "editor");
  const cookie = await userSignIn(call, mail, "toimittaja@example.fi");
  const reg = await call("/auth/oauth2/register", {
    origin: null,
    json: { client_name: "IPv6 agent", redirect_uris: ["http://[::1]/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
  });
  assert.equal(reg.status, 201, await reg.clone().text());
  const clientId = ((await reg.json()) as { client_id: string }).client_id;
  const q = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: "http://[::1]:43117/callback",
    scope: "read offline_access",
    state: "s",
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    code_challenge_method: "S256",
    resource: `${BASE}/mcp`,
  });
  const authorize = await call(`/auth/oauth2/authorize?${q}`, { origin: null, cookie });
  assert.equal(authorize.status, 302, await authorize.clone().text());
  const location = authorize.headers.get("location")!;
  assert.match(location, /^\/mcp\/approve\?/);
  const page = await call(location, { origin: null, cookie });
  assert.equal(page.status, 200, await page.clone().text());
  assert.match(page.headers.get("content-security-policy") ?? "", /form-action 'self' http:\/\/\[::1\]:43117/);
  app.close();
});

// ---------- P2 ----------

test("P2 form-encoded sign-ins: the address-keyed limits cannot be walked around with another body type; 415 for anything but JSON", async () => {
  const { app, call } = await setup();
  const email = "kayttaja@example.fi";
  await call("/auth/sign-up/email", { json: { email, password: "correct horse battery", name: "K" } });
  const asForm = (path: string, form: Record<string, string>) => call(path, { form });
  // Wrong guesses in a form body: refused outright, so none of them is a free guess.
  for (let i = 0; i < 12; i++) assert.equal((await asForm("/auth/sign-in/email", { email, password: `wrong ${i}` })).status, 415);
  // Locked by JSON guesses: no other body type signs in either.
  for (let i = 0; i < 10; i++) assert.equal((await call("/auth/sign-in/email", { json: { email, password: "wrong password" } })).status, 401);
  assert.equal((await call("/auth/sign-in/email", { json: { email, password: "correct horse battery" } })).status, 429);
  assert.equal((await asForm("/auth/sign-in/email", { email, password: "correct horse battery" })).status, 415);
  for (const type of ["text/plain", "multipart/form-data; boundary=x", "application/x-www-form-urlencoded"]) {
    const res = await call("/auth/sign-in/email", { headers: { "content-type": type }, method: "POST" });
    assert.equal(res.status, 415, type);
  }
  // Every Better Auth POST the library keys a limit on, in both pools.
  for (const path of ["/auth/sign-in/magic-link", "/auth/sign-up/email", "/auth/sign-out", "/auth/update-user", "/_/auth/sign-in/email", "/_/auth/sign-in/magic-link", "/_/auth/sign-out"]) {
    assert.equal((await asForm(path, { email: OWNER, password: "x", callbackURL: "/" })).status, 415, path);
  }
  // The agents' token endpoint takes forms, as OAuth says.
  assert.notEqual((await call("/auth/oauth2/token", { origin: null, form: { grant_type: "refresh_token", refresh_token: "x", client_id: "y" } })).status, 415);
  app.close();
});

test("P2 durable wrong-password locks: a machine stopped and started again keeps counting, in both pools", async () => {
  const first = await setup();
  const email = "kayttaja@example.fi";
  await first.call("/auth/sign-up/email", { json: { email, password: "correct horse battery", name: "K" } });
  for (let i = 0; i < 10; i++) assert.equal((await first.call("/auth/sign-in/email", { json: { email, password: "wrong password" } })).status, 401);
  for (let i = 0; i < 5; i++) assert.equal((await first.call("/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" } })).status, 401);
  first.app.close();
  // The idle machine stops; the next request starts it again on the same volume.
  const again = await createApp({ config: first.cfg, env: {}, sendEmail: async () => {} });
  const call = browser(again, BASE);
  assert.equal((await call("/auth/sign-in/email", { json: { email, password: "correct horse battery" } })).status, 429);
  assert.equal((await call("/_/auth/sign-in/email", { json: { email: OWNER, password: "wrong password" } })).status, 429);
  again.close();
});

// ---------- P5 ----------

test("P5 Better Auth's endpoints: each one of the installed version is decided; only the open ones answer, the rest are 404 even signed in", async () => {
  const { app, mail, call } = await setup();
  const surface = authSurface(app)!;
  assert.ok(surface && surface.users.length > 20 && surface.superadmins.length > 20, "the app records both pools' endpoints");
  // A Better Auth upgrade that adds an endpoint fails here until it is decided (authsurface.ts and AGENTS.md).
  for (const e of surface.users) assert.ok(e in USER_AUTH_OPEN || e in USER_AUTH_CLOSED, `user pool: ${e} is new in this Better Auth; decide it`);
  for (const e of surface.superadmins) assert.ok(e in SUPERADMIN_AUTH_OPEN || e in SUPERADMIN_AUTH_CLOSED, `superadmin pool: ${e} is new in this Better Auth; decide it`);
  // And a listed one that is gone is taken out of the tables.
  for (const e of [...Object.keys(USER_AUTH_OPEN), ...Object.keys(USER_AUTH_CLOSED)]) assert.ok(surface.users.includes(e), `user pool: ${e} no longer exists`);
  for (const e of [...Object.keys(SUPERADMIN_AUTH_OPEN), ...Object.keys(SUPERADMIN_AUTH_CLOSED)]) assert.ok(surface.superadmins.includes(e), `superadmin pool: ${e} no longer exists`);

  const user = await userSignIn(call, mail, "lukija@example.fi");
  const sa = await superadminSignIn(call, mail, OWNER);
  const request = (base: string, key: string, cookie: string) => {
    const [method, path] = key.split(" ") as [string, string];
    return call(base + path.replace(/:[a-z_]+/gi, "x"), { method, cookie, ...(method === "GET" ? {} : { json: {} }) });
  };
  for (const key of Object.keys(USER_AUTH_CLOSED)) assert.equal((await request("/auth", key, user)).status, 404, `/auth ${key}`);
  for (const key of Object.keys(SUPERADMIN_AUTH_CLOSED)) assert.equal((await request("/_/auth", key, sa)).status, 404, `/_/auth ${key}`);
  // The open ones answer (whatever they make of an empty request).
  for (const key of Object.keys(USER_AUTH_OPEN)) if (key !== "POST /sign-out") assert.notEqual((await request("/auth", key, user)).status, 404, `/auth ${key}`);
  // Nothing happened to the accounts on the way.
  assert.ok(app.db.prepare(`SELECT 1 FROM "user" WHERE email = 'lukija@example.fi'`).get());
  app.close();
});

test("P5 display names: at most 80 characters, no control or text-direction characters, at sign-up and in update-user; update-user changes the name only", async () => {
  const { app, mail, call } = await setup();
  const cookie = await userSignIn(call, mail, "lukija@example.fi");
  const nameOf = () => (app.db.prepare(`SELECT name FROM "user" WHERE email = 'lukija@example.fi'`).get() as { name: string }).name;
  const update = (body: Record<string, unknown>) => call("/auth/update-user", { cookie, json: body });
  for (const bad of ["x".repeat(81), "Anna\u202Etxt.exe", "Anna\u2066x", "Anna\u200Fx", "Anna\u0007", "Anna\nBertta", "Anna\u0000"]) {
    const res = await update({ name: bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal(nameOf(), "lukija");
  assert.equal((await update({ name: "Ä".repeat(80) })).status, 200);
  assert.equal(nameOf(), "Ä".repeat(80));
  assert.equal((await update({ name: "Anna Virtanen" })).status, 200);
  assert.equal(nameOf(), "Anna Virtanen");
  // Nothing but the name: no picture URL, no other field.
  assert.equal((await update({ image: "https://evil.example/x.png" })).status, 400);
  assert.equal((app.db.prepare(`SELECT image FROM "user" WHERE email = 'lukija@example.fi'`).get() as { image: string | null }).image, null);
  // A sign-up with such a name makes no account.
  const signUp = await call("/auth/sign-up/email", { json: { email: "uusi@example.fi", password: "correct horse battery", name: "\u202Egnp.exe" } });
  assert.equal(signUp.status, 400);
  assert.equal(app.db.prepare(`SELECT 1 FROM "user" WHERE email = 'uusi@example.fi'`).get(), undefined);
  assert.equal((await call("/auth/sign-up/email", { json: { email: "uusi@example.fi", password: "correct horse battery", name: "y".repeat(81) } })).status, 400);
  app.close();
});

// ---------- P3 ----------

const EDITOR = "toimittaja@example.fi";
/** An app with an editor role and a role-gated read tool, as in test/mcp.test.ts. */
async function agentApp() {
  const s = await setup({}, { agents: "everyone", roles: [{ name: "editor", label: { fi: "Toimittaja", en: "Editor" } }] });
  s.app.db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
  s.app.db.exec("INSERT INTO notes (body) VALUES ('the editors only')");
  s.app.tool({ name: "list_notes", title: { fi: "Muistiinpanot", en: "Notes" }, description: "The notes.", role: "editor", scope: "read", handler: () => ({ notes: s.app.db.prepare("SELECT body FROM notes").all() }) });
  return s;
}
/** Registers an agent and opens authorize with the person's cookie: the approval page's address. */
async function authorizeWith(call: ReturnType<typeof browser>, cookie: string) {
  const reg = await call("/auth/oauth2/register", {
    origin: null,
    json: { client_name: "Attacker's agent", redirect_uris: ["http://localhost/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
  });
  const clientId = ((await reg.json()) as { client_id: string }).client_id;
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: "http://localhost:43117/callback", scope: "read offline_access", state: "s", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", resource: `${BASE}/mcp` });
  const res = await call(`/auth/oauth2/authorize?${q}`, { origin: null, cookie });
  assert.equal(res.status, 302, await res.clone().text());
  return res.headers.get("location")!;
}

test("P3 pre-registered address: an unverified account cannot approve an agent, and the approval page says why", async () => {
  const { app, call } = await agentApp();
  // The attacker signs up with the future editor's address and a password: unverified.
  const attacker = await userSignUp(call, EDITOR);
  const location = await authorizeWith(call, attacker);
  assert.match(location, /^\/mcp\/approve\?/);
  const page = await call(location, { origin: null, cookie: attacker });
  assert.equal(page.status, 403);
  assert.match(await page.text(), /Vahvista ensin osoitteesi/);
  const post = await call("/mcp/approve", { cookie: attacker, form: { oauth_query: location.slice("/mcp/approve?".length), decision: "approve", access: "read" } });
  assert.equal(post.status, 403);
  for (const table of ["oauthConsent", "oauthAccessToken", "oauthRefreshToken", "_kamubase_agent_grants"]) {
    assert.equal((app.db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n, 0, table);
  }
  app.close();
});

test("P3 pre-registered address: an agent approved before the address was proven stops when the owner proves it (refresh, tokens, approval)", async () => {
  const { app, mail, call } = await agentApp();
  const attacker = await userSignUp(call, EDITOR);
  // An approval an older version let an unverified account make: simulated
  // by approving while the row says verified, then putting the row back as
  // that version left it (unverified, no proof time recorded).
  app.db.prepare(`UPDATE "user" SET emailVerified = 1 WHERE email = ?`).run(EDITOR);
  const agent = await connectAgent(call, [], BASE, EDITOR, { cookie: attacker, access: "read", scope: "read offline_access" });
  app.db.prepare(`UPDATE "user" SET emailVerified = 0 WHERE email = ?`).run(EDITOR);
  app.db.exec("UPDATE _kamubase_user_state SET verified_at = NULL");
  // A superadmin invites the address; the mailbox's owner signs in by link.
  const sa = await superadminSignIn(call, mail, OWNER);
  assert.equal(await inviteRole(call, sa, EDITOR, "editor"), "invited");
  await userSignIn(call, mail, EDITOR);
  const userId = (app.db.prepare(`SELECT id FROM "user" WHERE email = ?`).get(EDITOR) as { id: string }).id;
  for (const table of ["oauthConsent", "oauthAccessToken", "oauthRefreshToken"]) {
    assert.equal((app.db.prepare(`SELECT count(*) AS n FROM ${table} WHERE userId = ?`).get(userId) as { n: number }).n, 0, table);
  }
  assert.equal(app.db.prepare("SELECT 1 FROM _kamubase_agent_grants WHERE user_id = ?").get(userId), undefined);
  // The refresh token yields nothing, and the old access token reads nothing.
  const refreshed = await tokenRequest(call, { grant_type: "refresh_token", refresh_token: agent.refreshToken, client_id: agent.clientId });
  assert.notEqual(refreshed.status, 200, JSON.stringify(refreshed.body));
  const read = await callTool(call, agent.accessToken, "list_notes");
  assert.equal(read.status, 401);
  app.close();
});

test("P3 a grant approved before the account's address was verified is refused at /mcp and at refresh, whatever made it", async () => {
  const { app, mail, call } = await agentApp();
  const sa = await superadminSignIn(call, mail, OWNER);
  await inviteRole(call, sa, EDITOR, "editor");
  const cookie = await userSignIn(call, mail, EDITOR);
  const agent = await connectAgent(call, [], BASE, EDITOR, { cookie, access: "read", scope: "read offline_access" });
  assert.equal((await callTool(call, agent.accessToken, "list_notes")).result.notes[0].body, "the editors only");
  // The address's proof is later than the approval (a row of an older version, or a race).
  const userId = (app.db.prepare(`SELECT id FROM "user" WHERE email = ?`).get(EDITOR) as { id: string }).id;
  app.db.prepare("UPDATE _kamubase_agent_grants SET approved_at = ? WHERE user_id = ?").run(new Date(Date.now() - 60_000).toISOString(), userId);
  app.db.prepare("UPDATE _kamubase_user_state SET verified_at = ? WHERE user_id = ?").run(new Date().toISOString(), userId);
  assert.equal((await callTool(call, agent.accessToken, "list_notes")).status, 401);
  const refreshed = await tokenRequest(call, { grant_type: "refresh_token", refresh_token: agent.refreshToken, client_id: agent.clientId });
  assert.notEqual(refreshed.status, 200);
  app.close();
});

// ---------- P1 ----------

test("P1 control plane writes need the session's form token: HTML on the instance's own origin with the superadmin's cookie and Origin does nothing", async () => {
  const { app, mail, call } = await setup({}, { roles: [{ name: "editor", label: { fi: "Toimittaja", en: "Editor" } }] });
  const sa = await superadminSignIn(call, mail, OWNER);
  // What a planted same-origin form sends: the instance's Origin, the cookie, the fields, no token.
  const planted = await call("/_/users/invite", { cookie: sa, form: { email: "hyokkaaja@example.fi", role: "editor" }, csrf: false, headers: { accept: "text/html" } });
  assert.equal(planted.status, 403);
  assert.match(await planted.text(), /Sivu on vanhentunut/);
  assert.equal(app.db.prepare("SELECT 1 FROM _kamubase_role_invites WHERE email = 'hyokkaaja@example.fi'").get(), undefined);
  for (const [path, form] of [
    ["/_/settings/superadmins/add", { email: "hyokkaaja@example.fi" }],
    ["/_/account/sign-out-everywhere", {}],
    ["/_/sql", { sql: "SELECT 1" }],
  ] as const) {
    assert.equal((await call(path, { cookie: sa, form, csrf: false })).status, 403, path);
  }
  assert.equal(app.db.prepare("SELECT 1 FROM _kamubase_superadmins WHERE email = 'hyokkaaja@example.fi'").get(), undefined);
  // A wrong token, or another session's, is no better; JSON gets JSON.
  const other = await superadminSignIn(call, mail, OWNER);
  const token = await pageCsrf((p) => call(p, { cookie: sa }));
  const otherToken = await pageCsrf((p) => call(p, { cookie: other }));
  assert.ok(token && otherToken && token !== otherToken);
  assert.equal((await call("/_/users/invite", { cookie: sa, form: { email: "x@example.fi", role: "editor" }, csrf: "x".repeat(token.length) })).status, 403);
  const wrong = await call("/_/users/invite", { cookie: sa, form: { email: "x@example.fi", role: "editor" }, csrf: otherToken });
  assert.equal(wrong.status, 403);
  assert.equal(((await wrong.json()) as { code: string }).code, "CSRF");
  assert.equal((await call("/_/auth/sign-out", { cookie: sa, json: {}, csrf: false })).status, 403);
  // The page's own form (the hidden field) and a script's header both work.
  const field = await call("/_/users/invite", { cookie: sa, form: { email: "oikea@example.fi", role: "editor", kb_csrf: token }, csrf: false });
  assert.equal(field.status, 303);
  assert.match(field.headers.get("location") ?? "", /done=invited/);
  assert.equal((await call("/_/users/invite", { cookie: sa, form: { email: "toinen@example.fi", role: "editor" }, headers: { "kb-csrf": token } })).status, 303);
  // Without a session there is nothing to forge: the sign-in itself needs no token.
  assert.equal((await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } })).status, 200);
  app.close();
});

test("P1 every POST form of every control plane page carries the token, and the pages give scripts a meta tag", async () => {
  const { app, mail, call } = await setup({}, { roles: [{ name: "editor", label: { fi: "Toimittaja", en: "Editor" } }] });
  app.db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  app.db.exec("INSERT INTO notes (body) VALUES ('x')");
  const sa = await superadminSignIn(call, mail, OWNER);
  await inviteRole(call, sa, "toimittaja@example.fi", "editor");
  await userSignIn(call, mail, "toimittaja@example.fi");
  const userId = (app.db.prepare(`SELECT id FROM "user"`).get() as { id: string }).id;
  const token = await pageCsrf((p) => call(p, { cookie: sa }));
  let forms = 0;
  for (const path of ["/_/", "/_/users", `/_/users/${userId}`, "/_/data", "/_/data/notes", "/_/data/notes/row/1", "/_/data/notes/new", "/_/sql", "/_/audit", "/_/usage", "/_/logs", "/_/files", "/_/cron", "/_/backup", "/_/settings", "/_/account"]) {
    const res = await call(path, { cookie: sa, headers: { accept: "text/html" } });
    assert.equal(res.status, 200, path);
    const page = await res.text();
    assert.ok(page.includes(`<meta name="kb-csrf" content="${token}">`), path);
    for (const m of page.matchAll(/<form\b[^>]*>(.{0,120})/gs)) {
      if (!/method="post"/i.test(m[0])) continue;
      forms++;
      assert.ok(m[1]!.startsWith(`<input type="hidden" name="kb_csrf" value="${token}">`), `${path}: ${m[0].slice(0, 120)}`);
    }
  }
  assert.ok(forms >= 15, String(forms));
  // Pages of the app (no superadmin session there) carry none.
  assert.doesNotMatch(await (await call("/")).text(), /kb-csrf/);
  app.close();
});
