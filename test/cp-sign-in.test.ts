// The control panel's door: an emailed link and a six-digit code in one
// mail, and a password tab. The threats first, one test each: a code that
// is wrong, expired, reused or past its tries; the link and the code
// spending each other; answers that never tell a superadmin's address from
// a stranger's; the limits. Two-step sign-in after the code is in
// two-factor.test.ts. See AGENTS.md, "Superadmins and users" and "The door".
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Config, createApp } from "../packages/kamubase/dist/index.js";
import { browser, type Call, cookiesOf, linkIn, type Mail, superadminSignIn } from "./helpers.ts";

const HOST = "talk.example.fi";
const BASE = `https://${HOST}`;
const OWNER = "omistaja@example.fi";
const STRANGER = "vieras@example.fi";
const PASSWORD = "correct horse battery staple";
const HTML = { accept: "text/html" };

async function setup(extra: Partial<Config> = {}) {
  const mail: Mail[] = [];
  const app = await createApp({
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-cpdoor-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: [OWNER], ...extra },
    env: {},
    sendEmail: async (m) => void mail.push(m),
  });
  return { app, mail, call: browser(app, BASE) };
}

/** Asks the door for a mail (as its first tab does); answers the mail sent, if any. */
async function ask(call: Call, mail: Mail[], email: string): Promise<Mail | undefined> {
  const before = mail.length;
  const res = await call("/_/auth/sign-in/magic-link", { json: { email, callbackURL: "/_/", errorCallbackURL: "/_/" } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { status: true });
  return mail.slice(before).find((m) => m.to === email);
}

const codeIn = (m: Mail): string => /^ {4}(\d{6})$/m.exec(m.text)![1]!;
const otherCode = (code: string, n = 1) => String((Number(code) + n * 7919) % 1_000_000).padStart(6, "0");
const signIn = (call: Call, email: string, otp: string) => call("/_/auth/sign-in/email-otp", { json: { email, otp } });
const INVALID = { code: "INVALID_OTP", message: "Invalid code" };
const audits = (app: { db: { prepare(s: string): { all(...a: unknown[]): unknown[] } } }) =>
  (app.db.prepare("SELECT detail FROM _kamubase_audit WHERE action = 'superadmin.sign_in' ORDER BY id").all() as { detail: string }[]).map((r) => r.detail.split(" ")[0]);

test("the mail: one request is one mail with a link and a six-digit code; a confirmation link goes alone", async () => {
  const { app, mail, call } = await setup();
  const m = (await ask(call, mail, OWNER))!;
  assert.match(m.subject, /^Hallintapaneelin kirjautumiskoodi \d{6}: /);
  assert.match(m.text, /^ {4}\d{6}$/m);
  assert.match(linkIn(m.text).pathname, /^\/_\/auth\/magic-link\/verify$/);
  assert.match(m.text, /voimassa 5 minuuttia/);
  assert.doesNotMatch(m.text + m.subject, /—/, "no em-dash");
  // The code is stored hashed: the six digits are nowhere in the table.
  const rows = app.db.prepare("SELECT value FROM _kamubase_superadmin_verification WHERE identifier = ?").all(`sign-in-otp-${OWNER}`) as { value: string }[];
  assert.equal(rows.length, 1);
  assert.ok(!rows[0]!.value.includes(codeIn(m)));
  // /_/reauth: the confirmation link only.
  const sa = await superadminSignIn(call, mail, OWNER);
  const before = mail.length;
  assert.equal((await call("/_/reauth", { cookie: sa, form: { next: "/_/" } })).status, 303);
  const confirm = mail.slice(before).find((x) => x.to === OWNER)!;
  assert.match(confirm.subject, /kirjautumislinkki/);
  assert.doesNotMatch(confirm.text, /^ {4}\d{6}$/m);
  app.close();
});

test("a code signs in once: the session counts, the sign-in is audited `code`, and the same mail's link and code are spent", async () => {
  const { app, mail, call } = await setup();
  const m = (await ask(call, mail, OWNER))!;
  const res = await signIn(call, OWNER, codeIn(m));
  assert.equal(res.status, 200);
  const cookie = cookiesOf(res);
  assert.match(cookie, /__Host-kamubase-superadmin\.session_token=/);
  assert.equal((await call("/_/api/describe", { cookie })).status, 200);
  assert.deepEqual(audits(app), ["code"]);
  // Reused: refused like any wrong code.
  const again = await signIn(call, OWNER, codeIn(m));
  assert.equal(again.status, 400);
  assert.deepEqual(await again.json(), INVALID);
  // The link in the same mail no longer signs in.
  const link = linkIn(m.text);
  const open = await call(link.pathname + link.search);
  assert.equal(open.status, 302);
  assert.match(open.headers.get("location")!, /error=/);
  assert.doesNotMatch(cookiesOf(open), /session_token=/);
  app.close();
});

test("a link used spends the code in the same mail (and every other link still out)", async () => {
  const { app, mail, call } = await setup();
  const first = (await ask(call, mail, OWNER))!;
  const second = (await ask(call, mail, OWNER))!;
  const link = linkIn(second.text);
  const open = await call(link.pathname + link.search);
  assert.equal(open.status, 302);
  assert.match(cookiesOf(open), /session_token=/);
  assert.deepEqual(audits(app), ["link"]);
  const late = await signIn(call, OWNER, codeIn(second));
  assert.equal(late.status, 400);
  assert.deepEqual(await late.json(), INVALID);
  const older = linkIn(first.text);
  assert.match((await call(older.pathname + older.search)).headers.get("location")!, /error=/);
  app.close();
});

test("a new request replaces the code: the old one stops working, the new one works", async () => {
  const { app, mail, call } = await setup();
  const first = (await ask(call, mail, OWNER))!;
  const second = (await ask(call, mail, OWNER))!;
  if (codeIn(first) !== codeIn(second)) assert.equal((await signIn(call, OWNER, codeIn(first))).status, 400);
  assert.equal((await signIn(call, OWNER, codeIn(second))).status, 200);
  app.close();
});

test("three wrong tries use the code up: then even the right one is refused, with the same answer", async () => {
  const { app, mail, call } = await setup();
  const m = (await ask(call, mail, OWNER))!;
  const right = codeIn(m);
  for (let i = 1; i <= 3; i++) {
    const wrong = await signIn(call, OWNER, otherCode(right, i));
    assert.equal(wrong.status, 400);
    assert.deepEqual(await wrong.json(), INVALID);
  }
  const late = await signIn(call, OWNER, right);
  assert.equal(late.status, 400);
  assert.deepEqual(await late.json(), INVALID);
  assert.deepEqual(audits(app), []);
  app.close();
});

test("an expired code is refused with the same answer as a wrong one", async () => {
  const { app, mail, call } = await setup();
  const m = (await ask(call, mail, OWNER))!;
  app.db.prepare("UPDATE _kamubase_superadmin_verification SET expiresAt = ? WHERE identifier = ?").run(new Date(Date.now() - 1000).toISOString(), `sign-in-otp-${OWNER}`);
  const res = await signIn(call, OWNER, codeIn(m));
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), INVALID);
  app.close();
});

