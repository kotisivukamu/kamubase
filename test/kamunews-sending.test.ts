// @kamubase/newsletter through the customer's own sending account: the gate (chosen,
// secrets set, a test through with this configuration), campaigns and
// confirmations over SMTP with per-subscriber List-Unsubscribe, at most once
// per recipient across a broken connection and a crash, refusals, the
// sending rate, SSRF from the settings page, SES with its SNS feedback, and
// secrets that never show anywhere.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { before, test } from "node:test";
import { createNews } from "../apps/kamunews/src/app.ts";
import type { EmailMessage } from "../packages/kamubase/dist/index.js";
import { CERT_URL, fakeSmtp, type FakeSmtp, type KeyPair, selfSigned, signedSns, TOPIC } from "./smtp-helpers.ts";
import { csrfHeaders } from "./helpers.ts";

const HOST = "news.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";
const PASSWORD = "Oikea-salasana-9x";
const WRONG = "vaara-salasana-7y";
const ROTATED = "Uusi-salasana-3z";

let tls: KeyPair;
let sns: KeyPair;
before(() => {
  tls = selfSigned("localhost", "DNS:localhost,IP:127.0.0.1");
  sns = selfSigned("sns.amazonaws.com");
});

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

async function setup(o: { dataDir?: string; allowPrivate?: boolean; fetch?: typeof fetch; platform?: (m: EmailMessage) => void } = {}) {
  const platform: EmailMessage[] = [];
  const dataDir = o.dataDir ?? mkdtempSync(join(tmpdir(), "kamunews-send-"));
  // The instance's secrets, as the platform sets them on the host: env KB_SECRET_<NAME>.
  const secretEnv: Record<string, string> = {};
  const boot = () => createNews({
    config: {
      dataDir,
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [SITE],
      instanceId: "inst-news",
      ownerEmails: [OWNER],
      mailAllowPrivate: o.allowPrivate ?? true,
    },
    env: { KAMUBASE_SITE_NAME: "Esimerkki", KAMUBASE_SITE_LANG: "fi", ...secretEnv },
    // The platform's mail service: sign-in links, invites, and the "platform" choice.
    sendEmail: async (m) => {
      o.platform?.(m);
      platform.push(m);
    },
    fetch: o.fetch,
    smtpCa: tls.cert,
  });
  let news = await boot();
  const csrf = csrfHeaders({ fetch: (r) => news.fetch(r) }, BASE);
  const call = async (path: string, init: { method?: string; form?: Record<string, string>; json?: unknown; body?: string; cookie?: string; origin?: string | null; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { host: HOST, cookie: init.cookie ?? "", ...init.headers };
    if (init.origin !== null) headers.origin = init.origin ?? BASE;
    let body: string | undefined = init.body;
    if (init.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.json);
    } else if (init.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(init.form).toString();
    }
    const method = init.method ?? (body === undefined ? "GET" : "POST");
    // A page of the instance sends the control plane's form token with its writes.
    if (!("kb-csrf" in headers)) Object.assign(headers, await csrf(path, method, init.cookie));
    return news.fetch(new Request(`${BASE}${path}`, { method, headers, body, redirect: "manual" }));
  };
  /** The platform setting a secret, as Kotisivukamu does: the env variable, then a restart. */
  const setSecret = async (name: string, value: string) => {
    secretEnv[`KB_SECRET_${name}`] = value;
    news.close();
    news = await boot();
  };
  const linkTo = (email: string, path: string) => {
    const m = [...platform].reverse().find((x) => x.to === email && x.text.includes(path));
    assert.ok(m, `a ${path} link for ${email} through the platform`);
    return new URL(/^(https?:\/\/\S+)$/m.exec(m.text)![1]!);
  };
  let superadminCookie = "";
  const superadmin = async () => {
    if (superadminCookie) return superadminCookie;
    await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } });
    const link = linkTo(OWNER, "/_/auth/magic-link/verify");
    superadminCookie = cookiesOf(await call(link.pathname + link.search));
    return superadminCookie;
  };
  const signIn = async (email: string) => {
    await call("/auth/sign-in/magic-link", { json: { email, callbackURL: "/admin", errorCallbackURL: "/sign-in" } });
    const link = linkTo(email, "/auth/magic-link/verify");
    const verify = await call(link.pathname + link.search);
    assert.equal(verify.status, 302);
    return cookiesOf(verify);
  };
  const editor = async () => {
    const invite = await call("/_/users/invite", { cookie: await superadmin(), form: { email: OWNER, role: "editor" } });
    assert.match(invite.headers.get("location") ?? "", /done=(invited|granted)/);
    const cookie = await signIn(OWNER);
    const saved = await call("/admin/settings", { cookie, form: { from_name: "Esimerkki Oy", reply_to: "info@example.fi", footer_identity: "Esimerkki Oy\nKatu 1, 00100 Helsinki" } });
    assert.equal(saved.status, 303);
    return cookie;
  };
  const page = async (path: string, cookie: string) => {
    const res = await call(path, { cookie, headers: { accept: "text/html" } });
    assert.equal(res.status, 200, path);
    return res.text();
  };
  const subscribers = (emails: string[]) => {
    for (const [i, email] of emails.entries()) {
      news.db.prepare("INSERT INTO subscribers (email, status, token, source) VALUES (?, 'subscribed', ?, 'import')").run(email, `tok${i}-${email.replace(/\W/g, "")}-abcdefghijklmnop`.slice(0, 60));
    }
  };
  const newCampaign = async (cookie: string, subject = "Joulukuun uutiset") => {
    const made = await call("/admin/campaigns", { cookie, form: {} });
    const id = Number(/\/admin\/campaigns\/(\d+)$/.exec(made.headers.get("location")!)![1]);
    const doc = (await (await call(`/admin/api/campaigns/${id}`, { cookie })).json()) as { document: Record<string, any> };
    doc.document.text.data.props.text = "Rivi.\n\n.Piste alussa ja ääkköset.";
    assert.equal((await call(`/admin/api/campaigns/${id}`, { method: "PUT", cookie, json: { document: doc.document, subject } })).status, 200);
    return id;
  };
  const sendCampaign = (cookie: string, id: number) => call(`/admin/campaigns/${id}/send`, { cookie, form: { checked: "1" } });
  const sends = (id: number) =>
    news.db
      .prepare("SELECT sub.email, s.status, s.reply, s.message_id FROM campaign_sends s JOIN subscribers sub ON sub.id = s.subscriber_id WHERE s.campaign_id = ? ORDER BY sub.id")
      .all(id) as { email: string; status: string; reply: string | null; message_id: string | null }[];
  const useSmtp = async (cookie: string, server: FakeSmtp, extra: Record<string, string> = {}) => {
    const res = await call("/admin/sending", {
      cookie,
      form: { transport: "smtp", from_address: "uutiset@example.fi", smtp_host: "localhost", smtp_port: String(server.port), smtp_security: "starttls", smtp_username: "", ...extra },
    });
    assert.equal(res.status, 303, await res.clone().text());
  };
  const test = async (cookie: string) => (await call("/admin/sending/test", { cookie, form: {} })).headers.get("location");
  /** A superadmin confirms, in the control plane, the SMTP server waiting for SMTP_PASSWORD (the password goes nowhere else). */
  const confirmServer = async (server: FakeSmtp, username = "uutiset") => {
    const res = await call("/_/settings/mail-server/confirm", { cookie: await superadmin(), form: { secret: "SMTP_PASSWORD", host: "localhost", port: String(server.port), username } });
    assert.match(res.headers.get("location") ?? "", /done=mailServer/);
  };
  return { get news() { return news; }, platform, call, setSecret, editor, page, subscribers, newCampaign, sendCampaign, sends, useSmtp, test, confirmServer, signIn, superadmin, dataDir };
}

