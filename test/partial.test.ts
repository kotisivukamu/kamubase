// Partial page updates and prefetch, the server's half (packages/kamubase/src/partial.ts):
// one handler answers both a plain form post (303, the page loads again)
// and ui.js's background request (KB-Partial: only the named regions, the
// redirect back followed on the server); a redirect elsewhere becomes a
// navigation; CSRF/origin checks are the same; GET routes that do
// something are never served to a prefetch.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createTalk } from "./blueprint-apps.ts";
import { createUi } from "../packages/kamubase/dist/index.js";
import { extractRegions } from "../packages/kamubase/dist/partial.js";
import { browser, cookiesOf, linkIn, type Mail, roleHolder, superadminSignIn, userSignUp } from "./helpers.ts";

const HOST = "talk.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";
const PREFETCH = { "sec-purpose": "prefetch" };

async function setup() {
  const mail: Mail[] = [];
  const app = await createTalk({
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamubase-partial-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [SITE],
      instanceId: "",
      ownerEmails: [OWNER],
    },
    env: { KAMUBASE_STYLEGUIDE: "1" },
    sendEmail: async (m) => void mail.push(m),
  });
  const call = browser(app, BASE);
  const sa = await superadminSignIn(call, mail, OWNER);
  const mod = await roleHolder(call, mail, sa, "moderaattori@example.fi", "moderator");
  const anna = await userSignUp(call, "anna@example.fi");
  const comment = async (body: string) => {
    const res = await call("/api/comments", { json: { page: "/blogi/a", body }, cookie: anna, origin: SITE });
    assert.equal(res.status, 201);
    return ((await res.json()) as { id: number }).id;
  };
  return { app, call, mail, sa, mod, comment };
}

const partial = (regions: string, from: string) => ({ "kb-partial": regions, "kb-from": from, accept: "text/html" });

test("one handler, two paths: a plain post redirects, a partial one gets just the region in one round trip", async () => {
  const { app, call, mod, comment } = await setup();
  const first = await comment("Ensimmäinen");
  const second = await comment("Toinen");

  // Without JavaScript: the form posts, the server redirects back to the list as it was, with the message.
  const plain = await call(`/admin/comments/${first}/approve`, { cookie: mod, form: { back: "/admin/comments" } });
  assert.equal(plain.status, 303);
  assert.equal(plain.headers.get("location"), "/admin/comments?done=approve");
  const page = await (await call("/admin/comments?done=approve", { cookie: mod, headers: { accept: "text/html" } })).text();
  assert.match(page, /^<!doctype html>/);
  assert.match(page, /Kommentti hyväksytty\./);

  // ui.js: the same form, with KB-Partial. The redirect back is followed here; only the region (and the title) come back.
  const res = await call(`/admin/comments/${second}/hide`, { cookie: mod, form: { back: "/admin/comments" }, headers: partial("comments", "/admin/comments") });
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("kb-location"), "/admin/comments?done=hide");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(res.headers.get("vary") ?? "", /KB-Partial/i);
  const body = await res.text();
  assert.doesNotMatch(body, /<!doctype|<html|kb-sidebar/i);
  assert.match(body, /^<title>Moderointi · /);
  assert.match(body, /<div class="kb-region" data-kb-region="comments"/);
  assert.match(body, /Kommentti piilotettu\./);
  assert.equal((app.db.prepare("SELECT status FROM comments WHERE id = ?").get(second) as { status: string }).status, "hidden");
  // Audited the same either way.
  const audited = app.db.prepare("SELECT action FROM _kamubase_audit WHERE action LIKE 'comment.%' ORDER BY id").all() as { action: string }[];
  assert.deepEqual(audited.map((a) => a.action), ["comment.approve", "comment.hide"]);

  // The way back is a path of the list only, never somewhere else.
  const sneaky = await call(`/admin/comments/${first}/hide`, { cookie: mod, form: { back: "https://evil.example/x" } });
  assert.equal(sneaky.headers.get("location"), "/admin/comments?done=hide");
  const keeps = await call(`/admin/comments/${first}/approve`, { cookie: mod, form: { back: "/admin/comments?status=hidden&page=2" } });
  assert.equal(keeps.headers.get("location"), "/admin/comments?status=hidden&page=2&done=approve");
  app.close();
});