test("no enumeration: a stranger's address gets the same answers as a superadmin's, at every step, and no mail", async () => {
  const { app, mail, call } = await setup({ limits: { "control panel sign-in code request": { max: 100 } } });
  const before = mail.length;
  assert.equal(await ask(call, mail, STRANGER), undefined);
  assert.equal(mail.length - before, 0);
  await ask(call, mail, OWNER);
  // Wrong codes, past the plugin's tries: the member's address and the stranger's answer alike.
  for (let i = 0; i < 5; i++) {
    const a = await signIn(call, OWNER, "000000");
    const b = await signIn(call, STRANGER, "000000");
    assert.deepEqual([a.status, await a.json()], [b.status, await b.json()], `try ${i + 1}`);
  }
  // A body the plugin refuses outright answers the same too.
  const odd = await call("/_/auth/sign-in/email-otp", { json: { email: STRANGER } });
  assert.deepEqual([odd.status, await odd.json()], [400, INVALID]);
  // No account was made for the stranger.
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM _kamubase_superadmin_user WHERE email = ?").get(STRANGER)!.n, 0);
  app.close();
});

test("limits: code tries per address (from any client, durable) and per client; 429 alike for a member and a stranger; JSON only", async () => {
  const { app, mail, call } = await setup({ limits: { "control panel sign-in code": { max: 2 }, "control panel sign-in code request": { max: 100 } } });
  await ask(call, mail, OWNER);
  for (const email of [OWNER, STRANGER]) {
    assert.equal((await signIn(call, email, "000000")).status, 400);
    assert.equal((await signIn(call, email, "000000")).status, 400);
    const over = await signIn(call, email, "000000");
    assert.equal(over.status, 429, email);
  }
  const perClient = await setup({ limits: { "control panel sign-in code request": { max: 2 } } });
  assert.equal((await signIn(perClient.call, OWNER, "000000")).status, 400);
  assert.equal((await signIn(perClient.call, STRANGER, "000000")).status, 400);
  assert.equal((await signIn(perClient.call, "kolmas@example.fi", "000000")).status, 429);
  perClient.app.close();
  const form = await call("/_/auth/sign-in/email-otp", { form: { email: OWNER, otp: "000000" } });
  assert.equal(form.status, 415);
  app.close();
});

