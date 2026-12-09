// Two-step sign-in (TOTP) for superadmins: the threats first, one test each.
// The plugin (Better Auth's two-factor) holds back the session only after a
// password sign-in; the library holds back every other session (an emailed
// link, a confirmation link) until the code is accepted. See AGENTS.md,
// "Two-step sign-in".
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type App, type Config, createApp } from "../packages/kamubase/dist/index.js";
import { qrEncode } from "../packages/kamubase/dist/qr.js";
import { browser, type Call, type Mail, superadminSignIn } from "./helpers.ts";

const HOST = "talk.example.fi";
const BASE = `https://${HOST}`;
const OWNER = "omistaja@example.fi";
const OTHER = "toinen@example.fi";
const PASSWORD = "correct horse battery staple";
const SESSION = "__Host-kamubase-superadmin.session_token";
const TF_TABLE = "_kamubase_superadmin_two_factor";

async function setup(extra: Partial<Config> = {}) {
  const mail: Mail[] = [];
  const app = await createApp({
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-2fa-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: [OWNER, OTHER], ...extra },
    env: {},
    sendEmail: async (m) => void mail.push(m),
  });
  return { app, mail, call: browser(app, BASE) };
}

// ---------- A cookie jar, TOTP, and the setup ----------

/** The cookie header after a response: its Set-Cookie replaces or removes cookies of the same name. */
function jar(cookie: string, res: Response): string {
  const map = new Map(cookie.split("; ").filter(Boolean).map((c) => [c.slice(0, c.indexOf("=")), c.slice(c.indexOf("=") + 1)] as [string, string]));
  for (const set of res.headers.getSetCookie()) {
    const [pair, ...attrs] = set.split(";");
    const name = pair!.slice(0, pair!.indexOf("="));
    const gone = attrs.some((a) => /^\s*max-age=0\s*$/i.test(a)) || pair!.endsWith("=");
    if (gone) map.delete(name);
    else map.set(name, pair!.slice(pair!.indexOf("=") + 1));
  }
  return [...map].map(([k, v]) => `${k}=${v}`).join("; ");
}

function base32Decode(s: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of s.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const out: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}

/** The RFC 6238 code for `uri`'s secret, `step` periods from now. */
function totp(uri: string, step = 0): string {
  const key = base32Decode(new URL(uri).searchParams.get("secret")!);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + step));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

const unescape = (s: string) => s.replaceAll("&amp;", "&").replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">");
const sessionToken = (cookie: string) => decodeURIComponent(new RegExp(`${SESSION.replaceAll(".", "\\.")}=([^;]+)`).exec(cookie)![1]!).split(".")[0]!;

