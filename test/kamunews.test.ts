// @kamubase/newsletter: double opt-in, the public unsubscribe page, campaigns that go
// out once per subscriber and resume without duplicates, imports that never
// resubscribe, and the staff-only admin of an app with no audience accounts.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { NEWS_LIMITS } from "../blueprints/newsletter/src/newsletter/index.ts";
import { createNews, type News } from "./blueprint-apps.ts";
import type { Config, EmailMessage } from "../packages/kamubase/dist/index.js";
import { csrfHeaders } from "./helpers.ts";

const HOST = "news.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

/**
 * Stands in for the platform mail service: an idempotency key it has seen
 * is not delivered again. `fail` decides per message whether the send is
 * refused (throws before accepting) or "crashes" after accepting.
 */
function mailService() {
  const accepted: EmailMessage[] = [];
  const keys = new Set<string>();
  const state: { fail?: (m: EmailMessage, n: number) => "refuse" | "crash-after-accept" | undefined } = {};
  let attempts = 0;
  const send = async (m: EmailMessage) => {
    attempts++;
    const what = state.fail?.(m, attempts);
    if (what === "refuse") throw new Error("Email was not accepted (429): daily_limit_exceeded");
    if (!m.idempotencyKey || !keys.has(m.idempotencyKey)) {
      if (m.idempotencyKey) keys.add(m.idempotencyKey);
      accepted.push(m);
    }
    if (what === "crash-after-accept") throw new Error("socket hang up");
  };
  // Campaign mail only: the sending page's test through the platform is bulk too.
  return { accepted, state, send, bulk: () => accepted.filter((m) => m.lane === "bulk" && !m.idempotencyKey?.startsWith("news-test-")) };
}

async function setup(opts: { dataDir?: string; service?: ReturnType<typeof mailService>; fetch?: typeof fetch; config?: Partial<Config>; env?: Record<string, string> } = {}) {
  const service = opts.service ?? mailService();
  const dataDir = opts.dataDir ?? mkdtempSync(join(tmpdir(), "kamunews-"));
  const news = await createNews({
    config: {
      dataDir,
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [SITE],
      instanceId: "",
      ownerEmails: [OWNER],
      ...opts.config,
    },
    env: { KAMUBASE_SITE_NAME: "Esimerkki", KAMUBASE_SITE_LANG: "fi", ...opts.env },
    sendEmail: service.send,
    fetch: opts.fetch,
  });
  const csrf = csrfHeaders({ fetch: (r) => news.fetch(r) }, BASE);
  const call = async (
    path: string,
    init: { method?: string; json?: unknown; form?: Record<string, string>; cookie?: string; origin?: string | null; headers?: Record<string, string> } = {},
  ) => {
    const headers: Record<string, string> = { host: HOST, cookie: init.cookie ?? "", ...init.headers };
    if (init.origin !== null) headers.origin = init.origin ?? BASE;
    let body: string | undefined;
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
  const linkTo = (email: string, path: string) => {
    const m = [...service.accepted].reverse().find((x) => x.to === email.toLowerCase() && x.text.includes(path));
    assert.ok(m, `a ${path} link for ${email}`);
    return new URL(/^(https?:\/\/\S+)$/m.exec(m.text)![1]!);
  };
  /** The platform-named superadmin's control plane session (made once). */
  let superadminCookie = "";
  const superadmin = async () => {
    if (superadminCookie) return superadminCookie;
    assert.equal((await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } })).status, 200);
    const link = linkTo(OWNER, "/_/auth/magic-link/verify");
    superadminCookie = cookiesOf(await call(link.pathname + link.search));
    return superadminCookie;
  };
  /** An editor: invited by the superadmin in the control plane, then signed in by link on the front door (the only way in). */
  const signInByLink = async (email: string) => {
    const invite = await call("/_/users/invite", { cookie: await superadmin(), form: { email, role: "editor" } });
    assert.match(invite.headers.get("location") ?? "", /done=(invited|granted)/);
    const ask = await call("/auth/sign-in/magic-link", { json: { email, callbackURL: "/admin", errorCallbackURL: "/sign-in" } });
    assert.equal(ask.status, 200, await ask.text());
    const link = linkTo(email, "/auth/magic-link/verify");
    const verify = await call(link.pathname + link.search);
    assert.equal(verify.status, 302);
    return cookiesOf(verify);
  };
  const tokenOf = (email: string) =>
    (news.db.prepare("SELECT token FROM subscribers WHERE email = ?").get(email) as { token: string }).token;
  const statusOf = (email: string) =>
    (news.db.prepare("SELECT status FROM subscribers WHERE email = ?").get(email) as { status: string } | undefined)?.status;
  /** Subscribes on the site's form and opens the confirmation as the subscriber would. */
  const subscribeAndConfirm = async (email: string) => {
    const before = service.accepted.length;
    const res = await call("/subscribe", { json: { email }, origin: SITE });
    assert.equal(res.status, 200);
    const mail = service.accepted.at(-1)!;
    assert.equal(service.accepted.length, before + 1, `no confirmation mail for ${email}`);
    const link = new URL(/(https:\/\/\S+\/confirm\/\S+)/.exec(mail.text)![1]!);
    assert.equal((await call(link.pathname, { form: { action: "confirm" } })).status, 200);
    assert.equal(statusOf(email.toLowerCase()), "subscribed");
  };
  const owner = async () => {
    const cookie = await signInByLink(OWNER);
    const saved = await call("/admin/settings", {
      cookie,
      form: { from_name: "Esimerkki Oy", reply_to: "Info@Example.fi", footer_identity: "Esimerkki Oy\nEsimerkkikatu 1, 00100 Helsinki", confirm_subject: "", confirm_text: "" },
    });
    assert.equal(saved.status, 303);
    // Sending through the platform's mail service, chosen and tested (the gate).
    assert.equal((await call("/admin/sending", { cookie, form: { transport: "platform" } })).status, 303);
    assert.equal((await call("/admin/sending/test", { cookie, form: {} })).headers.get("location"), "/admin/sending?done=tested");
    return cookie;
  };
  const newCampaign = async (cookie: string) => {
    const made = await call("/admin/campaigns", { cookie, form: {} });
    assert.equal(made.status, 303);
    const id = Number(/\/admin\/campaigns\/(\d+)$/.exec(made.headers.get("location")!)![1]);
    const doc = (await (await call(`/admin/api/campaigns/${id}`, { cookie })).json()) as { document: Record<string, any> };
    doc.document.root.data.subject = "Joulukuun uutiset";
    doc.document.text.data.props.text = "Tervetuloa **joulumyyntiin**.";
    const put = await call(`/admin/api/campaigns/${id}`, { method: "PUT", cookie, json: { document: doc.document, subject: "Joulukuun uutiset" } });
    assert.equal(put.status, 200, await put.clone().text());
    return id;
  };
  const send = async (cookie: string, id: number) => {
    const res = await call(`/admin/campaigns/${id}/send`, { cookie, form: { checked: "1" } });
    assert.equal(res.status, 303, await res.clone().text());
    await news.sendQueued();
  };
  return { news, service, call, signInByLink, superadmin, tokenOf, statusOf, subscribeAndConfirm, owner, newCampaign, send, dataDir };
}

