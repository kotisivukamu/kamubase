// The control plane at /_/: what each section shows and does, on a real app
// (kamutalk). The threats (who may reach it, what the SQL box and the data
// browser refuse, the snapshot) are in test/auth-pools.test.ts.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTalk } from "./blueprint-apps.ts";
import { browser, type Mail, roleHolder, superadminSignIn, userSignUp } from "./helpers.ts";

const BASE = "https://talk.example.fi";
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";
const NOTHING_INLINE = /\sstyle=|<script>|\son[a-z]+=/i;

async function setup(migrations?: string) {
  const mail: Mail[] = [];
  const app = await createTalk({
    migrations,
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-cp-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [SITE], instanceId: "", ownerEmails: [OWNER] },
    env: { KAMUBASE_SITE_NAME: "Keskustelu", KB_SECRET_STRIPE_KEY: "sk_live_hidden" },
    sendEmail: async (m) => void mail.push(m),
  });
  const call = browser(app, BASE);
  const sa = await superadminSignIn(call, mail, OWNER);
  return { app, mail, call, sa };
}

test("every section renders for a superadmin in the design system, with the strict CSP and nothing inline", async () => {
  const { app, call, sa } = await setup();
  for (const path of ["/_/", "/_/data", "/_/data/comments", "/_/data/comments?view=structure", "/_/data/comments/new", "/_/users", "/_/sql", "/_/audit", "/_/usage", "/_/logs", "/_/files", "/_/backup", "/_/settings", "/_/account", "/_/agents"]) {
    const res = await call(path, { cookie: sa, headers: { accept: "text/html" } });
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-security-policy")!, /default-src 'self'; script-src 'self' 'inline-speculation-rules'; style-src 'self'/, path);
    const page = await res.text();
    assert.doesNotMatch(page, NOTHING_INLINE, path);
    assert.match(page, /<body class="kb kb-app kb-cp"/, path);
    assert.match(page, /<span class="kb-topbar-badge">Hallintapaneeli<\/span>/, path);
    assert.match(page, /<meta name="robots" content="noindex">/, path);
  }
  app.close();
});

test("data: each table says which migration made it and each later column which one added it", async () => {
  const extra = mkdtempSync(join(tmpdir(), "kamubase-cp-migrations-"));
  writeFileSync(join(extra, "custom_001_mood.sql"), "ALTER TABLE comments ADD COLUMN mood TEXT;");
  const { app, call, sa } = await setup(extra);
  const list = await (await call("/_/data", { cookie: sa })).text();
  assert.match(list, /href="\/_\/data\/comments">comments<\/a>[\s\S]*?comments\/001_comments\.sql/);
  const structure = await (await call("/_/data/comments?view=structure", { cookie: sa })).text();
  assert.match(structure, /held_reason[\s\S]*?comments\/001_comments\.sql/);
  assert.match(structure, /mood[\s\S]*?custom_001_mood\.sql/);
  assert.match(structure, /user_id[\s\S]*?user<\/a>\(id\)/);
  app.close();
});

test("users and roles: list with roles and verified state, invite, revoke, end sessions, disable, delete", async () => {
  const { app, mail, call, sa } = await setup();
  const anna = await userSignUp(call, "anna@example.fi");
  const mod = await roleHolder(call, mail, sa, "mod@example.fi", "moderator");
  const page = await (await call("/_/users", { cookie: sa })).text();
  assert.match(page, /mod@example\.fi[\s\S]*?Moderaattori[\s\S]*?Kyllä/);
  assert.match(page, /anna@example\.fi[\s\S]*?Ei</);
  assert.match(await (await call("/_/users?role=moderator", { cookie: sa })).text(), /mod@example\.fi/);
  assert.doesNotMatch(await (await call("/_/users?role=moderator", { cookie: sa })).text(), /anna@example\.fi/);
  // A waiting invite shows and can be cancelled.
  await call("/_/users/invite", { cookie: sa, form: { email: "new@example.fi", role: "moderator" } });
  assert.match(await (await call("/_/users", { cookie: sa })).text(), /Odottavat kutsut[\s\S]*new@example\.fi/);
  assert.equal((await call("/_/users/invites/cancel", { cookie: sa, form: { email: "new@example.fi", role: "moderator" } })).headers.get("location"), "/_/users?done=cancelled");
  // Ending a user's sessions signs them out; deleting removes the account and its comments.
  const annaId = (app.db.prepare("SELECT id FROM user WHERE email = 'anna@example.fi'").get() as { id: string }).id;
  await call("/api/comments", { cookie: anna, json: { page: "/a", body: "hei" }, origin: SITE });
  assert.match(await (await call(`/_/users/${annaId}`, { cookie: sa })).text(), /Salasanalla rekisteröitynyt käyttäjä/);
  await call(`/_/users/${annaId}/sessions/end`, { cookie: sa, form: {} });
  assert.equal(((await (await call("/api/comments/me", { cookie: anna })).json()) as any).user, null);
  assert.equal((await call(`/_/users/${annaId}/delete`, { cookie: sa, form: {} })).headers.get("location"), "/_/users?done=userDeleted");
  assert.equal(app.db.prepare("SELECT 1 FROM user WHERE id = ?").get(annaId), undefined);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM comments").get() as { n: number }).n, 0);
  void mod;
  app.close();
});