test("partial requests: several regions, a missing region gives the whole page, a redirect elsewhere becomes a navigation", async () => {
  const { app, call, mod, comment } = await setup();
  await comment("Yksi");
  const both = await (await call("/admin/comments?status=visible", { cookie: mod, headers: partial("comments kb-page-header", "/admin/comments") })).text();
  assert.match(both, /data-kb-region="comments"/);
  assert.match(both, /data-kb-region="kb-page-header"/);
  assert.doesNotMatch(both, /<html/);

  const missing = await (await call("/admin/comments", { cookie: mod, headers: partial("nothing-here", "/admin/comments") })).text();
  assert.match(missing, /^<!doctype html>/);

  // A partial GET of a page whose session is gone: the sign-in redirect becomes a navigation for ui.js.
  const signedOut = await call("/admin/comments", { headers: partial("comments", "/admin/comments") });
  assert.equal(signedOut.status, 200);
  assert.equal(signedOut.headers.get("kb-redirect"), "/sign-in?next=%2Fadmin%2Fcomments");
  assert.equal(await signedOut.text(), "");

  // The style guide's demo: a redirect to another page is not followed on the server.
  const away = await call("/_kamubase/styleguide/partial", { form: { do: "away" }, headers: partial("sg-tasks", "/_kamubase/styleguide/partial") });
  assert.equal(away.status, 200);
  assert.equal(away.headers.get("kb-redirect"), "/_kamubase/styleguide");
  // Plain post: the same redirect.
  const awayPlain = await call("/_kamubase/styleguide/partial", { form: { do: "away" } });
  assert.equal(awayPlain.status, 303);
  assert.equal(awayPlain.headers.get("location"), "/_kamubase/styleguide");
  app.close();
});

test("a validation error comes back as 400 with the region and its errors, for both paths", async () => {
  const { app, call } = await setup();
  const plain = await call("/_kamubase/styleguide/partial", { form: { do: "add", title: "" } });
  assert.equal(plain.status, 400);
  const page = await plain.text();
  assert.match(page, /^<!doctype html>/);
  assert.match(page, /aria-invalid="true"/);
  const res = await call("/_kamubase/styleguide/partial", { form: { do: "add", title: "" }, headers: partial("sg-tasks kb-page-header", "/_kamubase/styleguide/partial") });
  assert.equal(res.status, 400);
  const body = await res.text();
  assert.doesNotMatch(body, /<html/);
  assert.match(body, /data-kb-region="sg-tasks"/);
  assert.match(body, /aria-invalid="true"/);
  assert.match(body, /Write the task first\./);
  // A server error is the handler's own answer, untouched.
  const fail = await call("/_kamubase/styleguide/partial", { form: { do: "fail" }, headers: partial("sg-tasks", "/_kamubase/styleguide/partial") });
  assert.equal(fail.status, 500);
  app.close();
});

test("partial posts keep the origin and role checks", async () => {
  const { app, call, mod, comment } = await setup();
  const id = await comment("Kolmas");
  const headers = partial("comments", "/admin/comments");
  // Another site (even a trusted one: /admin is this instance's own) or no Origin at all.
  for (const origin of ["https://evil.example", SITE, null]) {
    const res = await call(`/admin/comments/${id}/delete`, { cookie: mod, form: { back: "/admin/comments" }, headers, origin });
    assert.equal(res.status, 403, String(origin));
  }
  // Signed out: the JSON 401 ui.js answers with a reload (which then signs in).
  const out = await call(`/admin/comments/${id}/delete`, { form: { back: "/admin/comments" }, headers });
  assert.equal(out.status, 401);
  assert.ok(app.db.prepare("SELECT 1 FROM comments WHERE id = ?").get(id), "nothing was deleted");
  app.close();
});