test("subscribe, confirm, send: only subscribed addresses, once each, each with its own unsubscribe link", async () => {
  const s = await setup();
  const { call, service, statusOf } = s;
  await s.subscribeAndConfirm("anna@example.com");
  await s.subscribeAndConfirm("Bert@Example.com");
  // Asked but never confirmed: not mailed.
  assert.equal((await call("/subscribe", { json: { email: "pending@example.com" }, origin: SITE })).status, 200);
  assert.equal(statusOf("pending@example.com"), "pending");
  // Opening the confirmation link (GET) is not confirming.
  const pendingToken = s.tokenOf("pending@example.com");
  assert.equal((await call(`/confirm/${pendingToken}`)).status, 200);
  assert.equal(statusOf("pending@example.com"), "pending");
  await s.subscribeAndConfirm("gone@example.com");
  assert.equal((await call(`/u/${s.tokenOf("gone@example.com")}`, { form: { action: "unsubscribe" } })).status, 200);

  const cookie = await s.owner();
  const id = await s.newCampaign(cookie);
  // A test goes to the owner only, transactional, with the footer and a dummy unsubscribe link.
  const testRes = await call(`/admin/api/campaigns/${id}/test`, { method: "POST", cookie });
  assert.equal(testRes.status, 200);
  const testMail = service.accepted.at(-1)!;
  assert.equal(testMail.to, OWNER);
  assert.match(testMail.subject, /^\[Test\] Joulukuun uutiset$/);
  assert.notEqual(testMail.lane, "bulk");
  assert.match(testMail.text, /\/u\/preview-not-a-subscriber/);

  await s.send(cookie, id);
  const bulk = service.bulk();
  assert.deepEqual(bulk.map((m) => m.to).sort(), ["anna@example.com", "bert@example.com"]);
  assert.equal(new Set(bulk.map((m) => m.idempotencyKey)).size, 2);
  for (const m of bulk) {
    const link = `${BASE}/u/${s.tokenOf(m.to)}`;
    assert.ok(m.text.includes(link), "text part has the subscriber's own unsubscribe link");
    assert.equal(m.unsubscribeUrl, link, "the mail service gets it for List-Unsubscribe");
    assert.ok(m.html!.includes(`href="${link}"`), "html part has it too");
    assert.match(m.text, /Esimerkkikatu 1, 00100 Helsinki/);
    assert.match(m.html!, /Esimerkki Oy<br>Esimerkkikatu 1/);
    assert.match(m.html!, /<strong>joulumyyntiin<\/strong>/);
    assert.equal(m.subject, "Joulukuun uutiset");
    assert.equal(m.fromName, "Esimerkki Oy");
    assert.equal(m.replyTo, "info@example.fi");
  }
  const api = (await (await call(`/admin/api/campaigns/${id}`, { cookie })).json()) as Record<string, unknown>;
  assert.equal(api.status, "sent");
  assert.equal(api.sent, 2);
  assert.equal(api.queued, 0);
  // Sending again does nothing: the campaign is no longer a draft.
  await s.send(cookie, id);
  assert.equal(service.bulk().length, 2);
  // A sent campaign is no longer editable.
  assert.equal((await call(`/admin/api/campaigns/${id}`, { method: "PUT", cookie, json: { document: {} } })).status, 409);
  s.news.close();
});

test("an interrupted send resumes without sending anyone a second copy", async () => {
  const service = mailService();
  const s = await setup({ service });
  for (let i = 1; i <= 6; i++) await s.subscribeAndConfirm(`r${i}@example.com`);
  const cookie = await s.owner();
  const id = await s.newCampaign(cookie);

  // The 3rd bulk message is accepted by the service but the answer never
  // arrives; the 5th is refused (the daily limit). Both stop the campaign.
  let bulkSeen = 0;
  service.state.fail = (m) => {
    if (m.lane !== "bulk") return undefined;
    bulkSeen++;
    if (bulkSeen === 3) return "crash-after-accept";
    return undefined;
  };
  await s.send(cookie, id);
  let row = s.news.db.prepare("SELECT status, error FROM campaigns WHERE id = ?").get(id) as { status: string; error: string | null };
  assert.equal(row.status, "sending");
  assert.match(row.error!, /socket hang up/);
  assert.equal(service.bulk().length, 3, "two recorded as sent, the third accepted but not recorded");

  // Continued from the page: the third goes again with the same key, which the service drops.
  service.state.fail = (m) => (m.lane === "bulk" && ++bulkSeen === 6 ? "refuse" : undefined);
  assert.equal((await s.call(`/admin/campaigns/${id}/resume`, { cookie, form: {} })).status, 303);
  await s.news.sendQueued();
  row = s.news.db.prepare("SELECT status, error FROM campaigns WHERE id = ?").get(id) as typeof row;
  assert.match(row.error!, /daily_limit_exceeded/);
  const page = await (await s.call(`/admin/campaigns/${id}`, { cookie })).text();
  assert.match(page, /Lähetys pysähtyi: .*daily_limit_exceeded/);
  assert.match(page, /Jatka lähetystä/);

  // The instance restarts (a deploy) with the error cleared: the boot picks the campaign up by itself.
  service.state.fail = undefined;
  s.news.db.prepare("UPDATE campaigns SET error = NULL WHERE id = ?").run(id);
  s.news.close();
  const again = await setup({ dataDir: s.dataDir, service });
  await again.news.sendQueued();
  const to = service.bulk().map((m) => m.to);
  assert.deepEqual([...to].sort(), ["r1@example.com", "r2@example.com", "r3@example.com", "r4@example.com", "r5@example.com", "r6@example.com"]);
  row = again.news.db.prepare("SELECT status, error FROM campaigns WHERE id = ?").get(id) as typeof row;
  assert.equal(row.status, "sent");
  assert.equal(row.error, null);
  again.news.close();
});

test("unsubscribe: GET changes nothing, POST does, one-click works, resubscribe, and an unknown token looks the same", async () => {
  const s = await setup();
  const { call, statusOf } = s;
  await s.subscribeAndConfirm("anna@example.com");
  await s.subscribeAndConfirm("bert@example.com");
  const anna = s.tokenOf("anna@example.com");
  const unknown = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  // A mail scanner following the link: nothing happens.
  const get = await call(`/u/${anna}`, { origin: null });
  assert.equal(get.status, 200);
  const getHtml = await get.text();
  assert.match(getHtml, /<form class="grid gap-4" method="post">/);
  assert.match(get.headers.get("content-security-policy")!, /script-src 'self'/);
  assert.equal(statusOf("anna@example.com"), "subscribed");
  // The page does not show whose link it is, and an unknown token gets the same page.
  assert.ok(!getHtml.includes("anna@example.com"));
  // (but for the language switch's way back to the page asked for, the token in it)
  const same = (html: string) => html.replace(/name="next" value="\/u\/[^"]*"/, 'name="next" value="/u/…"');
  assert.equal(same(await (await call(`/u/${unknown}`, { origin: null })).text()), same(getHtml));
  assert.equal(same(await (await call("/u/x", { origin: null })).text()), same(getHtml));

  // The button on the page.
  const post = await call(`/u/${anna}`, { form: { action: "unsubscribe" } });
  assert.equal(post.status, 200);
  const postHtml = await post.text();
  assert.match(postHtml, /Tilaus on peruttu/);
  assert.match(postHtml, /Tilaa uudelleen/);
  assert.equal(statusOf("anna@example.com"), "unsubscribed");
  const unknownPost = await call(`/u/${unknown}`, { form: { action: "unsubscribe" } });
  assert.equal(unknownPost.status, 200);
  assert.equal(await unknownPost.text(), postHtml);

  // Changed their mind, on the same page: a new confirmation mail, nothing changes before it is confirmed.
  // (Past the 10 minutes in which one address gets one confirmation mail.)
  s.news.db.exec("UPDATE subscribers SET confirm_sent_at = '2020-01-01T00:00:00Z'");
  const mails = s.service.accepted.length;
  const resub = await call(`/u/${anna}`, { form: { action: "resubscribe" } });
  const resubHtml = await resub.text();
  assert.match(resubHtml, /Tarkista sähköpostisi/);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(s.service.accepted.length, mails + 1);
  assert.equal(statusOf("anna@example.com"), "unsubscribed");
  const again = new URL(/(https:\/\/\S+\/confirm\/\S+)/.exec(s.service.accepted.at(-1)!.text)![1]!);
  assert.equal((await call(again.pathname, { form: { action: "confirm" } })).status, 200);
  assert.equal(statusOf("anna@example.com"), "subscribed");
  const unknownResub = await call(`/u/${unknown}`, { form: { action: "resubscribe" } });
  assert.equal(await unknownResub.text(), resubHtml);

  // RFC 8058 one-click, as a mailbox provider posts it: server to server, no Origin.
  const oneClick = await call(`/u/${s.tokenOf("bert@example.com")}`, { form: { "List-Unsubscribe": "One-Click" }, origin: null });
  assert.equal(oneClick.status, 200);
  assert.equal(statusOf("bert@example.com"), "unsubscribed");
  const unknownClick = await call(`/u/${unknown}`, { form: { "List-Unsubscribe": "One-Click" }, origin: null });
  assert.equal(unknownClick.status, 200);
  assert.equal(await unknownClick.text(), "Unsubscribed\n");
  // Multipart, which RFC 8058 also allows.
  const fd = new FormData();
  fd.set("List-Unsubscribe", "One-Click");
  const multipart = await s.news.fetch(new Request(`${BASE}/u/${anna}`, { method: "POST", headers: { host: HOST }, body: fd }));
  assert.equal(multipart.status, 200);
  assert.equal(statusOf("anna@example.com"), "unsubscribed");
  s.news.close();
});

