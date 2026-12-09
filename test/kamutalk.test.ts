import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { HAS_LINK, TALK_LIMITS } from "../blueprints/comments/src/comments/index.ts";
import { createTalk } from "./blueprint-apps.ts";
import { browser, type Mail, roleHolder, superadminSignIn, userSignIn, userSignUp } from "./helpers.ts";

const HOST = "talk.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";
const MOD = "moderaattori@example.fi";

async function setup(opts: { notifyEveryMinutes?: number; clientIpHeader?: string; limits?: Record<string, { max?: number; per?: number }>; env?: Record<string, string> } = {}) {
  const mail: Mail[] = [];
  const app = await createTalk({
    notifyEveryMinutes: opts.notifyEveryMinutes,
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamutalk-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [SITE],
      instanceId: "",
      ownerEmails: [OWNER],
      clientIpHeader: opts.clientIpHeader,
      limits: opts.limits,
    },
    sendEmail: async (m) => void mail.push(m),
    env: opts.env,
  });
  // The widget runs on the customer's site: its calls carry that Origin.
  const own = browser(app, BASE);
  const call = async (path: string, method = "GET", body?: unknown, cookie = "", origin: string = SITE) => {
    const res = await own(path, { method, json: body, cookie, origin });
    return { res, data: (await res.json().catch(() => ({}))) as any };
  };
  const signUp = async (email: string, name: string) => {
    const cookie = await userSignUp(own, email);
    await own("/auth/update-user", { json: { name }, cookie });
    return cookie;
  };
  let sa = "";
  /** The platform-named superadmin's control plane session. */
  const superadmin = async () => (sa ||= await superadminSignIn(own, mail, OWNER));
  /** A moderator: a user the superadmin gave the role, signed in by link. Calls come from the instance's own page unless said. */
  const moderator = async (email = MOD) => roleHolder(own, mail, await superadmin(), email, "moderator");
  const moderate = (path: string, method: string, cookie: string) => call(path, method, undefined, cookie, BASE);
  return { app, call, signUp, moderator, moderate, own, mail, superadmin };
}

test("first comment waits for a moderator, later ones show at once", async () => {
  const { app, call, signUp, moderator, moderate } = await setup();
  assert.equal((await call("/api/comments", "POST", { page: "/blog/a", body: "hi" })).res.status, 401);

  const anna = await signUp("anna@example.fi", "Anna");
  const mod = await moderator();

  const first = await call("/api/comments", "POST", { page: "/blog/a/?utm=1", body: "<b>first</b>" }, anna);
  assert.equal(first.res.status, 201);
  assert.equal(first.data.status, "pending");

  // The public does not see it, the author and the moderators do.
  assert.equal((await call("/api/comments?page=/blog/a")).data.comments.length, 0);
  assert.equal((await call("/api/comments?page=/blog/a", "GET", undefined, anna)).data.comments[0].mine, true);
  assert.equal((await moderate("/api/pending", "GET", mod)).data.comments.length, 1);
  assert.equal((await moderate("/api/pending", "GET", anna)).res.status, 403);

  assert.equal((await moderate(`/api/comments/${first.data.id}/approve`, "POST", anna)).res.status, 403);
  assert.equal((await moderate(`/api/comments/${first.data.id}/approve`, "POST", mod)).res.status, 200);
  const visible = (await call("/api/comments?page=/blog/a")).data.comments;
  assert.equal(visible.length, 1);
  assert.equal(visible[0].body, "<b>first</b>");
  assert.equal(visible[0].author, "Anna");
  assert.ok(!("user_id" in visible[0]));

  const second = await call("/api/comments", "POST", { page: "/blog/a", body: "again", parent_id: first.data.id }, anna);
  assert.equal(second.data.status, "visible");
  // Moderation is recorded in the audit trail, as the moderator's user account.
  assert.ok(app.db.prepare("SELECT 1 FROM _kamubase_audit WHERE action = 'comment.approve' AND actor = ? AND pool = 'users'").get(MOD));
  app.close();
});

