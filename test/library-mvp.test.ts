// What every app gets from the library besides accounts: the site's icons,
// the front door's default intro and staff button, the staff home's first-run
// steps, owners' data export, and the audience's self-service account
// deletion.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Config, createApp } from "../packages/kamubase/dist/index.js";
import { browser, type Mail, roleHolder, superadminSignIn, userSignIn } from "./helpers.ts";

const BASE = "https://app.example.fi";
const OWNER = "omistaja@example.fi";
const HTML = { accept: "text/html" };

function config(extra: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), "kamubase-mvp-")),
    port: 0,
    baseUrl: BASE,
    authSecret: "",
    trustedOrigins: [],
    instanceId: "",
    ownerEmails: [OWNER],
    ...extra,
  };
}

async function setup(opts: { env?: Record<string, string>; users?: boolean } = {}) {
  const mail: Mail[] = [];
  const app = await createApp({
    config: config(),
    env: opts.env ?? {},
    users: opts.users,
    roles: opts.users === false ? undefined : [{ name: "helper", label: { fi: "Apulainen", en: "Helper" } }],
    defaultIntro: { fi: "Tämä on testipalvelu.", en: "This is a test service." },
    sendEmail: async (m) => void mail.push(m),
  });
  return { app, mail, call: browser(app, BASE) };
}