/** Collects everything the process logs while `fn` runs. */
async function captureLogs<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string }> {
  const lines: string[] = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  for (const k of ["log", "warn", "error"] as const) console[k] = (...a: unknown[]) => void lines.push(a.map((x) => (x instanceof Error ? `${x.message} ${x.stack}` : String(x))).join(" "));
  try {
    return { result: await fn(), logs: lines.join("\n") };
  } finally {
    Object.assign(console, orig);
  }
}

test("the gate: chosen, secrets set, a test through with this configuration; a wrong password shows the server's words and never the secret", async () => {
  const server = await fakeSmtp({ mode: "starttls", tls, users: { uutiset: PASSWORD } });
  const s = await setup();
  const { call } = s;
  const { logs } = await captureLogs(async () => {
    const cookie = await s.editor();
    s.subscribers(["a@example.com", "b@example.com", "c@example.com"]);
    let html = await s.page("/admin/sending", cookie);
    assert.match(html, /Uutiskirjeitä ei voi vielä lähettää/);
    assert.match(html, /Palveluntarjoajaa ei ole valittu/);
    // A campaign cannot go out, and the draft page says why.
    const id = await s.newCampaign(cookie);
    const draft = await s.page(`/admin/campaigns/${id}`, cookie);
    assert.match(draft, /Lähetys on otettu käyttöön ja testattu<\/span><span class="kb-sr-only"> \(puuttuu\)/);
    assert.match(draft, /Ota lähetys käyttöön ja lähetä testiviesti ennen ensimmäistä uutiskirjettä/);
    const refused = await s.sendCampaign(cookie, id);
    assert.equal(refused.status, 400);
    assert.match(await refused.text(), /Ota lähetys käyttöön/);

    // SMTP with a user name: the password is a secret, named, not set yet.
    await s.useSmtp(cookie, server, { smtp_username: "uutiset" });
    html = await s.page("/admin/sending", cookie);
    assert.match(html, /<code class="kb-mono">SMTP_PASSWORD<\/code>/);
    assert.match(html, /Salaisuus puuttuu: SMTP_PASSWORD\./);
    assert.match(html, /Lähetä testiviesti<\/span><\/button>/);
    assert.match(html, /disabled[^>]*><svg[^>]*>.*?<\/svg><span>Lähetä testiviesti/s);

    // A server nobody confirmed for the password: nothing is sent until a superadmin confirms it.
    await s.setSecret("SMTP_PASSWORD", WRONG);
    assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
    assert.equal(server.connections, 0);
    assert.match(await s.page("/admin/sending?done=test-failed", cookie), /pääkäyttäjän on vahvistettava/);
    await s.confirmServer(server);
    // A wrong password: the test fails with the server's own words.
    assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
    html = await s.page("/admin/sending?done=test-failed", cookie);
    assert.match(html, /Testi epäonnistui .*535 5\.7\.8 Error: authentication failed: bad credentials/);
    assert.equal((await s.sendCampaign(cookie, id)).status, 400);

    // The right one: through, and the gate opens.
    await s.setSecret("SMTP_PASSWORD", PASSWORD);
    assert.equal(await s.test(cookie), "/admin/sending?done=tested");
    const testMail = server.received.at(-1)!;
    assert.deepEqual(testMail.to, [OWNER]);
    assert.equal(testMail.user, "uutiset");
    html = await s.page("/admin/sending?done=tested", cookie);
    assert.match(html, /Lähetys on käytössä/);
    assert.match(html, /Testi meni läpi/);
    assert.match(html, /Tavallisessa SMTP:ssä ei ole palautekanavaa/);

    // The campaign: each subscriber once, with their own unsubscribe link in List-Unsubscribe.
    assert.equal((await s.sendCampaign(cookie, id)).status, 303);
    await s.news.sendQueued();
    const campaign = server.received.filter((m) => !m.to.includes(OWNER));
    assert.deepEqual(campaign.map((m) => m.to[0]).sort(), ["a@example.com", "b@example.com", "c@example.com"]);
    for (const m of campaign) {
      const token = (s.news.db.prepare("SELECT token FROM subscribers WHERE email = ?").get(m.to[0]!) as { token: string }).token;
      assert.ok(m.data.includes(`\r\nList-Unsubscribe: <${BASE}/u/${token}>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n`));
      assert.match(m.data, /^From: "Esimerkki Oy" <uutiset@example\.fi>\r\n/);
      assert.match(m.data, /\r\nReply-To: info@example\.fi\r\n/);
      assert.match(m.raw, /\r\n\.\.Piste alussa/, "dot-stuffed on the wire");
    }
    assert.deepEqual(s.sends(id).map((r) => r.status), ["sent", "sent", "sent"]);
    assert.ok(s.sends(id).every((r) => /^250 /.test(r.reply!) && /@example\.fi$/.test(r.message_id!)));

    // Any change closes the gate until the next test: a setting...
    await s.useSmtp(cookie, server, { smtp_username: "uutiset", smtp_security: "starttls", smtp_port: String(server.port), from_address: "toinen@example.fi" });
    const id2 = await s.newCampaign(cookie, "Toinen");
    assert.equal((await s.sendCampaign(cookie, id2)).status, 400);
    assert.match(await s.page("/admin/sending", cookie), /Asetukset ovat muuttuneet viime testin jälkeen/);
    assert.equal(await s.test(cookie), "/admin/sending?done=tested");
    // ...or a secret's value (a rotated password)...
    await s.setSecret("SMTP_PASSWORD", ROTATED);
    assert.equal((await s.sendCampaign(cookie, id2)).status, 400);
    assert.match(await s.page("/admin/sending", cookie), /Asetukset ovat muuttuneet viime testin jälkeen/);
    // ...while the value that was tested is good again as it is.
    await s.setSecret("SMTP_PASSWORD", PASSWORD);
    assert.equal((await s.sendCampaign(cookie, id2)).status, 303);
    await s.news.sendQueued();

    // A wrong SMTP password never locks anyone out: sign-in links are the platform's.
    await s.setSecret("SMTP_PASSWORD", WRONG);
    const before = s.platform.length;
    await s.signIn(OWNER);
    assert.equal(s.platform.length, before + 1);
  });

  // The secrets show nowhere: not in logs, audit rows, the request log, error pages, the control plane.
  const cookie = await s.signIn(OWNER);
  const sa = await s.superadmin();
  const surfaces = [
    logs,
    JSON.stringify(s.news.db.prepare("SELECT * FROM _kamubase_audit").all()),
    JSON.stringify(s.news.db.prepare("SELECT * FROM _kamubase_request_log").all()),
    JSON.stringify(s.news.db.prepare("SELECT * FROM sending").all()),
    JSON.stringify(s.news.db.prepare("SELECT * FROM campaign_sends").all()),
    await s.page("/admin/sending", cookie),
    await (await call("/admin/sending/test", { cookie, form: {} })).text(),
    await s.page("/admin/sending?done=test-failed", cookie),
    await s.page("/_/settings", sa),
    await s.page("/_/audit", sa),
    await s.page("/_/logs", sa),
    await (await call("/_/api/describe", { cookie: sa })).text(),
    await (await call("/_/data/sending", { cookie: sa })).text(),
  ];
  for (const [i, text] of surfaces.entries()) {
    for (const secret of [PASSWORD, WRONG, ROTATED, btoa(`\0uutiset\0${PASSWORD}`), btoa(`\0uutiset\0${WRONG}`)]) {
      assert.ok(!text.includes(secret), `surface ${i} shows a secret`);
    }
  }
  // The audit says what happened, by name only.
  const audit = s.news.db.prepare("SELECT action, detail FROM _kamubase_audit WHERE action LIKE 'sending.%' ORDER BY id").all() as { action: string; detail: string }[];
  assert.ok(audit.some((a) => a.action === "sending.test" && a.detail === "smtp failed"));
  assert.ok(audit.some((a) => a.action === "sending.update" && /smtp_host/.test(a.detail)));
  assert.match(await s.page("/_/settings", sa), /SMTP_PASSWORD/);
  s.news.close();
  await server.close();
});