test("unsubscribed, bounced and complained addresses are never mailed again, and an import does not bring them back", async () => {
  // The mail service's event feed: one hard bounce, one complaint, one soft bounce.
  const events = [
    { cursor: 1, type: "bounce", bounce_type: "permanent", address: "Hard@Example.com", message_id: "m1", created_at: "" },
    { cursor: 2, type: "complaint", bounce_type: null, address: "spam@example.com", message_id: "m2", created_at: "" },
    { cursor: 3, type: "bounce", bounce_type: "transient", address: "soft@example.com", message_id: "m3", created_at: "" },
  ];
  const seen: string[] = [];
  const fakeFetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    seen.push(`${url.pathname}?${url.searchParams} ${new Headers(init?.headers).get("authorization")}`);
    const since = Number(url.searchParams.get("since"));
    const page = events.filter((e) => e.cursor > since);
    return Response.json({ events: page, next_cursor: page.at(-1)?.cursor ?? since });
  }) as typeof fetch;
  const s = await setup({ fetch: fakeFetch, config: { mailUrl: "https://mail.test" }, env: { KB_SECRET_KAMUBASE_MAIL_TOKEN: "instance-token" } });
  const { call, statusOf, service } = s;
  const cookie = await s.owner();

  // Imported as a list the owner vouches for.
  const imp = await call("/admin/subscribers/import", {
    cookie,
    form: { addresses: "email,name\nkeep@example.com,Keep\nhard@example.com\nspam@example.com\nsoft@example.com\n\"gone@example.com\";x\nnot an address\nkeep@example.com" },
  });
  assert.equal(imp.status, 303);
  assert.match(await (await call(imp.headers.get("location")!, { cookie, headers: { accept: "text/html" } })).text(), /Uusia tilaajia 5, .* virheellisiä 2\./);
  assert.equal((await call(`/u/${s.tokenOf("gone@example.com")}`, { form: { action: "unsubscribe" } })).status, 200);

  // The send loop reads the feed first.
  const id = await s.newCampaign(cookie);
  await s.send(cookie, id);
  assert.ok(seen[0]!.startsWith("/v1/events?since=0 Bearer instance-token"));
  assert.equal(statusOf("hard@example.com"), "bounced");
  assert.equal(statusOf("spam@example.com"), "complained");
  assert.equal(statusOf("soft@example.com"), "subscribed");
  assert.deepEqual(service.bulk().map((m) => m.to).sort(), ["keep@example.com", "soft@example.com"]);

  // Re-importing the whole list changes none of them.
  const again = await call("/admin/subscribers/import", { cookie, form: { addresses: "keep@example.com\nhard@example.com\nspam@example.com\ngone@example.com" } });
  assert.equal(again.headers.get("location"), "/admin/subscribers?imported=0.0.1.3.0");
  assert.equal(statusOf("gone@example.com"), "unsubscribed");
  assert.equal(statusOf("hard@example.com"), "bounced");

  // The public form gives an unsubscribed person a new confirmation, but nothing changes until they confirm.
  assert.equal((await call("/subscribe", { json: { email: "gone@example.com" }, origin: SITE })).status, 200);
  assert.equal(statusOf("gone@example.com"), "unsubscribed");
  const second = await s.newCampaign(cookie);
  service.accepted.length = 0;
  await s.send(cookie, second);
  assert.deepEqual(service.bulk().map((m) => m.to).sort(), ["keep@example.com", "soft@example.com"]);

  // The export has every address with its status.
  // (in the control plane: exports are the superadmins')
  const csv = await (await call("/_/export/subscribers.csv", { cookie: await s.superadmin() })).text();
  assert.match(csv, /^email,status,source,lang,created_at,confirmed_at,signup_page,signup_ip,confirm_ip,added_by,delivery_event,delivery_event_at\r\n/);
  assert.match(csv, /hard@example\.com,bounced,import,/);
  assert.match(csv, /gone@example\.com,unsubscribed,import,/);
  assert.match(csv, /soft@example\.com,subscribed,import,.*,omistaja@example\.fi,bounce:transient,/);
  // The staff see what happened: a soft bounce is a badge on a subscriber who still gets mail.
  const list = await (await call("/admin/subscribers", { cookie, headers: { accept: "text/html" } })).text();
  assert.match(list, /Tilapäinen palautus/);
  s.news.close();
});

test("the public form: same answer for every address, throttled, a trap for bots, origins checked", async () => {
  const s = await setup();
  const { call, service } = s;
  await s.subscribeAndConfirm("anna@example.com");

  const ask = async (email: string, extra: Record<string, string> = {}) => {
    const res = await call("/subscribe", { form: { email, ...extra }, origin: SITE, headers: { referer: `${SITE}/uutiskirje` } });
    return { status: res.status, html: await res.text() };
  };
  const before = service.accepted.length;
  const known = await ask("anna@example.com");
  const fresh = await ask("new@example.com");
  assert.equal(known.status, 200);
  assert.deepEqual(known, fresh);
  assert.match(fresh.html, /Tarkista sähköpostisi/);
  assert.match(fresh.html, /href="https:\/\/example\.fi\/uutiskirje"/);
  // Only the new address got a mail; a subscribed one gets nothing.
  assert.equal(service.accepted.length, before + 1);
  assert.equal(service.accepted.at(-1)!.to, "new@example.com");
  assert.match(service.accepted.at(-1)!.subject, /Vahvista uutiskirjeen tilaus: Esimerkki/);
  assert.match(service.accepted.at(-1)!.html!, /Vahvista tilaus/);
  // Asking again at once sends nothing more.
  assert.deepEqual(await ask("new@example.com"), fresh);
  assert.equal(service.accepted.length, before + 1);
  // A bot filling the hidden field gets the same page and no mail.
  assert.deepEqual(await ask("bot@example.com", { website: "http://spam" }), fresh);
  assert.equal(s.statusOf("bot@example.com"), undefined);

  assert.equal((await ask("not-an-address")).status, 400);
  assert.equal((await call("/subscribe", { json: { email: "x" }, origin: SITE })).status, 400);
  // Only the instance and the customer's own sites may post.
  assert.equal((await call("/subscribe", { json: { email: "a@b.fi" }, origin: "https://evil.example" })).status, 403);
  const preflight = await call("/subscribe", { method: "OPTIONS", origin: SITE, headers: { "access-control-request-method": "POST", "access-control-request-headers": "content-type" } });
  assert.equal(preflight.headers.get("access-control-allow-origin"), SITE);
  const evilPreflight = await call("/subscribe", { method: "OPTIONS", origin: "https://evil.example", headers: { "access-control-request-method": "POST" } });
  assert.equal(evilPreflight.headers.get("access-control-allow-origin"), null);
  // The hosted form page.
  const page = await call("/subscribe");
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<form class="grid gap-4" method="post" action="\/subscribe">/);
  s.news.close();
});