test("speculative requests never reach a GET that does something", async () => {
  const { app, call, mail, sa } = await setup();
  const exports = () => (app.db.prepare("SELECT count(*) AS n FROM _kamubase_audit WHERE action = 'data.export'").get() as { n: number }).n;

  // The CSV export is audited: a prefetch of it is refused before it runs.
  const prefetched = await call("/_/export/comments.csv", { cookie: sa, headers: PREFETCH });
  assert.equal(prefetched.status, 503);
  assert.equal(exports(), 0);
  assert.equal((await call("/_/export/comments.csv", { cookie: sa })).status, 200);
  assert.equal(exports(), 1);
  assert.equal((await call("/_/backup/snapshot", { cookie: sa, headers: { purpose: "prefetch" } })).status, 503);

  // An emailed sign-in link works once: a prefetch must not use it up.
  const before = mail.length;
  assert.equal((await call("/auth/sign-in/magic-link", { json: { email: "kirjoittaja@example.fi", callbackURL: "/", errorCallbackURL: "/" } })).status, 200);
  const link = linkIn(mail.slice(before).find((m) => /\/auth\/magic-link\/verify/.test(m.text))!.text);
  assert.equal((await call(link.pathname + link.search, { headers: PREFETCH })).status, 503);
  const opened = await call(link.pathname + link.search);
  assert.equal(opened.status, 302);
  assert.match(cookiesOf(opened), /session_token=/);

  // Ordinary pages are served to a prefetch as to a click.
  assert.equal((await call("/", { headers: { ...PREFETCH, accept: "text/html" } })).status, 200);

  // An app adds its own; the pages tell ui.js the same list.
  assert.equal((await call("/api/comments/me", { headers: PREFETCH })).status, 200);
  app.noPrefetch("/api/");
  assert.equal((await call("/api/comments/me", { headers: PREFETCH })).status, 503);
  assert.equal((await call("/api/comments/me")).status, 200);
  const door = await (await call("/", { headers: { accept: "text/html" } })).text();
  const list = JSON.parse(/data-kb-prefetch="([^"]*)"/.exec(door)![1]!.replaceAll("&quot;", '"')) as string[];
  assert.deepEqual(list, ["/auth/", "/_/auth/", "/_files/", "/_/backup/snapshot", "/_/export/", "/_/sql/csv", "/api/"]);
  assert.throws(() => app.noPrefetch("hooks"), /not a path prefix/);
  // Download links say so (and ui.js never prefetches a download).
  const backup = await (await call("/_/backup", { cookie: sa, headers: { accept: "text/html" } })).text();
  assert.match(backup, /href="\/_\/export\/comments\.csv"[^>]* download/);
  app.close();
});

test("the helpers: regions with an end marker, targets checked, forms that post without JavaScript", () => {
  const ui = createUi("en");
  const region = String(ui.region("rows", "<b>"));
  assert.equal(region, '<div class="kb-region" data-kb-region="rows" id="kb-region-rows" tabindex="-1">&lt;b&gt;</div><!--/kb-region:rows-->');
  assert.deepEqual(ui.partial(["rows", "kb-page-header"], { done: "Saved." }), { "data-kb-target": "rows kb-page-header", "data-kb-done": "Saved." });
  assert.throws(() => ui.partial("Rows"), /not a region name/);
  assert.throws(() => ui.region("a b", ""), /not a region name/);
  assert.throws(() => ui.partial(""), /no region name/);
  const form = String(ui.form({ action: "/admin/x/1/hide", target: "rows", hidden: { back: "/admin/x?q=<" }, confirm: "Sure?", body: ui.button({ label: "Hide", type: "submit" }) }));
  assert.match(form, /^<form method="post" action="\/admin\/x\/1\/hide" data-kb-target="rows" data-kb-confirm="Sure\?"><input type="hidden" name="back" value="\/admin\/x\?q=&lt;">/);
  assert.match(String(ui.button({ label: "Next", href: "?page=2", target: "rows" })), /<a href="\?page=2" class="btn" data-variant="outline" data-kb-target="rows">/);
  // A target on a submit button means nothing (the form carries it).
  assert.doesNotMatch(String(ui.button({ label: "Go", type: "submit", target: "rows" })), /data-kb-target/);
  assert.match(String(ui.pagination({ page: 1, pages: 3, href: (n) => `?page=${n}`, target: "rows" })), /<a class="btn" data-variant="ghost" data-size="icon-sm" href="\?page=2" data-kb-target="rows">2<\/a>/);
  assert.match(String(ui.tabs([{ label: "All", href: "?" }], "Status", { target: "rows" })), /<a class="kb-tab" href="\?" data-kb-target="rows">/);
  assert.match(String(ui.toolbar({ search: { name: "q" }, target: "rows" })), /<form class="kb-toolbar-form" method="get" action="" role="search" data-kb-autosubmit data-kb-target="rows">/);
  assert.match(String(ui.table({ columns: [{ label: "Name", sortHref: "?sort=name" }], rows: [["x"]], target: "rows" })), /<a class="kb-sort" href="\?sort=name" data-kb-target="rows">/);

  // Cutting regions out of a page: by the start attribute and the end comment, nested ones too.
  const page = `<title>T</title><main>${ui.region("outer", ["a", ui.region("inner", "b")])}</main>`;
  assert.equal(extractRegions(page, ["inner"]), '<title>T</title>\n<div class="kb-region" data-kb-region="inner" id="kb-region-inner" tabindex="-1">b</div>');
  assert.match(extractRegions(page, ["outer"])!, /data-kb-region="outer".*data-kb-region="inner".*<!--\/kb-region:inner--><\/div>$/s);
  assert.equal(extractRegions(page, ["outer", "gone"]), null);
});