test("audit: who did what, filtered by person, action and day; role-holders' acts are in the same trail", async () => {
  const { app, mail, call, sa } = await setup();
  const mod = await roleHolder(call, mail, sa, "mod@example.fi", "moderator");
  const anna = await userSignUp(call, "anna@example.fi");
  const c = (await (await call("/api/comments", { cookie: anna, json: { page: "/a", body: "x" }, origin: SITE })).json()) as { id: number };
  await call(`/api/comments/${c.id}/approve`, { cookie: mod, json: {}, origin: SITE });
  const all = await (await call("/_/audit", { cookie: sa })).text();
  assert.match(all, /mod@example\.fi[\s\S]*?hyväksyi kommentin/);
  assert.match(all, /antoi roolin <strong>mod@example\.fi<\/strong>/);
  const byMod = await (await call("/_/audit?who=mod%40example", { cookie: sa })).text();
  assert.doesNotMatch(byMod, /antoi roolin <strong>/);
  const approvals = await (await call("/_/audit?what=comment.approve", { cookie: sa })).text();
  assert.match(approvals, /hyväksyi kommentin/);
  assert.doesNotMatch(approvals, /kirjautui hallintapaneeliin <|<td data-label="Mitä">kirjautui/);
  assert.doesNotMatch(await (await call("/_/audit?from=2000-01-01&to=2000-01-02", { cookie: sa })).text(), /hyväksyi kommentin <strong>/);
  app.close();
});

test("usage and logs: daily counts with no person in them; failed requests logged without query strings or tokens; the app's own figures", async () => {
  const { app, call, sa } = await setup();
  const anna = await userSignUp(call, "anna@example.fi");
  await call("/api/comments", { cookie: anna, json: { page: "/a", body: "x" }, origin: SITE });
  await call("/api/comments?page=nope&secret=hunter2");
  await call("/_files/videos/aB3dE5gH7jK9mN1pQ3sT5vX7z.mp4?exp=1&sig=forged");
  const usage = await (await call("/_/usage", { cookie: sa })).text();
  assert.match(usage, /Kommentit/, "kamutalk's comments per day");
  const today = (app.db.prepare("SELECT n FROM _kamubase_usage_daily WHERE metric = 'requests' AND day = date('now')").get() as { n: number }).n;
  assert.ok(today >= 3, String(today));
  assert.equal((app.db.prepare("SELECT n FROM _kamubase_usage_daily WHERE metric = 'sign_ups' AND day = date('now')").get() as { n: number }).n, 1);
  const logs = await (await call("/_/logs", { cookie: sa })).text();
  assert.match(logs, /GET \/api\/comments</);
  assert.doesNotMatch(logs, /hunter2|secret=/);
  assert.match(logs, /\/_files\/videos\/:token/);
  assert.doesNotMatch(logs, /aB3dE5gH7jK9mN1pQ3sT5vX7z/);
  // The tables are the library's: hidden from the data browser and the SQL box.
  assert.equal((await call("/_/data/_kamubase_request_log", { cookie: sa })).status, 404);
  app.close();
});