test("admin pages and API are the editors' only; the user pool is invite-only; sending needs the sender's footer details", async () => {
  const s = await setup();
  const { call } = s;
  // Invite-only: no sign-up, no password, and a link goes to invited addresses only (the answer is the same).
  assert.notEqual((await call("/auth/sign-up/email", { json: { email: "stranger@example.com", password: "correct horse battery", name: "S" } })).status, 200);
  const before = s.service.accepted.length;
  assert.equal((await call("/auth/sign-in/magic-link", { json: { email: "stranger@example.com", callbackURL: "/" } })).status, 200);
  assert.equal(s.service.accepted.length, before, "no link for an address nobody invited");
  assert.equal((s.news.db.prepare('SELECT count(*) AS n FROM "user"').get() as { n: number }).n, 0);
  // Signed out, or with a cookie a sibling could plant: pages send you to the sign-in, the API says 401.
  for (const cookie of ["", "kamubase-superadmin.session_token=forged", "__Host-kamubase.session_token=forged"]) {
    const out = await call("/admin/campaigns", { cookie, headers: { accept: "text/html" } });
    assert.equal(out.status, 303);
    assert.equal(out.headers.get("location"), "/sign-in?next=%2Fadmin%2Fcampaigns");
    assert.equal((await call("/admin/campaigns", { cookie, form: {} })).status, 401);
    assert.equal((await call("/_/export/subscribers.csv", { cookie })).status, 401);
    assert.equal((await call("/admin/api/campaigns/1", { cookie })).status, 401);
    assert.equal((await call("/admin/campaigns/1/preview", { cookie })).status, 401);
  }

  // The owner, signed in by link, without the footer details yet.
  const cookie = await s.signInByLink(OWNER);
  await s.subscribeAndConfirm("anna@example.com");
  const made = await call("/admin/campaigns", { cookie, form: {} });
  const id = Number(made.headers.get("location")!.split("/").pop());
  // The campaign page keeps the library's CSP and frames the editor's own document.
  const campaignPage = await call(`/admin/campaigns/${id}`, { cookie });
  assert.equal(campaignPage.status, 200);
  assert.match(campaignPage.headers.get("content-security-policy")!, /style-src 'self';/);
  const pageHtml = await campaignPage.text();
  // Sandboxed with scripts only (an opaque origin: the campaign's own HTML is shown there), reached through the page's bridge.
  const frameTag = new RegExp(`<iframe class="news-editor-frame" src="/admin/campaigns/${id}/editor#bridge=([A-Za-z0-9_-]+)"[^>]* sandbox="allow-scripts"[^>]* data-bridge="([A-Za-z0-9_-]+)"`).exec(pageHtml);
  assert.ok(frameTag && frameTag[1] === frameTag[2], "the editor frame, sandboxed, with its bridge key");
  assert.doesNotMatch(pageHtml, /allow-same-origin|allow-forms|allow-popups|allow-top-navigation/);
  assert.match(pageHtml, /<script src="\/_news\/editor-host\.js" defer><\/script>/);
  assert.match(pageHtml, /Lisää asetuksiin lähettäjän tiedot/);
  assert.ok(!/ style=/.test(pageHtml), "no inline style attributes");
  const editor = await call(`/admin/campaigns/${id}/editor`, { cookie });
  assert.equal(editor.status, 200);
  const csp = editor.headers.get("content-security-policy")!;
  const nonce = /'nonce-([A-Za-z0-9_-]+)'/.exec(csp)![1]!;
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /style-src-elem 'self' 'nonce-/);
  assert.match(csp, /frame-ancestors 'self'/);
  // No form posts anywhere, no frame loads, and the document is an opaque origin even opened on its own.
  assert.match(csp, /^sandbox allow-scripts;/);
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /frame-src 'none'/);
  assert.doesNotMatch(csp, /form-action 'self'/);
  const html = await editor.text();
  assert.ok(html.includes(`data-nonce="${nonce}"`));
  assert.match(html, /<script src="\/_news\/editor\.js" defer><\/script>/);
  assert.ok(!/<script>/.test(html) && !/ style=/.test(html), "no inline script or style in the editor document either");
  // Each load gets a fresh nonce; nobody signed out gets an editor.
  const again = (await call(`/admin/campaigns/${id}/editor`, { cookie })).headers.get("content-security-policy")!;
  assert.notEqual(again, csp);
  assert.equal((await call(`/admin/campaigns/${id}/editor`)).status, 401);
  assert.equal((await call(`/admin/campaigns/${id}/send`, { cookie, form: { checked: "1" } })).status, 400);
  assert.equal(s.news.db.prepare("SELECT status FROM campaigns WHERE id = ?").get(id)!.status, "draft");
  // A broken document is refused while editing.
  assert.equal((await call(`/admin/api/campaigns/${id}`, { method: "PUT", cookie, json: { document: { root: { type: "Nope" } } } })).status, 400);

  const preview = await call(`/admin/campaigns/${id}/preview`, { cookie });
  assert.equal(preview.status, 200);
  assert.match(preview.headers.get("content-security-policy")!, /^sandbox; default-src 'none'/);
  assert.match(await preview.text(), /Saat tämän viestin, koska tilasit uutiskirjeen Esimerkki\./);
  const js = await call("/_news/editor.js");
  assert.equal(js.status, 200);
  assert.match(js.headers.get("content-type")!, /javascript/);

  // The admin home lists the places and what to do first; the settings carry the form snippet.
  const home = await (await call("/admin", { cookie })).text();
  assert.match(home, /href="\/admin\/campaigns"/);
  assert.match(home, /Täytä lähettäjän tiedot ja postiosoite/);
  const settingsHtml = await (await call("/admin/settings", { cookie })).text();
  assert.ok(settingsHtml.includes(`&lt;form action=&quot;${BASE}/subscribe&quot; method=&quot;post&quot;&gt;`));
  // The public front door: what this is, the subscribe form, a visible way in for editors, a quiet one to the control panel; no admin places.
  const door = await (await call("/", { cookie })).text();
  assert.ok(!door.includes("/admin/campaigns"));
  assert.match(door, /Tämä on uutiskirjepalvelu\./);
  assert.match(door, /<form class="grid gap-4" method="post" action="\/subscribe">/);
  assert.match(door, /<a href="\/sign-in\?next=%2Fadmin" class="btn/);
  assert.match(door, /<a href="\/_\/" class="btn/);
  // The editors' sign-in: invite-only, a link form, no password.
  const signIn = await (await call("/sign-in?next=%2Fadmin")).text();
  assert.match(signIn, /data-kb="link" data-next="\/admin"/);
  assert.doesNotMatch(signIn, /data-kb="password"/);
  assert.match(signIn, /vain kutsutuille/);
  // A second editor works the same; the superadmin's own control plane session is not an editor.
  const other = await s.signInByLink("toimittaja@example.fi");
  assert.equal((await call("/admin/campaigns", { cookie: other })).status, 200);
  assert.equal((await call("/admin/campaigns", { cookie: await s.superadmin(), form: {} })).status, 401);
  // Role writes need this instance's own Origin, even the customer's trusted site is refused.
  assert.equal((await call("/admin/campaigns", { cookie: other, form: {}, origin: SITE })).status, 403);
  s.news.close();
});

test("erasure: the row goes, a salted hash stays, an import cannot bring the address back, the person can", async () => {
  const s = await setup();
  const { call, statusOf, news } = s;
  const cookie = await s.owner();
  await s.subscribeAndConfirm("erase.me@example.com");
  const id = (news.db.prepare("SELECT id FROM subscribers WHERE email = ?").get("erase.me@example.com") as { id: number }).id;
  // Erasing on request is the editors' work too; a signed-out caller cannot.
  assert.equal((await call(`/admin/subscribers/${id}/erase`, { form: {} })).status, 401);
  assert.equal(statusOf("erase.me@example.com"), "subscribed");

  const erased = await call(`/admin/subscribers/${id}/erase`, { cookie, form: {} });
  assert.equal(erased.status, 303);
  assert.equal(erased.headers.get("location"), "/admin/subscribers?done=erased");
  assert.equal(statusOf("erase.me@example.com"), undefined);
  // Nothing in the database holds the address any more: only a hash that is not the plain SHA-256 of it.
  const dump = JSON.stringify([
    news.db.prepare("SELECT * FROM erased_addresses").all(),
    news.db.prepare("SELECT * FROM _kamubase_audit").all(),
    news.db.prepare("SELECT * FROM campaign_sends").all(),
  ]);
  assert.ok(!dump.includes("erase.me"), "the address is gone");
  const { sha256Hex } = await import("../packages/kamubase/dist/index.js");
  assert.ok(!dump.includes(await sha256Hex("erase.me@example.com")), "the tombstone is salted");
  assert.match(dump, /subscriber\.erase.*#\d+/);

  // An import refuses it.
  const imp = await call("/admin/subscribers/import", { cookie, form: { addresses: "Erase.Me@example.com\nnew@example.com" } });
  assert.equal(imp.headers.get("location"), "/admin/subscribers?imported=1.0.0.1.0");
  assert.equal(statusOf("erase.me@example.com"), undefined);
  // The person may subscribe again themselves; confirming clears the tombstone.
  await s.subscribeAndConfirm("erase.me@example.com");
  assert.equal((news.db.prepare("SELECT count(*) AS n FROM erased_addresses").get() as { n: number }).n, 0);
  news.close();
});

test("consent evidence: where the form was, from which address, and who confirmed; a staff import names who vouched", async () => {
  const s = await setup({ config: { clientIpHeader: "fly-client-ip" } });
  const { call, news } = s;
  const res = await call("/subscribe", {
    form: { email: "evi@example.com" },
    origin: SITE,
    headers: { referer: `${SITE}/uutiskirje?utm=x#top`, "fly-client-ip": "203.0.113.5" },
  });
  assert.equal(res.status, 200);
  await new Promise((r) => setTimeout(r, 10));
  const mail = s.service.accepted.at(-1)!;
  const link = new URL(/(https:\/\/\S+\/confirm\/\S+)/.exec(mail.text)![1]!);
  await call(link.pathname, { form: { action: "confirm" }, headers: { "fly-client-ip": "198.51.100.7" } });
  const row = news.db.prepare("SELECT status, signup_page, signup_ip, confirm_ip, confirmed_at FROM subscribers WHERE email = 'evi@example.com'").get() as Record<string, string>;
  assert.equal(row.status, "subscribed");
  assert.equal(row.signup_page, `${SITE}/uutiskirje`);
  assert.equal(row.signup_ip, "203.0.113.5");
  assert.equal(row.confirm_ip, "198.51.100.7");
  assert.ok(row.confirmed_at);

  const cookie = await s.owner();
  await call("/admin/subscribers/import", { cookie, form: { addresses: "vouched@example.com" } });
  assert.equal((news.db.prepare("SELECT added_by FROM subscribers WHERE email = 'vouched@example.com'").get() as { added_by: string }).added_by, OWNER);
  // The staff see the evidence on the subscriber's page.
  const id = (news.db.prepare("SELECT id FROM subscribers WHERE email = 'evi@example.com'").get() as { id: number }).id;
  const page = await (await call(`/admin/subscribers/${id}`, { cookie, headers: { accept: "text/html" } })).text();
  assert.match(page, /https:\/\/example\.fi\/uutiskirje/);
  assert.match(page, /203\.0\.113\.5/);
  news.close();
});

test("every campaign mail goes to the mail service in a batch with its own unsubscribe_url; suppressed ones are counted", async () => {
  const batches: any[] = [];
  const fakeFetch = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/v1/events") return Response.json({ events: [], next_cursor: "0" });
    const body = JSON.parse(String(init!.body));
    if (url.pathname === "/v1/send") return Response.json({ id: "t1", status: "queued" }, { status: 202 });
    batches.push(body);
    // The service suppresses one address it has seen bounce before.
    return Response.json(
      { messages: body.messages.map((m: any, i: number) => ({ id: `b${i}`, status: m.to === "old.bounce@example.com" ? "suppressed" : "queued", idempotency_key: m.idempotency_key })) },
      { status: 202 },
    );
  }) as typeof fetch;
  const news = await createNews({
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamunews-")),
      port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [SITE], instanceId: "", ownerEmails: [OWNER],
      mailUrl: "https://mail.test",
    },
    env: { KAMUBASE_SITE_NAME: "Esimerkki", KB_SECRET_KAMUBASE_MAIL_TOKEN: "instance-token" },
    fetch: fakeFetch,
  });
  for (const [i, email] of ["a@example.com", "b@example.com", "old.bounce@example.com"].entries()) {
    news.db.prepare("INSERT INTO subscribers (email, status, token, source) VALUES (?, 'subscribed', ?, 'import')").run(email, `token-${i}-abcdefghijklmnop`);
  }
  news.db.prepare("UPDATE settings SET footer_identity = 'Esimerkki Oy, Katu 1' WHERE id = 1").run();
  news.db.prepare("UPDATE sending SET transport = 'platform', tested_fingerprint = 'platform' WHERE id = 1").run();
  const { lastInsertRowid } = news.db
    .prepare("INSERT INTO campaigns (subject, document, status, html, text, send_key, started_at) VALUES ('Uutiset', '{}', 'sending', '<p>Hei</p>', 'Hei', 'k1', '2026-12-01T00:00:00Z')")
    .run();
  news.db.prepare("INSERT INTO campaign_sends (campaign_id, subscriber_id) SELECT ?, id FROM subscribers").run(lastInsertRowid);
  await news.sendQueued();
  assert.equal(batches.length, 1);
  const messages = batches[0].messages as any[];
  assert.equal(messages.length, 3);
  for (const m of messages) {
    const token = (news.db.prepare("SELECT token FROM subscribers WHERE email = ?").get(m.to) as { token: string }).token;
    assert.equal(m.unsubscribe_url, `${BASE}/u/${token}`);
    assert.equal(m.lane, "bulk");
    assert.match(m.idempotency_key, /^news-k1-\d+$/);
  }
  const rows = news.db.prepare("SELECT s.status, s.result, s.message_id, sub.email FROM campaign_sends s JOIN subscribers sub ON sub.id = s.subscriber_id ORDER BY sub.id").all() as Record<string, string>[];
  assert.deepEqual(rows.map((r) => [r.email, r.status, r.result]), [
    ["a@example.com", "sent", "queued"],
    ["b@example.com", "sent", "queued"],
    ["old.bounce@example.com", "skipped", "suppressed"],
  ]);
  assert.equal(rows[0]!.message_id, "b0");
  assert.equal((news.db.prepare("SELECT status FROM campaigns").get() as { status: string }).status, "sent");
  news.close();
});