test("people delete their own comments only; moderators hide and delete any", async () => {
  const { app, call, signUp, moderator, moderate, superadmin } = await setup();
  const mod = await moderator();
  const anna = await signUp("anna@example.fi", "Anna");
  const bert = await signUp("bert@example.fi", "Bert");
  const annas = await call("/api/comments", "POST", { page: "/", body: "by anna" }, anna);
  const berts = await call("/api/comments", "POST", { page: "/", body: "by bert" }, bert);
  await moderate(`/api/comments/${berts.data.id}/approve`, "POST", mod);

  // Bert is no moderator: another's comment is not his to delete.
  assert.equal((await call(`/api/comments/${annas.data.id}`, "DELETE", undefined, bert)).res.status, 403);
  // A superadmin's control plane session is no moderator either.
  assert.equal((await call(`/api/comments/${annas.data.id}`, "DELETE", undefined, await superadmin(), BASE)).res.status, 401);
  assert.equal((await moderate(`/api/comments/${berts.data.id}/hide`, "POST", mod)).res.status, 200);
  assert.equal((await call("/api/comments?page=/")).data.comments.length, 0);
  assert.equal((await call(`/api/comments/${annas.data.id}`, "DELETE", undefined, anna)).res.status, 200);
  assert.equal((await moderate(`/api/comments/${berts.data.id}`, "DELETE", mod)).res.status, 200);
  assert.equal((await moderate(`/api/comments/${berts.data.id}`, "DELETE", mod)).res.status, 404);
  app.close();
});

test("bad input and floods are refused, the widget files are served", async () => {
  const { app, call, signUp } = await setup();
  const anna = await signUp("anna@example.fi", "Anna");
  assert.equal((await call("/api/comments", "POST", { page: "blog", body: "x" }, anna)).res.status, 400);
  assert.equal((await call("/api/comments", "POST", { page: "/a", body: "  " }, anna)).res.status, 400);
  assert.equal((await call("/api/comments", "POST", { page: "/a", body: "x", parent_id: 999 }, anna)).res.status, 400);
  for (let i = 0; i < 10; i++) {
    assert.equal((await call("/api/comments", "POST", { page: "/a", body: `n${i}` }, anna)).res.status, 201);
  }
  assert.equal((await call("/api/comments", "POST", { page: "/a", body: "one too many" }, anna)).res.status, 429);
  const js = await call("/embed.js");
  assert.equal(js.res.status, 200);
  assert.match(js.res.headers.get("content-type")!, /javascript/);
  assert.equal((await call("/embed.css")).res.status, 200);
  app.close();
});