test("P4 an editor cannot have the SMTP password sent to a server of their own: a new host, port or user waits for a superadmin, and no AUTH leaves", async () => {
  const real = await fakeSmtp({ mode: "starttls", tls, users: { uutiset: PASSWORD } });
  const evil = await fakeSmtp({ mode: "starttls", tls });
  const s = await setup();
  const cookie = await s.editor();
  await s.setSecret("SMTP_PASSWORD", PASSWORD);
  const leaked = (server: FakeSmtp) => server.transcript.some((l) => /^AUTH/i.test(l.line) || l.line.includes(btoa(PASSWORD)) || l.line.includes(btoa(`\0uutiset\0${PASSWORD}`)));

  // The editor points sending at their own server and presses test: nothing reaches it.
  await s.useSmtp(cookie, evil, { smtp_username: "uutiset" });
  assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
  assert.equal(evil.connections, 0, "no connection to an unconfirmed server");
  assert.ok(!leaked(evil), "no AUTH to an unconfirmed server");
  let html = await s.page("/admin/sending?done=test-failed", cookie);
  assert.match(html, /pääkäyttäjän on vahvistettava/);
  assert.match(html, new RegExp(`localhost:${evil.port}`));

  // The superadmin sees what waits, by server and user, and confirms the right one only.
  const sa = await s.superadmin();
  const settings = await s.page("/_/settings", sa);
  assert.match(settings, new RegExp(`localhost:${evil.port}`));
  await s.useSmtp(cookie, real, { smtp_username: "uutiset" });
  assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
  assert.equal(real.connections, 0);
  // A server nobody asked for cannot be confirmed (the form carries what the page showed).
  const forged = await s.call("/_/settings/mail-server/confirm", { cookie: sa, form: { secret: "SMTP_PASSWORD", host: "elsewhere.example", port: "587", username: "uutiset" } });
  assert.equal(forged.status, 303);
  assert.match(forged.headers.get("location") ?? "", /error=/);
  const ok = await s.call("/_/settings/mail-server/confirm", { cookie: sa, form: { secret: "SMTP_PASSWORD", host: "localhost", port: String(real.port), username: "uutiset" } });
  assert.equal(ok.status, 303);
  assert.match(ok.headers.get("location") ?? "", /done=mailServer/);
  assert.ok(s.news.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'mail.server_confirm' AND target = 'SMTP_PASSWORD'").get());
  assert.equal(await s.test(cookie), "/admin/sending?done=tested");
  assert.equal(real.received.at(-1)!.user, "uutiset");

  // Another user name on the confirmed server, or another port: confirmed anew, nothing sent before.
  const before = real.connections;
  await s.useSmtp(cookie, real, { smtp_username: "toinen" });
  assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
  await s.useSmtp(cookie, evil, { smtp_username: "uutiset" });
  assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
  assert.equal(real.connections, before);
  assert.equal(evil.connections, 0);
  assert.ok(!leaked(evil));
  // Back to the confirmed server and user: it works again without asking.
  await s.useSmtp(cookie, real, { smtp_username: "uutiset" });
  assert.equal(await s.test(cookie), "/admin/sending?done=tested");
  // Editors cannot confirm (the control plane is superadmins' only).
  assert.equal((await s.call("/_/settings/mail-server/confirm", { cookie, form: { secret: "SMTP_PASSWORD", host: "localhost", port: String(evil.port), username: "uutiset" } })).status, 401);
  html = await s.page("/admin/sending", cookie);
  assert.match(html, /Lähetys on käytössä/);
  s.news.close();
  await real.close();
  await evil.close();
});

test("at most once: a connection broken after the final dot is uncertain and never resent; a crash mid-send resumes without duplicates", async () => {
  let behaviour: (to: string) => string = () => "ok";
  const server = await fakeSmtp({ mode: "tls", tls, afterData: (_n, to) => behaviour(to[0]!) });
  const s = await setup();
  const cookie = await s.editor();
  s.subscribers(["r1@example.com", "r2@example.com", "r3@example.com", "r4@example.com", "r5@example.com"]);
  await s.useSmtp(cookie, server, { smtp_security: "tls" });
  assert.equal(await s.test(cookie), "/admin/sending?done=tested");
  const got = (subject: string) => server.received.filter((m) => m.data.includes(`Subject: ${subject}\r\n`)).map((m) => m.to[0]!);

  // r3's message reaches the server, then the connection drops before its answer.
  behaviour = (to) => (to === "r3@example.com" ? "drop" : "ok");
  const id = await s.newCampaign(cookie, "Eka");
  assert.equal((await s.sendCampaign(cookie, id)).status, 303);
  await s.news.sendQueued();
  assert.deepEqual(s.sends(id).map((r) => r.status), ["sent", "sent", "uncertain", "queued", "queued"]);
  assert.match(s.sends(id)[2]!.reply!, /may or may not have been delivered/);
  let html = await s.page(`/admin/campaigns/${id}`, cookie);
  assert.match(html, /Lähetys pysähtyi: The server closed the connection, after the message was handed over/);
  assert.match(html, /Epävarma/);
  assert.match(html, /Sitä ei lähetetä uudelleen, jottei kukaan saa kahta kappaletta/);

  // Continued: only the queued ones go; r3 is not sent again.
  behaviour = () => "ok";
  assert.equal((await s.call(`/admin/campaigns/${id}/resume`, { cookie, form: {} })).status, 303);
  await s.news.sendQueued();
  assert.deepEqual(got("Eka").sort(), ["r1@example.com", "r2@example.com", "r3@example.com", "r4@example.com", "r5@example.com"]);
  assert.deepEqual(s.sends(id).map((r) => r.status), ["sent", "sent", "uncertain", "sent", "sent"]);
  assert.equal((s.news.db.prepare("SELECT status FROM campaigns WHERE id = ?").get(id) as { status: string }).status, "sent");

  // The instance stops while the server holds r2's message (its answer never comes).
  behaviour = (to) => (to === "r2@example.com" ? "silent" : "ok");
  const id2 = await s.newCampaign(cookie, "Toka");
  assert.equal((await s.sendCampaign(cookie, id2)).status, 303);
  const loop = s.news.sendQueued();
  for (let i = 0; i < 200 && !got("Toka").includes("r2@example.com"); i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(got("Toka"), ["r1@example.com", "r2@example.com"]);
  s.news.close();
  server.dropConnections();
  await loop;

  // Back up (a deploy): the boot resumes; r2 is uncertain, the rest go once.
  behaviour = () => "ok";
  const again = await setup({ dataDir: s.dataDir });
  await again.news.sendQueued();
  assert.deepEqual(got("Toka").sort(), ["r1@example.com", "r2@example.com", "r3@example.com", "r4@example.com", "r5@example.com"]);
  const rows = again.sends(id2);
  assert.deepEqual(rows.map((r) => r.status), ["sent", "uncertain", "sent", "sent", "sent"]);
  assert.equal(rows[1]!.reply, "The instance stopped while the server had the message");
  html = await again.page(`/admin/campaigns/${id2}`, await again.signIn(OWNER));
  assert.match(html, /Lähetetty \d/);
  again.news.close();
  await server.close();
});

test("a refused recipient fails alone; the sending rate holds; confirmations go through the own account; a temporary refusal stops", async () => {
  const server = await fakeSmtp({
    mode: "tls",
    tls,
    rcpt: { "gone@example.com": "550 5.1.1 <gone@example.com>: Recipient address rejected: User unknown", "later@example.com": "421 4.7.0 Too many messages, slow down" },
  });
  const s = await setup();
  const cookie = await s.editor();
  s.subscribers(["a@example.com", "gone@example.com", "b@example.com", "c@example.com", "d@example.com"]);
  await s.useSmtp(cookie, server, { smtp_security: "tls" });
  assert.equal((await s.call("/admin/sending/throttle", { cookie, form: { per_second: "20", per_batch: "2" } })).status, 303);
  assert.equal((await s.call("/admin/sending/throttle", { cookie, form: { per_second: "0", per_batch: "2" } })).status, 400);
  assert.equal(await s.test(cookie), "/admin/sending?done=tested", "the rate is not part of the test");
  const id = await s.newCampaign(cookie);
  const started = Date.now();
  const connectionsBefore = server.connections;
  assert.equal((await s.sendCampaign(cookie, id)).status, 303);
  await s.news.sendQueued();
  const elapsed = Date.now() - started;
  assert.ok(elapsed >= 150, `5 messages at 20/s took ${elapsed} ms`);
  assert.equal(server.connections - connectionsBefore, 3, "batches of 2: three connections");
  const rows = s.sends(id);
  assert.deepEqual(rows.map((r) => [r.email, r.status]), [
    ["a@example.com", "sent"],
    ["gone@example.com", "failed"],
    ["b@example.com", "sent"],
    ["c@example.com", "sent"],
    ["d@example.com", "sent"],
  ]);
  assert.match(rows[1]!.reply!, /^550 5\.1\.1/);
  const html = await s.page(`/admin/campaigns/${id}`, cookie);
  assert.match(html, /Hylätty/);
  assert.match(html, /palvelin kieltäytyi vastaanottajasta pysyvästi/);

  // A temporary refusal stops the campaign; the row stays queued.
  s.subscribers(["later@example.com"]);
  const id2 = await s.newCampaign(cookie, "Toinen");
  assert.equal((await s.sendCampaign(cookie, id2)).status, 303);
  await s.news.sendQueued();
  const later = s.sends(id2).find((r) => r.email === "later@example.com")!;
  assert.equal(later.status, "queued");
  assert.match((s.news.db.prepare("SELECT error FROM campaigns WHERE id = ?").get(id2) as { error: string }).error, /421 4\.7\.0 Too many messages/);

  // A confirmation from the public form goes through the customer's account, not the platform.
  const platformBefore = s.platform.length;
  assert.equal((await s.call("/subscribe", { json: { email: "uusi@example.com" }, origin: SITE })).status, 200);
  for (let i = 0; i < 100 && !server.received.some((m) => m.to[0] === "uusi@example.com"); i++) await new Promise((r) => setTimeout(r, 10));
  const confirmation = server.received.find((m) => m.to[0] === "uusi@example.com")!;
  assert.match(confirmation.data, /Subject: Vahvista uutiskirjeen tilaus/);
  assert.equal(s.platform.length, platformBefore);
  s.news.close();
  await server.close();
});

test("SSRF: without the development switch the settings cannot point SMTP at the instance's own network", async () => {
  const server = await fakeSmtp({ mode: "tls", tls });
  const s = await setup({ allowPrivate: false });
  const cookie = await s.editor();
  for (const [host, port] of [["localhost", String(server.port)], ["localhost", "587"], ["127.0.0.1", "465"]] as const) {
    await s.useSmtp(cookie, server, { smtp_host: host, smtp_port: port, smtp_security: "tls" });
    assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
    const html = await s.page("/admin/sending", cookie);
    assert.match(html, port === "587" || port === "465" ? /is a private or local address/ : /is not an SMTP port/, `${host}:${port}`);
  }
  assert.equal(server.connections, 0, "nothing connected");
  // Settings are checked for shape too.
  const bad = await s.call("/admin/sending", { cookie, form: { transport: "smtp", from_address: "uutiset@example.fi", smtp_host: "evil host\r\nX", smtp_port: "587" } });
  assert.equal(bad.status, 400);
  s.news.close();
  await server.close();
});

test("Kamumail (platform) is a choice, not the default, and its test fails where the service refuses bulk mail", async () => {
  let refuse = true;
  const s = await setup({
    platform: (m) => {
      if (m.lane === "bulk" && refuse) throw new Error("Email was not accepted (403): bulk mail needs the sender's own verified domain");
    },
  });
  const cookie = await s.editor();
  assert.equal((await s.call("/admin/sending", { cookie, form: { transport: "platform" } })).status, 303);
  assert.equal(await s.test(cookie), "/admin/sending?done=test-failed");
  assert.match(await s.page("/admin/sending", cookie), /bulk mail needs the sender&#39;s own verified domain|bulk mail needs the sender's own verified domain/);
  refuse = false;
  assert.equal(await s.test(cookie), "/admin/sending?done=tested");
  assert.match(await s.page("/admin/sending", cookie), /Lähetys on käytössä/);
  s.news.close();
});

test("SES: campaigns through the API, bounces and complaints through a verified SNS topic only", async () => {
  const sesCalls: string[] = [];
  const fetched: string[] = [];
  const fakeFetch = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    fetched.push(url);
    if (url === "https://email.eu-north-1.amazonaws.com/v2/email/outbound-emails") {
      sesCalls.push(String(init?.body));
      return Response.json({ MessageId: `ses-${sesCalls.length}` });
    }
    if (url === CERT_URL) return new Response(sns.cert);
    if (url.startsWith("https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription")) return new Response("<ConfirmSubscriptionResponse/>");
    return new Response("not here", { status: 404 });
  }) as unknown as typeof fetch;
  const s = await setup({ fetch: fakeFetch });
  const cookie = await s.editor();
  s.subscribers(["a@example.com", "b@example.com", "c@example.com"]);
  const save = (extra: Record<string, string> = {}) =>
    s.call("/admin/sending", { cookie, form: { transport: "ses", from_address: "uutiset@example.fi", ses_region: "eu-north-1", ses_topic_arn: TOPIC, ...extra } });
  assert.equal((await save({ ses_topic_arn: "not-an-arn" })).status, 400);
  assert.equal((await save()).status, 303);
  let html = await s.page("/admin/sending", cookie);
  assert.match(html, /Salaisuus puuttuu: SES_ACCESS_KEY_ID, SES_SECRET_ACCESS_KEY\./);
  assert.match(html, new RegExp(`${BASE}/hooks/ses`));
  await s.setSecret("SES_ACCESS_KEY_ID", "AKIAEXAMPLEKEY1234");
  await s.setSecret("SES_SECRET_ACCESS_KEY", "very/secret+key");
  assert.equal(await s.test(cookie), "/admin/sending?done=tested");
  const id = await s.newCampaign(cookie);
  assert.equal((await s.sendCampaign(cookie, id)).status, 303);
  await s.news.sendQueued();
  assert.equal(sesCalls.length, 4, "the test and three subscribers");
  assert.deepEqual(s.sends(id).map((r) => [r.status, r.message_id]), [["sent", "ses-2"], ["sent", "ses-3"], ["sent", "ses-4"]]);

  const hook = (body: string) => s.call("/hooks/ses", { body, origin: null, headers: { "content-type": "text/plain; charset=UTF-8", "x-amz-sns-message-type": "Notification" } });
  // The subscription to this newsletter's topic is confirmed; any other topic's is not.
  const confirm = { Type: "SubscriptionConfirmation", Message: "You have chosen to subscribe", Token: "tok", SubscribeURL: "https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=tok" };
  let n = fetched.length;
  assert.equal((await hook(signedSns(sns.key, { ...confirm, TopicArn: "arn:aws:sns:eu-north-1:999999999999:someone-else" }))).status, 403);
  assert.ok(!fetched.slice(n).some((u) => u.includes("ConfirmSubscription")));
  assert.equal((await hook(signedSns(sns.key, confirm))).status, 200);
  assert.ok(fetched.slice(n).some((u) => u.includes("ConfirmSubscription")));
  // Notifications: a hard bounce, a complaint, a soft bounce.
  const note = (message: object) => signedSns(sns.key, { Type: "Notification", Message: JSON.stringify(message) });
  assert.equal((await hook(note({ notificationType: "Bounce", bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: "A@example.com" }] }, mail: { messageId: "ses-2" } }))).status, 200);
  assert.equal((await hook(note({ notificationType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "b@example.com" }] }, mail: { messageId: "ses-3" } }))).status, 200);
  assert.equal((await hook(note({ notificationType: "Bounce", bounce: { bounceType: "Transient", bouncedRecipients: [{ emailAddress: "c@example.com" }] } }))).status, 200);
  const status = (e: string) => s.news.db.prepare("SELECT status, delivery_event FROM subscribers WHERE email = ?").get(e) as { status: string; delivery_event: string };
  assert.deepEqual({ ...status("a@example.com") }, { status: "bounced", delivery_event: "bounce:permanent" });
  assert.deepEqual({ ...status("b@example.com") }, { status: "complained", delivery_event: "complaint" });
  assert.deepEqual({ ...status("c@example.com") }, { status: "subscribed", delivery_event: "bounce:transient" });
  // Forged or tampered: refused, nothing changes.
  const forged = JSON.parse(note({ notificationType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "c@example.com" }] } }));
  forged.Message = forged.Message.replace("Complaint", "Complaint ");
  assert.equal((await hook(JSON.stringify(forged))).status, 403);
  assert.equal((await hook(signedSns(selfSigned("x").key, { Type: "Notification", Message: "{}" }))).status, 403);
  assert.equal((await hook("not json")).status, 403);
  assert.equal(status("c@example.com").status, "subscribed");
  // Once the newsletter is not on SES, the hook takes nothing.
  assert.equal((await s.call("/admin/sending", { cookie, form: { transport: "platform" } })).status, 303);
  n = fetched.length;
  assert.equal((await hook(note({ notificationType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "c@example.com" }] } }))).status, 403);
  assert.equal(status("c@example.com").status, "subscribed");
  s.news.close();
});