// ---------------------------------------------------------------- security review: A4, A5, A6, A13, R2, R7, R9, R12

const confirmLinkIn = (m: EmailMessage) => new URL(/(https:\/\/\S+\/confirm\/\S+)/.exec(m.text)![1]!);
const settle = () => new Promise((r) => setTimeout(r, 10));

test("A6 one token per purpose: the unsubscribe token never confirms or resubscribes; a confirm token works once, while pending", async () => {
  const s = await setup();
  const { call, service, statusOf, news } = s;
  await s.subscribeAndConfirm("anna@example.com");
  const unsub = s.tokenOf("anna@example.com");
  // Every campaign mail carries the unsubscribe token; it unsubscribes...
  assert.equal((await call(`/u/${unsub}`, { form: { action: "unsubscribe" } })).status, 200);
  assert.equal(statusOf("anna@example.com"), "unsubscribed");
  // ...and a forwarded mail's link cannot subscribe its owner again: not through /confirm, not through "subscribe again".
  assert.equal((await call(`/confirm/${unsub}`, { form: { action: "confirm" } })).status, 200);
  assert.equal(statusOf("anna@example.com"), "unsubscribed");
  news.db.exec("UPDATE subscribers SET confirm_sent_at = '2020-01-01T00:00:00Z'");
  const before = service.accepted.length;
  await call(`/u/${unsub}`, { form: { action: "resubscribe" } });
  await settle();
  assert.equal(statusOf("anna@example.com"), "unsubscribed", "only a mail to the address");
  assert.equal(service.accepted.length, before + 1);
  assert.equal(service.accepted.at(-1)!.to, "anna@example.com");
  const link = confirmLinkIn(service.accepted.at(-1)!);
  assert.ok(!link.pathname.endsWith(unsub), "the confirm token is not the unsubscribe token");
  // The confirm token works once; then it is gone.
  assert.equal((await call(link.pathname, { form: { action: "confirm" } })).status, 200);
  assert.equal(statusOf("anna@example.com"), "subscribed");
  assert.equal((news.db.prepare("SELECT confirm_token FROM subscribers WHERE email = 'anna@example.com'").get() as { confirm_token: string | null }).confirm_token, null);
  assert.equal((await call(`/u/${unsub}`, { form: { action: "unsubscribe" } })).status, 200);
  await call(link.pathname, { form: { action: "confirm" } });
  assert.equal(statusOf("anna@example.com"), "unsubscribed", "a used confirmation link does not resubscribe");
  // The unsubscribe token stays the same, so links already sent keep working.
  assert.equal(s.tokenOf("anna@example.com"), unsub);
  // A confirmation mail over 30 days old no longer confirms.
  assert.equal((await call("/subscribe", { json: { email: "late@example.com" }, origin: SITE })).status, 200);
  await settle();
  const late = confirmLinkIn(service.accepted.at(-1)!);
  news.db.prepare("UPDATE subscribers SET confirm_sent_at = '2020-01-01T00:00:00Z' WHERE email = 'late@example.com'").run();
  await call(late.pathname, { form: { action: "confirm" } });
  assert.equal(statusOf("late@example.com"), "pending");
  news.close();
});