test("moderators are users a superadmin gave the role; the widget moderates in place on the trusted site, nowhere else", async () => {
  const { app, call, signUp, moderator, own, mail, superadmin } = await setup();
  const anna = await signUp("anna@example.fi", "Anna");
  // The widget knows only the commenter.
  const me = (await call("/api/comments/me", "GET", undefined, anna)).data;
  assert.deepEqual(me, { user: { id: me.user.id, name: "Anna" }, moderator: false });
  // The old ways in are gone.
  assert.equal((await call("/api/moderator/claim", "POST", { code: "guess" }, anna)).res.status, 404);
  assert.equal(app.db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('moderators', '_moderator_invites')").get(), undefined);
  const waiting = await call("/api/comments", "POST", { page: "/a", body: "odottaa" }, anna);

  // A moderator in the widget, on the customer's own site (a trusted origin): sees waiting comments and acts on them.
  const mod = await moderator();
  assert.equal((await call("/api/comments/me", "GET", undefined, mod)).data.moderator, true);
  const seen = (await call("/api/comments?page=/a", "GET", undefined, mod)).data.comments;
  assert.equal(seen.length, 1);
  assert.equal(seen[0].status, "pending");
  assert.equal((await call(`/api/comments/${waiting.data.id}/approve`, "POST", {}, mod, SITE)).res.status, 200);
  assert.equal((await call(`/api/comments/${waiting.data.id}/hide`, "POST", {}, mod, SITE)).res.status, 200);
  // From any other site: no moderator powers (and no write at all from an untrusted one).
  assert.equal((await call(`/api/comments/${waiting.data.id}/approve`, "POST", {}, mod, "https://sibling.example.fi")).res.status, 403);
  assert.equal((await call("/api/pending", "GET", undefined, mod, "https://evil.test")).res.status, 403);
  assert.equal((await call("/api/comments/me", "GET", undefined, mod, "https://evil.test")).data.moderator, false);
  // The admin pages stay this instance's own: the role's cross-site allowance is for the widget's API only.
  assert.equal((await call("/admin/comments", "GET", undefined, mod, SITE)).res.status, 403);

  // Anna's comments as a commenter still wait like anyone's; only a superadmin can make her a moderator.
  assert.equal((await call("/api/comments", "POST", { page: "/a", body: "x" }, anna)).data.status, "pending");
  assert.equal((await call("/api/pending", "GET", undefined, anna, BASE)).res.status, 403);
  // Anna signed up with a password: her address is unproven, so even a superadmin's invite gives her nothing yet.
  const sa = await superadmin();
  assert.match((await own("/_/users/invite", { cookie: sa, form: { email: "anna@example.fi", role: "moderator" } })).headers.get("location")!, /done=invited/);
  assert.equal((await call("/api/pending", "GET", undefined, anna, BASE)).res.status, 403);
  // Once she proves the address by link, the role is hers.
  const proven = await userSignIn(own, mail, "anna@example.fi");
  assert.equal((await call("/api/pending", "GET", undefined, proven, BASE)).res.status, 200);
  app.close();
});

const HTML = { accept: "text/html" };

test("spam basics: a comment with a link always waits, the bot trap stores nothing", async () => {
  const { app, call, signUp, moderator, moderate } = await setup();
  const anna = await signUp("anna@example.fi", "Anna");
  const mod = await moderator();
  const first = await call("/api/comments", "POST", { page: "/a", body: "Hyvä kirjoitus" }, anna);
  assert.equal(first.data.held, "first");
  assert.equal((await moderate(`/api/comments/${first.data.id}/approve`, "POST", mod)).res.status, 200);
  // Trusted now, but links still wait, in every spelling.
  for (const body of ["katso https://spam.example/x", "www.halpaa.fi", "osta nyt kauppa.shop/tarjous", "lue lisää esimerkki.fi"]) {
    const r = await call("/api/comments", "POST", { page: "/a", body }, anna);
    assert.equal(r.data.status, "pending", body);
    assert.equal(r.data.held, "link", body);
  }
  // No link: shows at once.
  assert.equal((await call("/api/comments", "POST", { page: "/a", body: "Kiitos, 3.5 tähteä" }, anna)).data.status, "visible");
  // The trap: answered like a held comment, nothing stored.
  const before = (app.db.prepare("SELECT count(*) AS n FROM comments").get() as { n: number }).n;
  const bot = await call("/api/comments", "POST", { page: "/a", body: "great post", website: "http://bot.example" }, anna);
  assert.equal(bot.res.status, 201);
  assert.equal(bot.data.status, "pending");
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM comments").get() as { n: number }).n, before);
  // The moderation list says why a comment waits.
  const page = await app.fetch(new Request(`${BASE}/admin/comments`, { headers: { host: HOST, cookie: mod, ...HTML } }));
  assert.match(await page.text(), /sisältää linkin/);
  app.close();
});

test("the moderators get one mail when comments wait, not one per comment in a burst", async () => {
  const { app, call, signUp, mail, moderator } = await setup({ notifyEveryMinutes: 0.002 });
  await moderator();
  const anna = await signUp("anna@example.fi", "Anna");
  const bert = await signUp("bert@example.fi", "Bert");
  const notices = () => mail.filter((m) => /odottaa hyväksyntää/.test(m.subject));
  await call("/api/comments", "POST", { page: "/a", body: "Eka" }, anna);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(notices().length, 1, "the first one after a quiet spell goes at once");
  assert.equal(notices()[0]!.to, MOD);
  assert.match(notices()[0]!.text, /Anna \(\/a\): Eka/);
  assert.match(notices()[0]!.text, new RegExp(`${BASE}/admin/comments`));
  // A burst within the window: one more mail when the window ends, naming them all.
  await call("/api/comments", "POST", { page: "/a", body: "Toka" }, bert);
  await call("/api/comments", "POST", { page: "/b", body: "Kolmas" }, bert);
  await call("/api/comments", "POST", { page: "/b", body: "Neljäs" }, bert);
  assert.equal(notices().length, 1);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(notices().length, 2);
  assert.match(notices()[1]!.subject, /^3 kommenttia odottaa hyväksyntää/);
  assert.match(notices()[1]!.text, /Toka[\s\S]*Kolmas[\s\S]*Neljäs/);
  assert.doesNotMatch(notices()[1]!.text, /Eka/);
  // Nothing new: nothing sent.
  assert.equal(await app.notifyModerators(), 0);
  app.close();
});

test("moderator views: pages with counts, install with the snippet and allowed sites, moderation by page; export in the control plane", async () => {
  const { app, call, signUp, moderator, own, superadmin } = await setup();
  const anna = await signUp("anna@example.fi", "Anna");
  await call("/api/comments", "POST", { page: "/blogi/eka", body: "=HYPERLINK(1)" }, anna);
  await call("/api/comments", "POST", { page: "/blogi/toka", body: "Toinen" }, anna);
  const mod = await moderator();
  const pages = await (await own("/admin/comments/pages", { cookie: mod, headers: HTML })).text();
  assert.match(pages, /\/blogi\/eka/);
  assert.match(pages, /href="\/admin\/comments\?path=%2Fblogi%2Feka"/);
  const filtered = await (await own("/admin/comments?path=%2Fblogi%2Feka", { cookie: mod, headers: HTML })).text();
  assert.match(filtered, /HYPERLINK/);
  assert.doesNotMatch(filtered, /Toinen/);
  const install = await (await own("/admin/comments/install", { cookie: mod, headers: HTML })).text();
  assert.ok(install.includes(`&lt;script src=&quot;${BASE}/embed.js&quot; defer&gt;&lt;/script&gt;`));
  assert.match(install, /https:\/\/example\.fi/);
  assert.equal((await own("/_/export/comments.csv", { cookie: mod })).status, 401);
  const csv = await (await own("/_/export/comments.csv", { cookie: await superadmin() })).text();
  assert.match(csv, /^\uFEFF?id,page,parent_id,author,email,body,status,created_at\r\n/);
  assert.match(csv, /,\/blogi\/eka,,Anna,anna@example\.fi,'=HYPERLINK\(1\),pending,/);
  // The admin home: what to do first.
  const home = await (await own("/admin", { cookie: mod, headers: HTML })).text();
  assert.match(home, /Hyväksy ensimmäinen kommentti/);
  app.close();
});

test("a commenter deletes their account: their comments go too", async () => {
  const { app, call, signUp, own } = await setup();
  const anna = await signUp("anna@example.fi", "Anna");
  await call("/api/comments", "POST", { page: "/a", body: "Minun" }, anna);
  const page = await (await own("/profile", { cookie: anna, headers: HTML })).text();
  assert.match(page, /Kommenttisi poistetaan kaikilta sivuilta/);
  const res = await own("/profile/delete", { cookie: anna, form: { email: "anna@example.fi" } });
  assert.equal(res.status, 303);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM comments").get() as { n: number }).n, 0);
  app.close();
});

test("A13 deleting a comment others replied to leaves a placeholder; the replies stay; the last reply takes the placeholder along", async () => {
  const { app, call, signUp, moderator, moderate, own } = await setup();
  const mod = await moderator();
  const anna = await signUp("anna@example.fi", "Anna");
  const bert = await signUp("bert@example.fi", "Bert");
  const top = await call("/api/comments", "POST", { page: "/t", body: "annan aloitus" }, anna);
  await moderate(`/api/comments/${top.data.id}/approve`, "POST", mod);
  const r1 = await call("/api/comments", "POST", { page: "/t", body: "bertin vastaus", parent_id: top.data.id }, bert);
  await moderate(`/api/comments/${r1.data.id}/approve`, "POST", mod);

  assert.equal((await call(`/api/comments/${top.data.id}`, "DELETE", undefined, anna)).res.status, 200);
  const after = (await call("/api/comments?page=/t")).data.comments as any[];
  const placeholder = after.find((c) => c.id === top.data.id);
  assert.deepEqual([placeholder.deleted, placeholder.author, placeholder.body], [true, "", ""]);
  assert.equal(after.find((c) => c.id === r1.data.id).body, "bertin vastaus", "Bert's reply stays");
  assert.equal(app.db.prepare("SELECT body FROM comments WHERE id = ?").get(top.data.id)!.body, "", "the text is gone from the database too");
  // A placeholder takes no replies, cannot be deleted again, and is not in the moderators' lists.
  assert.equal((await call("/api/comments", "POST", { page: "/t", body: "x", parent_id: top.data.id }, bert)).res.status, 400);
  assert.equal((await call(`/api/comments/${top.data.id}`, "DELETE", undefined, anna)).res.status, 403);
  const modPage = await (await own("/admin/comments?status=visible", { cookie: mod, headers: { accept: "text/html" } })).text();
  assert.match(modPage, /bertin vastaus/);
  assert.doesNotMatch(modPage, /annan aloitus/);
  // The last reply goes, and the placeholder with it.
  assert.equal((await call(`/api/comments/${r1.data.id}`, "DELETE", undefined, bert)).res.status, 200);
  assert.equal(app.db.prepare("SELECT 1 FROM comments WHERE id = ?").get(top.data.id), undefined);

  // A moderator's delete keeps the others' replies the same way.
  const t2 = await call("/api/comments", "POST", { page: "/t", body: "toinen" }, anna);
  await moderate(`/api/comments/${t2.data.id}/approve`, "POST", mod);
  const r2 = await call("/api/comments", "POST", { page: "/t", body: "vastaus kahteen", parent_id: t2.data.id }, bert);
  assert.equal(r2.res.status, 201);
  assert.equal((await moderate(`/api/comments/${t2.data.id}`, "DELETE", mod)).res.status, 200);
  assert.ok(app.db.prepare("SELECT 1 FROM comments WHERE id = ?").get(r2.data.id));
  app.close();
});

test("A13 a reply attaches only to a comment everyone sees", async () => {
  const { app, call, signUp, moderator, moderate } = await setup();
  const mod = await moderator();
  const anna = await signUp("anna@example.fi", "Anna");
  const bert = await signUp("bert@example.fi", "Bert");
  const waiting = await call("/api/comments", "POST", { page: "/r", body: "odottaa" }, anna);
  assert.equal(waiting.data.status, "pending");
  assert.equal((await call("/api/comments", "POST", { page: "/r", body: "x", parent_id: waiting.data.id }, bert)).res.status, 400);
  // A moderator may answer a waiting comment.
  assert.equal((await moderate("/api/comments/me", "GET", mod)).data.moderator, true);
  assert.equal((await call("/api/comments", "POST", { page: "/r", body: "vastaan", parent_id: waiting.data.id }, mod, BASE)).res.status, 201);
  await moderate(`/api/comments/${waiting.data.id}/approve`, "POST", mod);
  const ok = await call("/api/comments", "POST", { page: "/r", body: "y", parent_id: waiting.data.id }, bert);
  assert.equal(ok.res.status, 201);
  await moderate(`/api/comments/${waiting.data.id}/hide`, "POST", mod);
  // Hidden: neither it nor a reply in its thread takes replies.
  assert.equal((await call("/api/comments", "POST", { page: "/r", body: "z", parent_id: waiting.data.id }, bert)).res.status, 400);
  assert.equal((await call("/api/comments", "POST", { page: "/r", body: "z", parent_id: ok.data.id }, anna)).res.status, 400);
  app.close();
});

test("A13 GET /api/comments comes thread by thread, 50 rows by default and at most 200, with a cursor", async () => {
  const { app, call } = await setup();
  const db = app.db;
  db.prepare("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('u1', 'Anna', 'a@example.fi', 1, 0, 0)").run();
  const add = db.prepare("INSERT INTO comments (page, parent_id, user_id, body, status) VALUES ('/p', ?, 'u1', ?, 'visible')");
  const tops: number[] = [];
  for (let i = 0; i < 150; i++) tops.push(Number(add.run(null, `top ${i}`).lastInsertRowid));
  // Replies to the first thread arrive after all the threads; they still come right after it.
  for (let i = 0; i < 100; i++) add.run(tops[0], `reply ${i}`);
  const first = (await call("/api/comments?page=/p")).data;
  assert.equal(first.comments.length, 50);
  assert.equal(first.comments[0].body, "top 0");
  assert.equal(first.comments[1].body, "reply 0");
  assert.ok(first.next);
  assert.equal((await call("/api/comments?page=/p&limit=100000")).data.comments.length, 200);
  // All of them, page by page, each once, in thread order.
  const seen: any[] = [];
  let next: string | null = null;
  do {
    const data: any = (await call(`/api/comments?page=/p${next ? `&after=${next}` : ""}`)).data;
    seen.push(...data.comments);
    next = data.next;
  } while (next);
  assert.equal(seen.length, 250);
  assert.equal(new Set(seen.map((c) => c.id)).size, 250);
  assert.equal(seen[101].body, "top 1");
  assert.equal(seen.at(-1).body, "top 149");
  app.close();
});

test("A13 the link test stays linear on a long body", () => {
  const start = performance.now();
  HAS_LINK.test("a-".repeat(20_000));
  assert.ok(performance.now() - start < 100, `took ${Math.round(performance.now() - start)} ms`);
  assert.ok(HAS_LINK.test("katso esimerkki.fi/sivu"));
  assert.ok(!HAS_LINK.test("ihan tavallinen kommentti"));
});

test("R5, R11 comments per client: posting (on top of per account) and reading are limited by address", async () => {
  assert.deepEqual([TALK_LIMITS.post.max, TALK_LIMITS.post.per, TALK_LIMITS.read.max, TALK_LIMITS.read.per], [30, 3600, 120, 60]);
  const { app, call, signUp, own } = await setup({ clientIpHeader: "fly-client-ip", limits: { "comment post": { max: 3 }, "comment read": { max: 4 } } });
  const from = (ip: string, path: string, body: unknown, cookie: string) =>
    own(path, { method: "POST", json: body, cookie, origin: SITE, headers: { "fly-client-ip": ip } });
  const anna = await signUp("anna@example.fi", "Anna");
  const bert = await signUp("bert@example.fi", "Bert");
  for (let i = 0; i < 2; i++) assert.equal((await from("203.0.113.1", "/api/comments", { page: "/l", body: `a${i}` }, anna)).status, 201);
  assert.equal((await from("203.0.113.1", "/api/comments", { page: "/l", body: "b0" }, bert)).status, 201);
  const refused = await from("203.0.113.1", "/api/comments", { page: "/l", body: "b1" }, bert);
  assert.equal(refused.status, 429, "another account from the same address");
  assert.ok(Number(refused.headers.get("retry-after")) > 0);
  assert.equal((await from("203.0.113.2", "/api/comments", { page: "/l", body: "b1" }, bert)).status, 201);
  const read = (ip: string) => own("/api/comments?page=/l", { origin: SITE, headers: { "fly-client-ip": ip } });
  for (let i = 0; i < 4; i++) assert.equal((await read("198.51.100.1")).status, 200);
  assert.equal((await read("198.51.100.1")).status, 429);
  assert.equal((await read("198.51.100.2")).status, 200);
  app.close();
});

test("languages: moderator pages in the request's language, the widget's by KB-Lang, the waiting mail in each moderator's", async () => {
  const { app, call, signUp, moderator, own, mail } = await setup({ notifyEveryMinutes: 0.002, env: { KAMUBASE_SITE_LANGS: "fi,en,sv" } });
  const mod = await moderator();
  const other = await moderator("toinen@example.fi");
  const anna = await signUp("anna@example.fi", "Anna");
  await call("/api/comments", "POST", { page: "/a", body: "Hei https://x.example" }, anna);

  // The moderation list: the visitor's choice (the switch's cookie; the
  // account's saved language, fi from sign-up, comes before the browser's), else fi.
  const inLang = (lang: string) => `${mod}; __Host-kb_lang=${lang}`;
  const en = await (await own("/admin/comments", { cookie: inLang("en"), headers: { ...HTML, "accept-language": "fi" } })).text();
  assert.match(en, /<html lang="en"/);
  assert.match(en, /has a link/);
  assert.match(en, /Waiting/);
  const month = new Intl.DateTimeFormat("en-GB", { month: "short" }).format(new Date());
  assert.match(en, new RegExp(`<time[^>]*>\\d+ ${month}`));
  const fi = await (await own("/admin/comments", { cookie: mod, headers: { ...HTML, "accept-language": "en" } })).text();
  assert.match(fi, /<html lang="fi"/);
  assert.match(fi, /sisältää linkin/);
  assert.match(await (await own("/admin/comments/install", { cookie: inLang("sv"), headers: HTML })).text(), /Tillåtna webbplatser/);
  assert.match(await (await own("/admin/comments/pages", { cookie: inLang("en"), headers: HTML })).text(), /Pages with comments/);
  assert.match(await (await own("/admin", { cookie: inLang("en"), headers: HTML })).text(), /Approve the first comment/);

  // The widget's calls: KB-Lang first, over the browser's; a language the instance does not speak is passed over.
  const widget = (lang: string | null, path: string, method = "GET", json?: unknown, acceptLanguage?: string) =>
    own(path, { method, json, cookie: anna, origin: SITE, headers: { ...(lang ? { "kb-lang": lang } : {}), ...(acceptLanguage ? { "accept-language": acceptLanguage } : {}) } });
  assert.equal((await (await widget("en", "/api/comments?page=/a", "GET", undefined, "fi")).json()).lang, "en");
  assert.equal((await (await widget("sv", "/api/comments?page=/a")).json()).lang, "sv");
  assert.equal((await (await widget("de", "/api/comments?page=/a")).json()).lang, "fi", "the default for a page in German");
  // Then, as for any request, the signed-in commenter's saved language (Anna's: fi), else the browser's.
  assert.equal((await (await widget("de", "/api/comments?page=/a", "GET", undefined, "en")).json()).lang, "fi");
  assert.equal((await (await own("/api/comments?page=/a", { origin: SITE, headers: { "kb-lang": "de", "accept-language": "en" } })).json()).lang, "en");
  const empty = async (lang: string) => ((await (await widget(lang, "/api/comments", "POST", { page: "/a", body: " " })).json()) as { error?: string; message?: string });
  const said = async (lang: string) => { const b = await empty(lang); return b.error ?? b.message; };
  assert.equal(await said("en"), "A comment is 1-4000 characters.");
  assert.equal(await said("fi"), "Kommentin pituus on 1-4000 merkkiä.");
  assert.equal(await said("sv"), "En kommentar är 1-4000 tecken.");
  const noReply = await (await widget("en", "/api/comments", "POST", { page: "/a", body: "x", parent_id: 999 })).json();
  assert.equal(noReply.error ?? noReply.message, "No such comment to reply to.");

  // The waiting mail: each moderator in their own saved language (one switched to English on a page of the instance).
  assert.equal((await own("/_kamubase/lang", { json: { lang: "en" }, cookie: other })).status, 200);
  assert.equal(app.userLang("toinen@example.fi"), "en");
  mail.length = 0;
  await new Promise((r) => setTimeout(r, 250));
  await call("/api/comments", "POST", { page: "/b", body: "Toinen https://y.example" }, anna);
  await new Promise((r) => setTimeout(r, 250));
  const toFi = mail.find((m) => m.to === MOD);
  const toEn = mail.find((m) => m.to === "toinen@example.fi");
  assert.match(toFi!.subject, /odottaa hyväksyntää/);
  assert.match(toEn!.subject, /waiting for approval/);
  assert.match(toEn!.text, /Anna \(\/b\): Toinen/, "the comment as written");
  app.close();
});