test("icons: generated from the site settings, linked from every shell, a customer route wins", async () => {
  const { app, call } = await setup({ env: { KAMUBASE_SITE_NAME: "Ähtärin leipomo", KAMUBASE_SITE_ACCENT: "#b4532a" } });
  const svg = await call("/icon.svg");
  assert.equal(svg.status, 200);
  assert.equal(svg.headers.get("content-type"), "image/svg+xml");
  const body = await svg.text();
  assert.match(body, /fill:#b4532a/);
  assert.match(body, />Ä<\/text>/);
  assert.match(body, /prefers-color-scheme:dark/);

  const ico = await call("/favicon.ico");
  assert.equal(ico.status, 200);
  assert.equal(ico.headers.get("content-type"), "image/x-icon");
  const bytes = new Uint8Array(await ico.arrayBuffer());
  assert.deepEqual([...bytes.slice(0, 4)], [0, 0, 1, 0]);
  // The PNG inside starts at byte 22.
  assert.deepEqual([...bytes.slice(22, 26)], [0x89, 0x50, 0x4e, 0x47]);

  const touch = await call("/apple-touch-icon.png");
  assert.equal(touch.headers.get("content-type"), "image/png");
  const png = new Uint8Array(await touch.arrayBuffer());
  assert.equal(new DataView(png.buffer).getUint32(16), 180);

  const door = await (await call("/", { headers: HTML })).text();
  assert.match(door, /<link rel="icon" href="\/icon.svg" type="image\/svg\+xml">/);
  assert.match(door, /<link rel="apple-touch-icon" href="\/apple-touch-icon.png">/);
  assert.match(door, /<meta name="theme-color" content="#b4532a"/);
  app.close();

  // A customer's own route for the path comes first.
  const own = await setup();
  own.app.routes.get("/favicon.ico", (c) => c.body("own", 200, { "content-type": "image/x-icon" }));
  own.app.routes.get("/icon.svg", (c) => c.body("<svg/>", 200, { "content-type": "image/svg+xml" }));
  assert.equal(await (await own.call("/favicon.ico")).text(), "own");
  assert.equal(await (await own.call("/icon.svg")).text(), "<svg/>");
  own.app.close();
});

test("icons: KAMUBASE_SITE_ICON_URL replaces them (https only, checked at boot)", async () => {
  const { app, call } = await setup({ env: { KAMUBASE_SITE_ICON_URL: "https://cdn.example.fi/icon.png" } });
  const ico = await call("/favicon.ico");
  assert.equal(ico.status, 302);
  assert.equal(ico.headers.get("location"), "https://cdn.example.fi/icon.png");
  const res = await call("/", { headers: HTML });
  assert.match(await res.text(), /<link rel="icon" href="https:\/\/cdn.example.fi\/icon.png">/);
  assert.match(res.headers.get("content-security-policy")!, /img-src 'self' https:\/\/cdn.example.fi/);
  app.close();
  await assert.rejects(setup({ env: { KAMUBASE_SITE_ICON_URL: "http://cdn.example.fi/icon.png" } }), /KAMUBASE_SITE_ICON_URL must be an https URL/);
});

test("front door: the app's default intro and a visible control panel button; the setting wins", async () => {
  const { app, call } = await setup({ users: false });
  const door = await (await call("/", { headers: HTML })).text();
  assert.match(door, /Tämä on testipalvelu\./);
  assert.match(door, /<section class="kb-card kb-door-card kb-door-staff">/);
  assert.match(door, /<a href="\/_\/" class="kb-btn kb-btn-primary/);
  app.close();
  const own = await setup({ users: false, env: { KAMUBASE_SITE_INTRO: "Leipomon uutiskirje." } });
  const text = await (await own.call("/", { headers: HTML })).text();
  assert.match(text, /Leipomon uutiskirje\./);
  assert.doesNotMatch(text, /testipalvelu/);
  own.app.close();
});

test("admin home: first-run steps until every one is done, for role-holders and on the control plane's overview", async () => {
  const { app, mail, call } = await setup();
  let done = false;
  app.addSetupStep({ label: "Lisää koodi sivullesi", text: "Kopioi rivit.", href: "/admin/install", done: () => done });
  app.addSetupStep({ label: "Kutsu tiimi", href: "/admin/team", done: () => true });
  const sa = await superadminSignIn(call, mail, OWNER);
  const helper = await roleHolder(call, mail, sa, "apu@example.fi", "helper");
  let home = await (await call("/admin", { cookie: helper, headers: HTML })).text();
  assert.match(home, /Aloita näistä/);
  assert.match(home, /1 \/ 2 tehty/);
  assert.match(home, /<a href="\/admin\/install">Lisää koodi sivullesi<\/a>/);
  assert.match(await (await call("/_/", { cookie: sa, headers: HTML })).text(), /1 \/ 2 tehty/);
  done = true;
  home = await (await call("/admin", { cookie: helper, headers: HTML })).text();
  assert.doesNotMatch(home, /Aloita näistä/);
  app.close();
});

test("data export: superadmins only, in the control plane, CSV safe for spreadsheets, every download audited", async () => {
  const { app, mail, call } = await setup();
  app.addExport({ id: "things", label: "Asiat", columns: ["id", "name"], rows: () => [[1, "=SUM(A1)"], [2, 'quote "and", comma']] });
  assert.throws(() => app.addExport({ id: "Bad Id", label: "x", columns: [], rows: () => [] }), /unique slug/);
  const owner = await superadminSignIn(call, mail, OWNER);
  const page = await (await call("/_/backup", { cookie: owner, headers: HTML })).text();
  assert.match(page, /href="\/_\/export\/things.csv"/);
  assert.match(page, /href="\/_\/export\/audit.csv"/);
  const csv = await call("/_/export/things.csv", { cookie: owner });
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get("content-disposition")!, /attachment; filename="things-\d{4}-\d\d-\d\d.csv"/);
  const bytes = new Uint8Array(await csv.arrayBuffer());
  // A byte order mark first, so a spreadsheet reads UTF-8.
  assert.deepEqual([...bytes.slice(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.equal(new TextDecoder().decode(bytes), 'id,name\r\n1,\'=SUM(A1)\r\n2,"quote ""and"", comma"\r\n');
  const audit = await (await call("/_/export/audit.csv", { cookie: owner })).text();
  assert.match(audit, /data\.export,things/);
  assert.equal((await call("/_/export/nope.csv", { cookie: owner })).status, 404);

  // A role-holder does the app's work but does not take its data away.
  const helper = await roleHolder(call, mail, owner, "apu@example.fi", "helper");
  assert.equal((await call("/_/export/things.csv", { cookie: helper })).status, 401);
  assert.equal((await call("/_/export/things.csv")).status, 401);
  app.close();
});

test("account deletion: the audience member deletes their own account, the app's hooks run in the same transaction", async () => {
  const { app, mail, call } = await setup();
  app.db.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, body TEXT)");
  app.db.exec("CREATE TABLE purchases (email TEXT)");
  const hooked: string[] = [];
  app.onUserDelete((user, db) => {
    hooked.push(user.email);
    db.prepare("DELETE FROM purchases WHERE email = ?").run(user.email);
  }, "Ostot poistetaan.");
  const cookie = await userSignIn(call, mail, "kayttaja@example.fi");
  const id = (app.db.prepare("SELECT id FROM user WHERE email = ?").get("kayttaja@example.fi") as { id: string }).id;
  app.db.prepare("INSERT INTO notes (user_id, body) VALUES (?, 'x')").run(id);
  app.db.prepare("INSERT INTO purchases VALUES ('kayttaja@example.fi')").run();

  const page = await (await call("/auth-account", { cookie, headers: HTML })).text();
  assert.match(page, /Ostot poistetaan\./);
  assert.match(page, /action="\/auth-account\/delete"/);
  // Signed out: back to the door.
  assert.equal((await call("/auth-account", { headers: HTML })).status, 303);

  // The address must be typed again.
  const wrong = await call("/auth-account/delete", { cookie, form: { email: "joku@example.fi" } });
  assert.equal(wrong.headers.get("location"), "/auth-account?error=confirm");
  assert.ok(app.db.prepare("SELECT 1 FROM user WHERE id = ?").get(id));
  // From another site: refused by the origin check.
  assert.equal((await call("/auth-account/delete", { cookie, origin: "https://evil.example", form: { email: "kayttaja@example.fi" } })).status, 403);

  const res = await call("/auth-account/delete", { cookie, form: { email: "KAYTTAJA@example.fi " } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/?deleted");
  assert.ok(res.headers.getSetCookie().some((c) => /^__Host-kamubase\.session_token=;.*Max-Age=0/.test(c)));
  assert.deepEqual(hooked, ["kayttaja@example.fi"]);
  for (const sql of ["SELECT 1 FROM user WHERE id = ?", "SELECT 1 FROM session WHERE userId = ?", "SELECT 1 FROM notes WHERE user_id = ?"]) {
    assert.equal(app.db.prepare(sql).get(id), undefined, sql);
  }
  assert.equal(app.db.prepare("SELECT 1 FROM purchases").get(), undefined);
  // The old cookie is nobody now.
  assert.equal((await call("/auth-account", { cookie, headers: HTML })).status, 303);
  const door = await (await call("/?deleted", { headers: HTML })).text();
  assert.match(door, /Tilisi on poistettu\./);
  // Recorded without the address.
  const row = app.db.prepare("SELECT pool, actor, action, target FROM _kamubase_audit WHERE action = 'user.self_delete'").get() as Record<string, string>;
  assert.deepEqual({ ...row }, { pool: "users", actor: "self", action: "user.self_delete", target: id });
  app.close();
});

test("the client IP and the role-holders are there for apps", async () => {
  const { app, call } = await setup();
  let seen: string | undefined = "unset";
  app.routes.get("/ip", (c) => {
    seen = app.clientIp(c);
    return c.text("ok");
  });
  await call("/ip", { headers: { "x-forwarded-for": "203.0.113.9" } });
  // No proxy header is trusted off Fly, and a Request has no TCP peer.
  assert.equal(seen, undefined);
  assert.deepEqual(app.roles.holders("helper"), []);
  assert.deepEqual(app.roles.definitions().map((r) => r.name), ["helper"]);
  app.close();
});