test("A6 the unsubscribe token unsubscribes and never confirms", async () => {
  // The unsubscribe token (in every campaign mail) unsubscribes; a pending sign-up's never confirms it.
  const s = await setup();
  s.news.db.exec("INSERT INTO subscribers (email, status, token, source) VALUES ('old@example.com', 'subscribed', 'OLDTOKENOLDTOKENOLDTOKEN', 'form'), ('wait@example.com', 'pending', 'PENDINGTOKENPENDINGTOKEN', 'form')");
  await s.call("/confirm/PENDINGTOKENPENDINGTOKEN", { form: { action: "confirm" } });
  assert.equal(s.statusOf("wait@example.com"), "pending");
  const oneClick = await s.call("/u/OLDTOKENOLDTOKENOLDTOKEN", { form: { "List-Unsubscribe": "One-Click" }, origin: null });
  assert.equal(oneClick.status, 200);
  assert.equal(s.statusOf("old@example.com"), "unsubscribed");
  // The public form's housekeeping uses indexes, not full scans (A4).
  const plan = (sql: string) => (s.news.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join(" ");
  assert.match(plan("DELETE FROM subscribers WHERE status = 'pending' AND created_at < '2026-01-01'"), /USING (COVERING )?INDEX subscribers_status_created/);
  assert.match(plan("SELECT count(*) FROM subscribers WHERE confirm_sent_at > '2026-01-01'"), /USING (COVERING )?INDEX subscribers_confirm_sent/);
  s.news.close();
});

test("A4 old pending sign-ups are forgotten at boot and by an hourly scheduled job, not on each form post; a ceiling on pending rows", async () => {
  const s = await setup();
  const { call, news, service } = s;
  news.db.prepare("INSERT INTO subscribers (email, status, token, source, created_at) VALUES ('old@example.com', 'pending', 'x1x1x1x1x1x1x1x1x1x1', 'form', '2020-01-01T00:00:00Z')").run();
  assert.equal((await call("/subscribe", { json: { email: "new@example.com" }, origin: SITE })).status, 200);
  await settle();
  assert.equal(s.statusOf("old@example.com"), "pending", "a form post does not purge");
  news.close();
  const again = await setup({ dataDir: s.dataDir, service });
  assert.equal(again.statusOf("old@example.com"), undefined, "forgotten at boot");

  // 5000 sign-ups wait: a new address is not added and gets no mail; the editors are told.
  again.news.db.exec(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4999) INSERT INTO subscribers (email, status, token, source) SELECT 'p' || i || '@example.com', 'pending', 'tok' || i || 'xxxxxxxxxxxxxxxx', 'form' FROM n",
  );
  const mails = service.accepted.length;
  const res = await again.call("/subscribe", { form: { email: "one.more@example.com" }, origin: SITE });
  assert.match(await res.text(), /Tarkista sähköpostisi/);
  await settle();
  assert.equal(again.statusOf("one.more@example.com"), undefined);
  assert.equal(service.accepted.length, mails);
  const cookie = await again.owner();
  const page = await (await again.call("/admin/subscribers", { cookie, headers: { accept: "text/html" } })).text();
  assert.match(page, /Vahvistusviestejä jäi lähettämättä 1, viimeksi/);
  again.news.close();
});