test("files: what the app stored, with sizes; a delete is audited", async () => {
  const { app, call, sa } = await setup();
  const url = new URL(await app.storage.uploadUrl("docs/hello.txt", { contentType: "text/plain" }));
  const put = await app.fetch(new Request(url, { method: "PUT", body: "hello", headers: { host: new URL(BASE).host, "content-type": "text/plain" } }));
  assert.equal(put.status, 200);
  const page = await (await call("/_/files", { cookie: sa })).text();
  assert.match(page, /docs\/hello\.txt[\s\S]*?5 B/);
  assert.equal((await call("/_/files/delete", { cookie: sa, form: { key: "docs/hello.txt" } })).headers.get("location"), "/_/files?done=fileDeleted");
  assert.deepEqual(await app.storage.list(), []);
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'file.delete' AND target = 'docs/hello.txt'").get());
  app.close();
});

test("settings: where each setting comes from, secret names never values, migrations, a test mail", async () => {
  const { app, mail, call, sa } = await setup();
  const page = await (await call("/_/settings", { cookie: sa })).text();
  assert.match(page, /KAMUBASE_SITE_NAME[\s\S]*?Keskustelu[\s\S]*?Ympäristömuuttuja/);
  assert.match(page, /KAMUBASE_SITE_INTRO[\s\S]*?Sovelluksen oletus/);
  assert.match(page, /STRIPE_KEY[\s\S]*?KB_SECRET_STRIPE_KEY/);
  assert.doesNotMatch(page, /sk_live_hidden/);
  assert.match(page, /001_comments\.sql/);
  const n = mail.length;
  assert.equal((await call("/_/settings/test-mail", { cookie: sa, form: {} })).headers.get("location"), "/_/settings?done=mailLogged");
  assert.equal(mail.slice(n)[0]!.to, OWNER);
  app.close();
});

test("settings: superadmins' remove and add are forms of their own, never one inside another", async () => {
  const { app, call, sa } = await setup();
  /** The deepest a form is opened inside another (a browser drops the inner form tag, so its button posts to the outer one). */
  const formDepth = (html: string) => {
    let depth = 0;
    let max = 0;
    for (const m of html.matchAll(/<(\/?)form\b/gi)) {
      depth += m[1] ? -1 : 1;
      max = Math.max(max, depth);
    }
    return max;
  };
  const removeForm = /<form method="post" action="\/_\/settings\/superadmins\/remove">/g;
  // The platform's superadmin alone: no remove button (named by the platform, and the last one).
  let page = await (await call("/_/settings", { cookie: sa })).text();
  assert.equal(formDepth(page), 1);
  assert.equal(page.match(removeForm)?.length ?? 0, 0);
  assert.match(page, /<form id="kb-superadmin-add" class="kb-form-grid" method="post" action="\/_\/settings\/superadmins\/add">/);
  assert.match(page, /<button[^>]*form="kb-superadmin-add"/);
  assert.equal((await call("/_/settings/superadmins/add", { cookie: sa, form: { email: "toinen@example.fi" } })).headers.get("location"), "/_/settings?done=added");
  page = await (await call("/_/settings", { cookie: sa })).text();
  assert.equal(formDepth(page), 1);
  assert.equal(page.match(removeForm)?.length, 1);
  assert.match(page, /name="email" value="toinen@example.fi"/);
  app.close();
});

test("the agent's description: tables with columns and defining migration, roles, places, routes, setting and secret names, in one call", async () => {
  const { app, call, sa } = await setup();
  const res = await call("/_/api/describe", { cookie: sa });
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.doesNotMatch(text, /sk_live_hidden/);
  const d = JSON.parse(text);
  const comments = d.tables.find((t: any) => t.name === "comments");
  assert.equal(comments.definedIn, "comments/001_comments.sql");
  assert.equal(comments.columns.find((c: any) => c.name === "held_reason").definedIn, "comments/001_comments.sql");
  assert.ok(!d.tables.some((t: any) => t.name.startsWith("_") || ["user", "session", "account", "verification"].includes(t.name)));
  assert.ok(d.hiddenTables.names.includes("_kamubase_audit"));
  assert.deepEqual(d.roles.map((r: any) => [r.name, r.crossSite]), [["moderator", true]]);
  assert.ok(d.places.some((p: any) => p.href === "/admin/comments" && p.roles.includes("moderator")));
  assert.ok(d.routes.some((r: any) => r.method === "POST" && r.path === "/api/comments/:id/:action{approve|hide}"));
  assert.ok(d.settings.some((s: any) => s.name === "KAMUBASE_SITE_NAME" && s.set));
  assert.deepEqual(d.secrets, ["STRIPE_KEY"]);
  assert.ok(d.exports.some((e: any) => e.id === "comments"));
  assert.match(d.principle, /repo/);
  app.close();
});