/** Turns two-step sign-in on for the session in `cookie`; answers the new cookie, the otpauth URI and the backup codes. */
async function enable(call: Call, cookie: string, password?: string) {
  const start = await call("/_/account/two-factor/enable", { cookie, form: password ? { password } : {} });
  assert.equal(start.status, 200, await start.clone().text());
  const page = await start.text();
  const uri = unescape(/otpauth:\/\/totp\/[^<"\s]+/.exec(page)![0]);
  const done = await call("/_/account/two-factor/confirm", { cookie, form: { code: code(uri) } });
  assert.equal(done.status, 200);
  const codesPage = await done.text();
  return { cookie: jar(cookie, done), uri, codes: codesIn(codesPage), page, codesPage };
}

/** The backup codes on the page that shows them (its code block, one per line). */
const codesIn = (page: string): string[] => /<pre class="kb-code"><code>([\s\S]*?)<\/code>/.exec(page)![1]!.split("\n").filter(Boolean);

// A code is accepted once (the library refuses a replay for 90 s); these are the ones used so far.
const usedCodes = new Set<string>();
/** A valid code for `uri` (this period's, the next or the last one) not used before. */
function code(uri: string): string {
  for (const step of [0, 1, -1]) {
    const c = totp(uri, step);
    if (!usedCodes.has(`${uri} ${c}`)) {
      usedCodes.add(`${uri} ${c}`);
      return c;
    }
  }
  throw new Error("no unused code in the window");
}

const status = async (call: Call, path: string, init: Parameters<Call>[1] = {}) => (await call(path, init)).status;

// ---------- Enabling ----------

test("enabling: a fresh sign-in first; the QR code and the key; a wrong code changes nothing; the right one turns it on and shows the backup codes once", async () => {
  const { app, mail, call } = await setup();
  let sa = await superadminSignIn(call, mail, OWNER);
  // A sign-in older than 15 minutes is sent to confirm first.
  app.db.prepare(`UPDATE _kamubase_superadmin_session SET createdAt = ? WHERE token = ?`).run(new Date(Date.now() - 20 * 60_000).toISOString(), sessionToken(sa));
  assert.equal((await call("/_/account/two-factor/enable", { cookie: sa, form: {} })).headers.get("location"), "/_/account?error=reauth");
  sa = await superadminSignIn(call, mail, OWNER);
  const account = await (await call("/_/account", { cookie: sa })).text();
  assert.match(account, /Kaksivaiheinen kirjautuminen[\s\S]*?Ei käytössä[\s\S]*?Suosittelemme ottamaan/);

  const start = await call("/_/account/two-factor/enable", { cookie: sa, form: {} });
  const page = await start.text();
  assert.equal(start.headers.get("cache-control"), "no-store");
  assert.match(page, /<svg class="kb-qr"[^>]*role="img" aria-label="QR-koodi todennussovellukselle"/);
  assert.doesNotMatch(page, /\sstyle=|<script>|\son[a-z]+=/i);
  const uri = unescape(/otpauth:\/\/totp\/[^<"\s]+/.exec(page)![0]);
  assert.match(uri, /^otpauth:\/\/totp\/[^?]+\?secret=[A-Z2-7]+&issuer=/);
  // Not in force before it is confirmed: the session still counts, the plain sign-in still works.
  assert.equal(await status(call, "/_/api/describe", { cookie: sa }), 200);
  assert.match(await (await call("/_/account", { cookie: sa })).text(), /aloitettu mutta ei vahvistettu/);

  const wrong = await call("/_/account/two-factor/confirm", { cookie: sa, form: { code: "000000" === totp(uri) ? "111111" : "000000" } });
  assert.equal(wrong.headers.get("location"), "/_/account?error=code");
  assert.equal((app.db.prepare("SELECT twoFactorEnabled AS on_ FROM _kamubase_superadmin_user WHERE email = ?").get(OWNER) as { on_: number }).on_, 0);

  const done = await call("/_/account/two-factor/confirm", { cookie: sa, form: { code: code(uri) } });
  assert.equal(done.status, 200);
  const codesPage = await done.text();
  const codes = codesIn(codesPage);
  for (const c of codes) assert.match(c, /^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/);
  assert.equal(codes.length, 10);
  // The plugin replaced the session; the new one has passed (the code was just given).
  sa = jar(sa, done);
  assert.equal(await status(call, "/_/api/describe", { cookie: sa }), 200);
  // Shown once: no page shows them again.
  for (const path of ["/_/account", "/_/settings"]) assert.doesNotMatch(await (await call(path, { cookie: sa })).text(), new RegExp(codes[0]!), path);
  assert.match(await (await call("/_/account", { cookie: sa })).text(), /Käytössä[\s\S]*?Varakoodeja jäljellä: 10/);
  // Audited and told by mail; the settings list shows who has it on.
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'superadmin.two_factor_on' AND actor = ?").get(OWNER));
  assert.ok(mail.some((m) => m.to === OWNER && /Kaksivaiheinen kirjautuminen otettu käyttöön/.test(m.subject)));
  const settings = await (await call("/_/settings", { cookie: sa })).text();
  assert.match(settings, /omistaja@example\.fi[\s\S]*?Käytössä<\/span>[\s\S]*?toinen@example\.fi/);
  assert.doesNotMatch(settings, /Suosittelemme kaksivaiheista/, "no recommendation for one who has it on");
  app.close();
});

test("enabling without a password: a superadmin who signs in by link only turns it on with a fresh sign-in alone; one with a password gives it too", async () => {
  const { app, mail, call } = await setup();
  const linkOnly = await superadminSignIn(call, mail, OWNER);
  await enable(call, linkOnly);
  let other = await superadminSignIn(call, mail, OTHER);
  assert.equal((await call("/_/account/password", { cookie: other, form: { password: PASSWORD } })).headers.get("location"), "/_/account?done=passwordSet");
  assert.equal((await call("/_/account/two-factor/enable", { cookie: other, form: {} })).headers.get("location"), "/_/account?error=pwWrong");
  assert.equal((await call("/_/account/two-factor/enable", { cookie: other, form: { password: "wrong password!" } })).headers.get("location"), "/_/account?error=pwWrong");
  other = (await enable(call, other, PASSWORD)).cookie;
  assert.equal(await status(call, "/_/api/describe", { cookie: other }), 200);
  app.close();
});

// ---------- Every sign-in path ----------

test("link bypass: with two-step sign-in on, an emailed link's session is no control plane session until the code is accepted", async () => {
  const { app, mail, call } = await setup();
  const { uri } = await enable(call, await superadminSignIn(call, mail, OWNER));
  const link = await superadminSignIn(call, mail, OWNER);
  // Without the code: every page sends to the step, every API refuses, Better Auth's own endpoints are not there.
  for (const path of ["/_/api/describe", "/_/data", "/_/settings", "/_/export/audit.csv"]) assert.equal(await status(call, path, { cookie: link }), 401, path);
  assert.equal((await call("/_/settings", { cookie: link, headers: { accept: "text/html" } })).headers.get("location"), "/_/?next=%2F_%2Fsettings");
  assert.equal((await call("/_/?next=%2F_%2Fsettings", { cookie: link })).headers.get("location"), "/_/two-factor?next=%2F_%2Fsettings");
  assert.equal(await status(call, "/_/sql", { cookie: link, form: { sql: "select 1" } }), 401);
  assert.equal(await status(call, "/_/account/two-factor/disable", { cookie: link, form: {} }), 401);
  assert.equal(await status(call, "/_/backup/snapshot", { cookie: link, form: {} }), 401);
  for (const path of ["/_/auth/two-factor/disable", "/_/auth/two-factor/enable", "/_/auth/two-factor/generate-backup-codes", "/_/auth/list-sessions", "/_/auth/update-user", "/_/auth/change-email", "/_/auth/get-session"]) {
    assert.equal(await status(call, path, { cookie: link, json: {} }), 404, path);
    assert.equal(await status(call, path, { cookie: link }), 404, `GET ${path}`);
  }
  // The step page asks for the code; a wrong one is refused and the session still counts for nothing.
  const step = await (await call("/_/two-factor?next=%2F_%2Fsettings", { cookie: link })).text();
  assert.match(step, /Kirjoita koodi todennussovelluksesta[\s\S]*?autocomplete="one-time-code"/);
  const wrong = await call("/_/two-factor", { cookie: link, form: { code: totp(uri) === "123456" ? "654321" : "123456", next: "/_/settings" } });
  assert.equal(wrong.headers.get("location"), "/_/two-factor?next=%2F_%2Fsettings&error=code");
  assert.equal(await status(call, "/_/api/describe", { cookie: link }), 401);
  // The right code: the same session now counts, and goes where it was going.
  const ok = await call("/_/two-factor", { cookie: link, form: { code: code(uri), next: "/_/settings" } });
  assert.equal(ok.headers.get("location"), "/_/settings");
  assert.equal(await status(call, "/_/api/describe", { cookie: link }), 200);
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'superadmin.two_factor' AND detail = 'totp'").get());
  // A confirmation link (fresh sign-in) is a sign-in like any: it asks for the code again.
  const reauth = await superadminSignIn(call, mail, OWNER, { next: "/_/backup" });
  assert.equal(await status(call, "/_/backup/snapshot", { cookie: reauth, form: {} }), 401);
  app.close();
});

test("code bypass: with two-step sign-in on, the emailed code's session is no control plane session until the TOTP code is accepted", async () => {
  const { app, mail, call } = await setup();
  const { uri } = await enable(call, await superadminSignIn(call, mail, OWNER));
  const before = mail.length;
  await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/", errorCallbackURL: "/_/" } });
  const sent = mail.slice(before).find((m) => m.to === OWNER)!;
  const res = await call("/_/auth/sign-in/email-otp", { json: { email: OWNER, otp: /^ {4}(\d{6})$/m.exec(sent.text)![1]! } });
  assert.equal(res.status, 200);
  const signed = jar("", res);
  assert.match(signed, /session_token=/);
  assert.equal(await status(call, "/_/api/describe", { cookie: signed }), 401);
  assert.equal((await call("/_/", { cookie: signed })).headers.get("location"), "/_/two-factor?next=%2F_%2F");
  const step = await (await call("/_/two-factor", { cookie: signed })).text();
  assert.match(step, /<body class="kb kb-door kb-panel"/);
  const ok = await call("/_/two-factor", { cookie: signed, form: { code: code(uri), next: "/_/" } });
  assert.equal(ok.headers.get("location"), "/_/");
  assert.equal(await status(call, "/_/api/describe", { cookie: signed }), 200);
  const rows = app.db.prepare("SELECT action, detail FROM _kamubase_audit WHERE action IN ('superadmin.sign_in', 'superadmin.two_factor') ORDER BY id").all() as { action: string; detail: string }[];
  assert.deepEqual(rows.slice(-2).map((r) => `${r.action} ${r.detail.split(" ")[0]}`), ["superadmin.sign_in code", "superadmin.two_factor totp"]);
  app.close();
});

test("password sign-in: with two-step sign-in on there is no session until the code; without it, the password signs in as before", async () => {
  const { app, mail, call } = await setup();
  // OTHER has a password and no two-step sign-in.
  const other = await superadminSignIn(call, mail, OTHER);
  await call("/_/account/password", { cookie: other, form: { password: PASSWORD } });
  const plain = await call("/_/auth/sign-in/email", { json: { email: OTHER, password: PASSWORD } });
  assert.equal(plain.status, 200);
  assert.equal(await status(call, "/_/api/describe", { cookie: jar("", plain) }), 200);

  // OWNER has both.
  let owner = await superadminSignIn(call, mail, OWNER);
  await call("/_/account/password", { cookie: owner, form: { password: PASSWORD } });
  const { uri, cookie } = await enable(call, owner, PASSWORD);
  owner = cookie;
  const res = await call("/_/auth/sign-in/email", { json: { email: OWNER, password: PASSWORD } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { twoFactorRedirect: true, twoFactorMethods: ["totp"] });
  const challenge = jar("", res);
  assert.doesNotMatch(challenge, /session_token/, "the plugin held the session back");
  assert.match(challenge, /__Host-kamubase-superadmin\.two_factor=/);
  assert.equal(await status(call, "/_/api/describe", { cookie: challenge }), 401);
  assert.equal((await call("/_/", { cookie: challenge })).headers.get("location"), "/_/two-factor?next=%2F_%2F");
  // Wrong code, then the right one: a session that counts.
  const wrong = await call("/_/two-factor", { cookie: challenge, form: { code: totp(uri) === "000000" ? "111111" : "000000", next: "/_/" } });
  assert.match(wrong.headers.get("location")!, /error=code/);
  const ok = await call("/_/two-factor", { cookie: challenge, form: { code: code(uri), next: "/_/" } });
  assert.equal(ok.headers.get("location"), "/_/");
  const signedIn = jar(challenge, ok);
  assert.match(signedIn, /session_token=/);
  assert.equal(await status(call, "/_/api/describe", { cookie: signedIn }), 200);
  // The door's password form goes to the step page when the answer says so (front.js, data-two-factor).
  assert.match(await (await call("/_/")).text(), /data-two-factor="\/_\/two-factor"/);
  void owner;
  app.close();
});

test("backup codes: each works once, on either path; new ones replace the old", async () => {
  const { app, mail, call } = await setup();
  const first = await enable(call, await superadminSignIn(call, mail, OWNER));
  const [a, b] = first.codes;
  const s1 = await superadminSignIn(call, mail, OWNER);
  assert.equal((await call("/_/two-factor", { cookie: s1, form: { code: a!, method: "backup", next: "/_/" } })).headers.get("location"), "/_/");
  assert.equal(await status(call, "/_/api/describe", { cookie: s1 }), 200);
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'superadmin.two_factor' AND detail = 'backup 9'").get());
  const s2 = await superadminSignIn(call, mail, OWNER);
  assert.match((await call("/_/two-factor", { cookie: s2, form: { code: a!, method: "backup", next: "/_/" } })).headers.get("location")!, /error=code/);
  assert.equal(await status(call, "/_/api/describe", { cookie: s2 }), 401);
  assert.equal((await call("/_/two-factor", { cookie: s2, form: { code: b!, method: "backup", next: "/_/" } })).headers.get("location"), "/_/");
  // New codes (fresh sign-in): the old unused ones stop working.
  const page = await (await call("/_/account/two-factor/codes", { cookie: s2, form: {} })).text();
  const fresh = codesIn(page);
  assert.equal(fresh.length, 10);
  const s3 = await superadminSignIn(call, mail, OWNER);
  assert.match((await call("/_/two-factor", { cookie: s3, form: { code: first.codes[2]!, method: "backup", next: "/_/" } })).headers.get("location")!, /error=code/);
  assert.equal((await call("/_/two-factor", { cookie: s3, form: { code: fresh[0]!, method: "backup", next: "/_/" } })).headers.get("location"), "/_/");
  app.close();
});

test("code replay: a code accepted once is refused for the rest of its window", async () => {
  const { app, mail, call } = await setup();
  const { uri } = await enable(call, await superadminSignIn(call, mail, OWNER));
  const s1 = await superadminSignIn(call, mail, OWNER);
  const once = code(uri);
  assert.equal((await call("/_/two-factor", { cookie: s1, form: { code: once, next: "/_/" } })).headers.get("location"), "/_/");
  const s2 = await superadminSignIn(call, mail, OWNER);
  assert.match((await call("/_/two-factor", { cookie: s2, form: { code: once, next: "/_/" } })).headers.get("location")!, /error=code/);
  assert.equal(await status(call, "/_/api/describe", { cookie: s2 }), 401);
  app.close();
});

// ---------- Turning off, recovery ----------

test("turning off and new backup codes need a fresh sign-in", async () => {
  const { app, mail, call } = await setup();
  const { cookie } = await enable(call, await superadminSignIn(call, mail, OWNER));
  app.db.prepare(`UPDATE _kamubase_superadmin_session SET createdAt = ? WHERE token = ?`).run(new Date(Date.now() - 20 * 60_000).toISOString(), sessionToken(cookie));
  assert.equal(await status(call, "/_/api/describe", { cookie }), 200);
  assert.equal((await call("/_/account/two-factor/disable", { cookie, form: {} })).headers.get("location"), "/_/account?error=reauth");
  assert.equal((await call("/_/account/two-factor/codes", { cookie, form: {} })).headers.get("location"), "/_/account?error=reauth");
  assert.equal((app.db.prepare(`SELECT count(*) AS n FROM ${TF_TABLE}`).get() as { n: number }).n, 1);
  app.close();
});

test("recovery: another superadmin turns it off for one who lost the phone and the codes (fresh sign-in, audited, mailed, their sessions end); not for oneself", async () => {
  const { app, mail, call } = await setup();
  const owner = await enable(call, await superadminSignIn(call, mail, OWNER));
  const ownerElsewhere = await superadminSignIn(call, mail, OWNER);
  const other = await superadminSignIn(call, mail, OTHER);
  const settings = await (await call("/_/settings", { cookie: other })).text();
  assert.match(settings, /Suosittelemme kaksivaiheista kirjautumista/);
  assert.match(settings, /action="\/_\/settings\/superadmins\/two-factor-reset"[\s\S]*?value="omistaja@example\.fi"/);
  // Not fresh: refused.
  app.db.prepare(`UPDATE _kamubase_superadmin_session SET createdAt = ? WHERE token = ?`).run(new Date(Date.now() - 20 * 60_000).toISOString(), sessionToken(other));
  assert.equal((await call("/_/settings/superadmins/two-factor-reset", { cookie: other, form: { email: OWNER } })).headers.get("location"), "/_/settings?error=reauth");
  const fresh = await superadminSignIn(call, mail, OTHER);
  assert.equal((await call("/_/settings/superadmins/two-factor-reset", { cookie: fresh, form: { email: OTHER } })).headers.get("location"), "/_/settings?error=twoFactorSelf");
  assert.equal((await call("/_/settings/superadmins/two-factor-reset", { cookie: fresh, form: { email: "nobody@example.fi" } })).headers.get("location"), "/_/settings?error=notMember");
  assert.equal((await call("/_/settings/superadmins/two-factor-reset", { cookie: fresh, form: { email: OWNER } })).headers.get("location"), "/_/settings?done=twoFactorReset");
  assert.equal((await call("/_/settings/superadmins/two-factor-reset", { cookie: fresh, form: { email: OWNER } })).headers.get("location"), "/_/settings?error=twoFactorNone");
  // Off, the owner's sessions ended (also the one that had passed), the secret gone.
  assert.equal(app.db.prepare(`SELECT 1 FROM ${TF_TABLE}`).get(), undefined);
  assert.equal(await status(call, "/_/api/describe", { cookie: owner.cookie }), 401);
  assert.equal(await status(call, "/_/api/describe", { cookie: ownerElsewhere }), 401);
  const back = await superadminSignIn(call, mail, OWNER);
  assert.equal(await status(call, "/_/api/describe", { cookie: back }), 200);
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'superadmin.two_factor_reset' AND actor = ? AND target = ?").get(OTHER, OWNER));
  assert.ok(mail.some((m) => m.to === OWNER && /toinen@example\.fi poisti pääkäyttäjätunnuksesi kaksivaiheisen kirjautumisen/.test(m.text)));
  app.close();
});

test("turning off for oneself: after the code, with a fresh sign-in; then a link alone signs in again", async () => {
  const { app, mail, call } = await setup();
  const { uri, cookie } = await enable(call, await superadminSignIn(call, mail, OWNER));
  // enable() was a fresh sign-in, and its replaced session keeps that.
  const off = await call("/_/account/two-factor/disable", { cookie, form: {} });
  assert.equal(off.headers.get("location"), "/_/account?done=twoFactorOff");
  assert.equal(await status(call, "/_/api/describe", { cookie: jar(cookie, off) }), 200);
  assert.equal(await status(call, "/_/api/describe", { cookie: await superadminSignIn(call, mail, OWNER) }), 200);
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'superadmin.two_factor_off'").get());
  assert.ok(mail.some((m) => m.to === OWNER && /poistettu käytöstä/.test(m.subject)));
  void uri;
  app.close();
});

test("a password change keeps the session that passed the code (the change replaces it)", async () => {
  const { app, mail, call } = await setup();
  let sa = await superadminSignIn(call, mail, OWNER);
  await call("/_/account/password", { cookie: sa, form: { password: PASSWORD } });
  sa = (await enable(call, sa, PASSWORD)).cookie;
  const change = await call("/_/account/password", { cookie: sa, form: { current: PASSWORD, password: `${PASSWORD} 2` } });
  assert.equal(change.headers.get("location"), "/_/account?done=passwordChanged");
  assert.equal(await status(call, "/_/api/describe", { cookie: jar(sa, change) }), 200);
  app.close();
});

// ---------- Rate limits ----------

test("guessing codes: five wrong codes for one superadmin, from any client, and even the right code waits; ten tries per client in five minutes", async () => {
  const { app, mail, call } = await setup({ clientIpHeader: "fly-client-ip" });
  const { uri } = await enable(call, await superadminSignIn(call, mail, OWNER));
  const wrongCode = (n: number) => String((Number(totp(uri)) + 500_000 + n) % 1_000_000).padStart(6, "0");
  const s = await superadminSignIn(call, mail, OWNER);
  for (let i = 0; i < 5; i++) {
    const ip = { "fly-client-ip": `203.0.113.${i + 1}` };
    assert.match((await call("/_/two-factor", { cookie: s, form: { code: wrongCode(i), next: "/_/" }, headers: ip })).headers.get("location")!, /error=code/);
  }
  const blocked = await call("/_/two-factor", { cookie: s, form: { code: code(uri), next: "/_/" } });
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get("retry-after")) > 0);
  assert.equal(await status(call, "/_/api/describe", { cookie: s }), 401);
  // Kept in SQLite: a restart (a machine stopped when idle) does not reset it.
  assert.ok((app.db.prepare("SELECT count(*) AS n FROM _kamubase_rate_limits").get() as { n: number }).n >= 5);
  app.close();

  // Per client.
  const t2 = await setup({ limits: { "control panel failed code": { max: 100 } } });
  await enable(t2.call, await superadminSignIn(t2.call, t2.mail, OWNER));
  const s2 = await superadminSignIn(t2.call, t2.mail, OWNER);
  let last = 0;
  for (let i = 0; i < 11; i++) last = await status(t2.call, "/_/two-factor", { cookie: s2, form: { code: "999999x", next: "/_/" } });
  assert.equal(last, 429);
  t2.app.close();
});

// ---------- Secrets at rest ----------

test("secrets at rest: the plugin's table is hidden from the data browser and the SQL box, encrypted in the database, encrypted only in the snapshot", async () => {
  const { app, mail, call } = await setup();
  const { cookie, uri, codes } = await enable(call, await superadminSignIn(call, mail, OWNER));
  const secret = base32Decode(new URL(uri).searchParams.get("secret")!).toString("utf8");
  // Hidden everywhere a superadmin reads data.
  assert.equal(await status(call, `/_/data/${TF_TABLE}`, { cookie }), 404);
  assert.doesNotMatch(await (await call("/_/data", { cookie })).text(), /two_factor/);
  const sqlPage = await (await call("/_/sql", { cookie, form: { sql: `SELECT secret FROM ${TF_TABLE}` } })).text();
  assert.doesNotMatch(sqlPage, /<table/);
  const describe = (await (await call("/_/api/describe", { cookie })).json()) as { tables: { name: string }[]; hiddenTables: { names: string[] } };
  assert.ok(describe.hiddenTables.names.includes(TF_TABLE));
  assert.ok(!describe.tables.some((t) => t.name === TF_TABLE));
  // In the database: XChaCha20-Poly1305 ciphertext (hex) under a key derived from the auth secret, never the secret or a code.
  const row = app.db.prepare(`SELECT secret, backupCodes FROM ${TF_TABLE}`).get() as { secret: string; backupCodes: string };
  assert.match(row.secret, /^[0-9a-f]+$/);
  assert.match(row.backupCodes, /^[0-9a-f]+$/);
  assert.ok(!row.secret.includes(secret) && !codes.some((c) => row.backupCodes.includes(c)));
  // The snapshot: sessions, challenges and passed marks gone; the encrypted row stays (the key is not in the file).
  const res = await call("/_/backup/snapshot", { cookie, form: {} });
  assert.equal(res.status, 200);
  const file = join(mkdtempSync(join(tmpdir(), "kamubase-2fa-snap-")), "copy.db");
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const copy = new DatabaseSync(file, { readOnly: true });
  assert.equal((copy.prepare("SELECT count(*) AS n FROM _kamubase_superadmin_second_factor").get() as { n: number }).n, 0);
  assert.equal((copy.prepare("SELECT count(*) AS n FROM _kamubase_superadmin_session").get() as { n: number }).n, 0);
  assert.equal((copy.prepare(`SELECT secret FROM ${TF_TABLE}`).get() as { secret: string }).secret, row.secret);
  copy.close();
  const bytes = (await import("node:fs")).readFileSync(file);
  assert.ok(!bytes.includes(Buffer.from(secret)), "no plaintext TOTP secret in the snapshot");
  for (const c of codes) assert.ok(!bytes.includes(Buffer.from(c)), "no plaintext backup code in the snapshot");
  unlinkSync(file);
  app.close();
});

// ---------- The QR code ----------

test("the QR encoder draws what an independent decoder (jsQR) read back when it was written", () => {
  const hash = (text: string) => {
    const m = qrEncode(text);
    return [m.length, createHash("sha256").update(m.map((r: boolean[]) => r.map((b) => (b ? "1" : "0")).join("")).join("\n")).digest("hex")];
  };
  assert.deepEqual(hash("hi"), [21, "81240590f3a630b03aa70a8aaf521ec30c4911af3307da27eeb2126afcb5b39a"]);
  assert.deepEqual(hash("otpauth://totp/Keskustelu:omistaja%40example.fi?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=Keskustelu&digits=6&period=30"), [49, "7e42830763f173465a3c42e8963f5172044a45b1a8b2e0fb575ee7e09789522c"]);
  assert.deepEqual(hash("y".repeat(1200)), [133, "c9c025bf40a52b35b7d5757617f07d549f6487d826fa88ad14e15f36101e5b6a"]);
});