test("A5 the hourly backstop: the visitor sees the usual answer, the editors see the refused mails", async () => {
  const s = await setup({ config: { clientIpHeader: "fly-client-ip" } });
  const { call, news, service } = s;
  const cookie = await s.owner();
  const quiet = await (await call("/admin/subscribers", { cookie, headers: { accept: "text/html" } })).text();
  assert.doesNotMatch(quiet, /Vahvistusviestejä jäi lähettämättä/);
  // 60 confirmation mails went out in the last hour.
  news.db.exec(
    "WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 60) INSERT INTO subscribers (email, status, token, source, confirm_sent_at) SELECT 'c' || i || '@example.com', 'pending', 'tok' || i || 'xxxxxxxxxxxxxxxx', 'form', strftime('%Y-%m-%dT%H:%M:%SZ', 'now') FROM n",
  );
  const mails = service.accepted.length;
  for (const [i, email] of ["real@example.com", "other@example.com"].entries()) {
    const res = await call("/subscribe", { form: { email }, origin: SITE, headers: { "fly-client-ip": `203.0.113.${i + 1}` } });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /Tarkista sähköpostisi/);
  }
  await settle();
  assert.equal(service.accepted.length, mails, "no mail past the backstop");
  const row = news.db.prepare("SELECT confirms_refused AS n, confirms_refused_at AS at FROM settings").get() as { n: number; at: string };
  assert.equal(row.n, 2);
  const page = await (await call("/admin/subscribers", { cookie, headers: { accept: "text/html" } })).text();
  assert.match(page, /Vahvistusviestejä jäi lähettämättä 2, viimeksi/);
  // A week later the count starts again.
  news.db.exec("UPDATE settings SET confirms_refused_at = '2020-01-01T00:00:00Z'");
  assert.doesNotMatch(await (await call("/admin/subscribers", { cookie, headers: { accept: "text/html" } })).text(), /Vahvistusviestejä jäi lähettämättä/);
  news.close();
});

test("R2 the public form per client and per network; confirmation mails per address", async () => {
  assert.deepEqual(
    [NEWS_LIMITS.subscribe.max, NEWS_LIMITS.subscribeNetwork.max, NEWS_LIMITS.confirmMail.max, NEWS_LIMITS.confirmMail.per],
    [10, 30, 3, 86400],
  );
  const s = await setup({ config: { clientIpHeader: "fly-client-ip", limits: { subscribe: { max: 2 }, "subscribe network": { max: 3 } } } });
  const { call, news, service } = s;
  const ask = (email: string, ip: string) => call("/subscribe", { json: { email }, origin: SITE, headers: { "fly-client-ip": ip } });
  assert.equal((await ask("a1@example.com", "198.51.100.1")).status, 200);
  assert.equal((await ask("a2@example.com", "198.51.100.1")).status, 200);
  const refused = await ask("a3@example.com", "198.51.100.1");
  assert.equal(refused.status, 429);
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  // Another address of the same /24: its own client count, the network's shared.
  assert.equal((await ask("a3@example.com", "198.51.100.2")).status, 200);
  assert.equal((await ask("a4@example.com", "198.51.100.3")).status, 429, "the /24 has used its 3");
  assert.equal((await ask("a4@example.com", "198.51.101.1")).status, 200);
  // One address gets at most 3 confirmation mails a day, however the 10-minute spacing is got around.
  await settle();
  const to = (e: string) => service.accepted.filter((m) => m.to === e).length;
  for (let i = 0; i < 5; i++) {
    news.db.exec("UPDATE subscribers SET confirm_sent_at = NULL WHERE email = 'many@example.com'");
    assert.equal((await ask("many@example.com", `192.0.${i}.10`)).status, 200);
    await settle();
  }
  assert.equal(to("many@example.com"), 3);
  news.close();
});

test("R12 the confirm and unsubscribe buttons per client, loosely; the providers' one-click unsubscribe is not limited", async () => {
  assert.deepEqual([NEWS_LIMITS.tokenLink.max, NEWS_LIMITS.tokenLink.per], [60, 600]);
  const s = await setup({ config: { clientIpHeader: "fly-client-ip", limits: { "subscriber link": { max: 2 } } } });
  const post = (path: string, form: Record<string, string>, ip = "203.0.113.9") => s.call(path, { form, headers: { "fly-client-ip": ip } });
  assert.equal((await post("/confirm/AAAAAAAAAAAAAAAAAAAA", { action: "confirm" })).status, 200);
  assert.equal((await post("/u/AAAAAAAAAAAAAAAAAAAA", { action: "unsubscribe" })).status, 200);
  assert.equal((await post("/u/AAAAAAAAAAAAAAAAAAAA", { action: "unsubscribe" })).status, 429);
  assert.equal((await post("/confirm/AAAAAAAAAAAAAAAAAAAA", { action: "confirm" })).status, 429);
  assert.equal((await post("/u/AAAAAAAAAAAAAAAAAAAA", { "List-Unsubscribe": "One-Click" })).status, 200);
  assert.equal((await post("/u/AAAAAAAAAAAAAAAAAAAA", { action: "unsubscribe" }, "203.0.113.10")).status, 200);
  s.news.close();
});

test("R9 test mails and DNS checks per editor", async () => {
  assert.deepEqual([NEWS_LIMITS.testMail.max, NEWS_LIMITS.dnsCheck.max], [20, 20]);
  const dohFetch = (async () => Response.json({ Status: 0, Answer: [] })) as unknown as typeof fetch;
  const s = await setup({ fetch: dohFetch, config: { limits: { "test mail": { max: 2 }, "dns check": { max: 1 } } } });
  const cookie = await s.owner(); // one test mail (the sending setup's)
  const id = await s.newCampaign(cookie);
  assert.equal((await s.call(`/admin/api/campaigns/${id}/test`, { method: "POST", cookie })).status, 200);
  assert.equal((await s.call(`/admin/api/campaigns/${id}/test`, { method: "POST", cookie })).status, 429);
  assert.equal((await s.call(`/admin/campaigns/${id}/test`, { cookie, form: {} })).status, 429);
  assert.equal((await s.call("/admin/sending/test", { cookie, form: {} })).status, 429);
  await s.call("/admin/sending", { cookie, form: { transport: "platform", from_address: "uutiset@example.fi" } });
  assert.equal((await s.call("/admin/sending?dns=1", { cookie, headers: { accept: "text/html" } })).status, 200);
  assert.equal((await s.call("/admin/sending?dns=1", { cookie, headers: { accept: "text/html" } })).status, 429);
  s.news.close();
});

test("R7 /hooks/ses: failed deliveries per client, then 429 before any work; webhook bodies over 64 KB refused; the import takes over 1 MiB", async () => {
  const s = await setup({ config: { clientIpHeader: "fly-client-ip" } });
  const post = (body: string, ip = "203.0.113.50") =>
    s.news.fetch(new Request(`${BASE}/hooks/ses`, { method: "POST", headers: { host: HOST, "fly-client-ip": ip, "content-type": "text/plain" }, body }));
  for (let i = 0; i < NEWS_LIMITS.hookFailure.max; i++) assert.equal((await post("not json")).status, 403);
  const refused = await post("not json");
  assert.equal(refused.status, 429);
  assert.equal((await post("not json", "203.0.113.51")).status, 403);
  assert.equal((await post("x".repeat(65 * 1024), "203.0.113.52")).status, 413);
  // A pasted list over the default 1 MiB.
  const cookie = await s.owner();
  const big = Array.from({ length: 60_000 }, (_, i) => `person${i}@example.com`).join("\n");
  assert.ok(big.length > 1024 * 1024);
  const imp = await s.call("/admin/subscribers/import", { cookie, form: { addresses: big } });
  assert.equal(imp.status, 303);
  assert.match(imp.headers.get("location")!, /imported=60000\./);
  s.news.close();
});