test("the door: two tabs (link or code, password), the code step, its own background; nothing inline", async () => {
  const { app, call } = await setup();
  const res = await call("/_/?next=%2F_%2Fsettings", { headers: HTML });
  const page = await res.text();
  assert.match(page, /<body class="kb kb-door kb-panel"/);
  assert.match(page, /<svg class="kb-art"[\s\S]*kb-panel-grid/);
  assert.match(page, /<h1>Hallintapaneeli<\/h1>/);
  assert.match(page, /<nav role="tablist" aria-label="Kirjautumistapa" aria-orientation="horizontal"><button type="button" role="tab" id="kb-cp-tab-1" aria-controls="kb-cp-panel-1" aria-selected="true">Linkki tai koodi<\/button><button type="button" role="tab" id="kb-cp-tab-2" aria-controls="kb-cp-panel-2" aria-selected="false" tabindex="-1">Salasana<\/button><\/nav>/);
  assert.match(page, /<div role="tabpanel" id="kb-cp-panel-2" aria-labelledby="kb-cp-tab-2" tabindex="-1" hidden>[\s\S]*?data-kb="password" data-auth="\/_\/auth" data-home="\/_\/" data-next="\/_\/settings" data-two-factor="\/_\/two-factor"/);
  assert.match(page, /tunnussivullasi/);
  assert.match(page, /data-kb="link" data-then="code" data-auth="\/_\/auth"/);
  assert.match(page, /<div class="kb-code-step" hidden>[\s\S]*autocomplete="one-time-code"[\s\S]*class="kb-otp-slot"/);
  assert.match(page, /data-pending="kb-cp-code-pending"/);
  assert.doesNotMatch(page, /\sstyle=|<script(?![^>]*\ssrc=)|\son[a-z]+=/i);
  assert.doesNotMatch(page, /—/);
  assert.match(res.headers.get("content-security-policy") ?? "", /script-src 'self'/);
  for (const [lang, tab] of [["en", "Link or code"], ["sv", "Länk eller kod"]] as const) {
    const other = await createApp({
      config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-cpdoor-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: [OWNER] },
      env: { KAMUBASE_SITE_LANG: lang },
      sendEmail: async () => {},
    });
    assert.match(await (await browser(other, BASE)("/_/", { headers: HTML })).text(), new RegExp(`role="tab"[^>]*>${tab}<`));
    other.close();
  }
  app.close();
});

test("the password tab: works for a superadmin who set one, audited `password`; any other address or password answers the same 401", async () => {
  const { app, mail, call } = await setup({ ownerEmails: [OWNER, "toinen@example.fi"] });
  const sa = await superadminSignIn(call, mail, OWNER);
  assert.equal((await call("/_/account/password", { cookie: sa, form: { password: PASSWORD } })).status, 303);
  await superadminSignIn(call, mail, "toinen@example.fi");
  const ok = await call("/_/auth/sign-in/email", { json: { email: OWNER, password: PASSWORD } });
  assert.equal(ok.status, 200);
  assert.equal((await call("/_/api/describe", { cookie: cookiesOf(ok) })).status, 200);
  assert.deepEqual(audits(app).slice(-1), ["password"]);
  const answers = [];
  for (const [email, password] of [[OWNER, "wrong password here"], ["toinen@example.fi", PASSWORD], [STRANGER, PASSWORD]] as const) {
    const res = await call("/_/auth/sign-in/email", { json: { email, password } });
    answers.push([res.status, (await res.json()) as unknown]);
  }
  assert.deepEqual(answers[1], answers[0]);
  assert.deepEqual(answers[2], answers[0]);
  assert.equal(answers[0]![0], 401);
  app.close();
});