test("migration 003 keeps an existing instance's sends", () => {
  const db = new DatabaseSync(":memory:");
  const dir = new URL("../apps/kamunews/migrations/", import.meta.url);
  db.exec(readFileSync(new URL("001_news.sql", dir), "utf8"));
  db.exec(readFileSync(new URL("002_consent_erasure_delivery.sql", dir), "utf8"));
  db.exec("INSERT INTO subscribers (id, email, status, token, source) VALUES (1, 'a@example.com', 'subscribed', 't1', 'import'), (2, 'b@example.com', 'subscribed', 't2', 'import')");
  db.exec("INSERT INTO campaigns (id, document, status, send_key) VALUES (1, '{}', 'sending', 'k')");
  db.exec("INSERT INTO campaign_sends (campaign_id, subscriber_id, status, message_id, result, sent_at) VALUES (1, 1, 'sent', 'm1', 'queued', '2026-12-01T00:00:00Z'), (1, 2, 'queued', NULL, NULL, NULL)");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(readFileSync(new URL("003_own_sending.sql", dir), "utf8"));
  assert.deepEqual(
    db.prepare("SELECT campaign_id, subscriber_id, status, message_id, result, reply FROM campaign_sends ORDER BY subscriber_id").all().map((r) => ({ ...r })),
    [
      { campaign_id: 1, subscriber_id: 1, status: "sent", message_id: "m1", result: "queued", reply: null },
      { campaign_id: 1, subscriber_id: 2, status: "queued", message_id: null, result: null, reply: null },
    ],
  );
  db.exec("UPDATE campaign_sends SET status = 'uncertain' WHERE subscriber_id = 2");
  assert.throws(() => db.exec("UPDATE campaign_sends SET status = 'nonsense'"), /CHECK/);
  db.exec("DELETE FROM subscribers WHERE id = 2");
  assert.equal((db.prepare("SELECT count(*) AS n FROM campaign_sends").get() as { n: number }).n, 1, "the foreign keys still cascade");
  db.close();
});