test("languages: a subscriber keeps the page's language for the confirmation mail and the footer; a campaign with a language goes only to its subscribers", async () => {
  const s = await setup();
  const { call, service, news } = s;
  const EN = { "accept-language": "en-GB,en;q=0.9" };
  const FI = { "accept-language": "fi-FI,fi;q=0.9" };
  const page = async (path: string, headers: Record<string, string>, cookie?: string) => {
    const res = await call(path, { headers, cookie });
    assert.equal(res.status, 200, path);
    return res.text();
  };

  // Public pages in the request's language.
  const frontEn = await page("/", EN);
  assert.match(frontEn, /<html lang="en"/);
  assert.match(frontEn, /Subscribe to the newsletter/);
  assert.match(frontEn, /For editors/);
  const frontFi = await page("/", FI);
  assert.match(frontFi, /<html lang="fi"/);
  assert.match(frontFi, /Tilaa uutiskirje/);
  assert.match(frontFi, /Toimittajille/);
  assert.match(await page("/subscribe", EN), /Get the Esimerkki newsletter by email/);
  assert.match(await page("/confirm/AAAAAAAAAAAAAAAAAAAAAAAA", EN), /Confirm your subscription/);
  assert.match(await page("/u/AAAAAAAAAAAAAAAAAAAAAAAA", FI), /Peru uutiskirjeen tilaus/);
  const checkEn = await call("/subscribe", { form: { email: "form@example.com" }, headers: EN });
  assert.match(await checkEn.text(), /Check your inbox/);

  /** Subscribes on a page in a language and confirms; answers the confirmation mail. */
  const subscribe = async (email: string, headers: Record<string, string>) => {
    const before = service.accepted.length;
    assert.equal((await call("/subscribe", { json: { email }, origin: SITE, headers })).status, 200);
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(service.accepted.length, before + 1, `a confirmation mail for ${email}`);
    const mail = service.accepted.at(-1)!;
    const link = new URL(/(https:\/\/\S+\/confirm\/\S+)/.exec(mail.text)![1]!);
    const done = await call(link.pathname, { form: { action: "confirm" }, headers });
    assert.equal(done.status, 200);
    return { mail, done: await done.text() };
  };
  const langOf = (email: string) => (news.db.prepare("SELECT lang FROM subscribers WHERE email = ?").get(email) as { lang: string | null }).lang;

  const emma = await subscribe("emma@example.com", EN);
  assert.equal(langOf("emma@example.com"), "en");
  assert.equal(emma.mail.subject, "Confirm your subscription: Esimerkki");
  assert.match(emma.mail.text, /Someone, hopefully you, subscribed/);
  assert.match(emma.mail.html, /Confirm subscription/);
  assert.match(emma.done, /Thank you!/);
  const aino = await subscribe("aino@example.com", FI);
  assert.equal(langOf("aino@example.com"), "fi");
  assert.equal(aino.mail.subject, "Vahvista uutiskirjeen tilaus: Esimerkki");
  assert.match(aino.mail.text, /Joku, toivottavasti sinä, tilasi/);
  // A subscriber from before languages (or an import): NULL, the default (fi).
  news.db.prepare("INSERT INTO subscribers (email, status, token, source) VALUES ('old@example.com', 'subscribed', 'tok-old-abcdefghijklmnop', 'import')").run();

  // Subscribing again takes the new page's language: unsubscribed, then back from the unsubscribe page in English.
  await subscribe("vaihto@example.com", FI);
  const vaihto = s.tokenOf("vaihto@example.com");
  assert.equal((await call(`/u/${vaihto}`, { form: { action: "unsubscribe" }, headers: FI })).status, 200);
  news.db.exec("UPDATE subscribers SET confirm_sent_at = '2020-01-01T00:00:00Z'");
  const resub = await call(`/u/${vaihto}`, { form: { action: "resubscribe" }, headers: EN });
  assert.match(await resub.text(), /Check your inbox/);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(langOf("vaihto@example.com"), "en");
  assert.equal(service.accepted.at(-1)!.subject, "Confirm your subscription: Esimerkki");

  // The editors' pages in the request's language. Signed in, the account's
  // saved language (fi, the page's when it was made) outranks the browser's,
  // so the editor's choice is the switch's cookie (on https, __Host-kb_lang).
  const cookie = await s.owner();
  const as = (lang: string) => `${cookie}; __Host-kb_lang=${lang}`;
  const id = await s.newCampaign(cookie);
  const listEn = await page("/admin/campaigns", {}, as("en"));
  assert.match(listEn, /<html lang="en"/);
  assert.match(listEn, /Newsletters/);
  assert.match(await page("/admin/campaigns", {}, as("fi")), /Uutiskirjeet/);
  assert.match(await page("/admin/subscribers", {}, as("en")), /Subscribers/);
  const editorEn = await page(`/admin/campaigns/${id}/editor`, {}, as("en"));
  assert.match(editorEn, /<html lang="en">/);
  assert.match(editorEn, /data-locale="en"/);
  assert.match(await page(`/admin/campaigns/${id}/editor`, {}, as("fi")), /data-locale="fi"/);
  // The audience choice: everyone (default) or each language by name, and the count follows it.
  const draftEn = await page(`/admin/campaigns/${id}`, {}, as("en"));
  assert.match(draftEn, /<option value="" selected>Everyone<\/option>/);
  assert.match(draftEn, /<option value="fi">Suomi<\/option>/);
  assert.match(draftEn, /<option value="en">English<\/option>/);
  assert.match(draftEn, /Send to 3 subscribers/);
  assert.match(await page(`/admin/campaigns/${id}`, {}, as("fi")), /Kaikille tilaajille/);
  assert.equal((await call(`/admin/campaigns/${id}/lang`, { cookie, form: { lang: "sv" } })).status, 400);
  const chosen = await call(`/admin/campaigns/${id}/lang`, { cookie, form: { lang: "en" } });
  assert.equal(chosen.headers.get("location"), `/admin/campaigns/${id}?done=lang`);
  assert.equal((news.db.prepare("SELECT lang FROM campaigns WHERE id = ?").get(id) as { lang: string }).lang, "en");
  assert.match(await page(`/admin/campaigns/${id}`, {}, as("en")), /Send to 1 subscribers/);

  const sent = async (campaign: number) => {
    const before = service.bulk().length;
    await s.send(cookie, campaign);
    return service.bulk().slice(before);
  };
  // English only: Emma, with the English footer (the content stays as written).
  const english = await sent(id);
  assert.deepEqual(english.map((m) => m.to), ["emma@example.com"]);
  assert.match(english[0]!.text, /You get this message because you subscribed to the Esimerkki newsletter/);
  assert.match(english[0]!.text, /joulumyyntiin/);
  assert.match(await page(`/admin/campaigns/${id}`, {}, as("en")), /Only to subscribers whose language is English/);

  // Everyone: all three, each footer in the subscriber's own language (NULL: the default, Finnish).
  const all = await sent(await s.newCampaign(cookie));
  assert.deepEqual(all.map((m) => m.to).sort(), ["aino@example.com", "emma@example.com", "old@example.com"]);
  const footer = (to: string) => all.find((m) => m.to === to)!;
  assert.match(footer("emma@example.com").text, /Unsubscribe: https:\/\//);
  assert.match(footer("emma@example.com").html, /You get this message because/);
  assert.match(footer("aino@example.com").text, /Saat tämän viestin, koska tilasit uutiskirjeen Esimerkki/);
  assert.match(footer("old@example.com").text, /Peru tilaus: https:\/\//);

  // Finnish: Aino and the old subscriber whose language is the default.
  const fiId = await s.newCampaign(cookie);
  assert.equal((await call(`/admin/campaigns/${fiId}/lang`, { cookie, form: { lang: "fi" } })).status, 303);
  assert.deepEqual((await sent(fiId)).map((m) => m.to).sort(), ["aino@example.com", "old@example.com"]);
  // Campaigns from before languages stay NULL: everyone.
  assert.deepEqual(news.db.prepare("SELECT lang FROM campaigns ORDER BY id").all().map((r) => r.lang), ["en", null, "fi"]);
  news.close();
});
