// The design system: the HTML helpers escape what they are given, the page
// shells keep the strict CSP with nothing inline, the admin shell is for
// role-holders only and its nav comes from the places their roles may see, the style
// guide is gated, and kamutalk's moderator page is the list blueprint.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createLms } from "../apps/kamulms/src/app.ts";
import { createTalk } from "../apps/kamutalk/src/app.ts";
import { type Config, createApp, createUi, html, raw, render } from "../packages/kamubase/dist/index.js";
import { contrast, loadSite, themeCss } from "../packages/kamubase/dist/site.js";
import { browser, type Mail, roleHolder, superadminSignIn, userSignUp } from "./helpers.ts";

const EVIL = `<script>alert("x")</script>&'`;
const ESCAPED = "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;";
const NOTHING_INLINE = /style=|<script>|<script(?![^>]*\bsrc=)[^>]*>|\son[a-z]+=/i;

function config(baseUrl: string, extra: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), "kamubase-ui-")),
    port: 0,
    baseUrl,
    authSecret: "",
    trustedOrigins: [],
    instanceId: "",
    ...extra,
  };
}

function client(app: { fetch(r: Request): Response | Promise<Response> }, base: string) {
  const host = new URL(base).host;
  return (path: string, init: { method?: string; body?: unknown; cookie?: string } = {}) =>
    app.fetch(
      new Request(`${base}${path}`, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: { host, origin: base, cookie: init.cookie ?? "", ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
    );
}

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

// ---------- Helpers ----------

test("html escapes interpolations, raw and helper output pass through", () => {
  assert.equal(html`<p>${EVIL}</p>`.value, `<p>${ESCAPED}</p>`);
  assert.equal(html`<p>${raw("<b>ok</b>")}</p>`.value, "<p><b>ok</b></p>");
  assert.equal(html`<ul>${["a", "<b>", null, false, undefined, 3].map((x) => (x === null || x === false || x === undefined ? x : html`<li>${x}</li>`))}</ul>`.value, "<ul><li>a</li><li>&lt;b&gt;</li><li>3</li></ul>");
  assert.equal(render(["<", html`<i>${">"}</i>`]), "&lt;<i>&gt;</i>");
  assert.equal(String(html`${"&"}`), "&amp;");
});

test("every ui helper escapes the text it is given", () => {
  const ui = createUi("en");
  const outputs = [
    ui.button({ label: EVIL }),
    ui.button({ label: EVIL, href: EVIL }),
    ui.button({ label: EVIL, icon: "trash", iconOnly: true, confirm: EVIL }),
    ui.input({ label: EVIL, name: "n", value: EVIL, hint: EVIL, error: EVIL, placeholder: EVIL }),
    ui.textarea({ label: EVIL, name: "n", value: EVIL }),
    ui.select({ label: EVIL, name: "n", options: [EVIL, { value: EVIL, label: EVIL }], value: EVIL }),
    ui.checkbox({ label: EVIL, name: "n", hint: EVIL, switch: true }),
    ui.radios({ legend: EVIL, name: "n", options: [{ value: EVIL, label: EVIL, hint: EVIL }] }),
    ui.card({ title: EVIL, description: EVIL, body: EVIL, footer: { text: EVIL } }),
    ui.table({ caption: EVIL, columns: [{ label: EVIL, primary: true }, { label: EVIL, sortHref: EVIL, sort: "asc" }], rows: [[EVIL, EVIL]] }),
    ui.badge(EVIL, "danger"),
    ui.alert({ title: EVIL, text: EVIL }),
    ui.empty({ title: EVIL, text: EVIL }),
    ui.tabs([{ label: EVIL, href: EVIL, current: true }], EVIL),
    ui.breadcrumbs([{ label: EVIL, href: EVIL }, { label: EVIL }]),
    ui.avatar({ name: EVIL }),
    ui.menu({ label: EVIL, items: [{ label: EVIL, href: EVIL }, { heading: EVIL }] }),
    ui.dialog({ id: "d", title: EVIL, body: EVIL }),
    ui.code(EVIL, { label: EVIL }),
    ui.toolbar({ search: { name: "q", value: EVIL, placeholder: EVIL }, hidden: { s: EVIL } }),
    ui.formSection({ title: EVIL, description: EVIL, body: EVIL }),
    ui.saveBar({ text: EVIL, actions: EVIL }),
    ui.stats([{ label: EVIL, value: EVIL, delta: EVIL }]),
    ui.dl([[EVIL, EVIL]]),
    ui.result({ title: EVIL, text: EVIL }),
    ui.pagination({ page: 2, pages: 3, href: () => EVIL }),
  ];
  for (const out of outputs) {
    assert.doesNotMatch(out.value, /<script>|"x"\)/, out.value);
    assert.doesNotMatch(out.value, NOTHING_INLINE, out.value);
  }
  assert.match(ui.badge(EVIL).value, new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  // Attributes that would break the CSP are refused outright.
  assert.throws(() => ui.button({ label: "x", attrs: { style: "color:red" } }), /style/);
  assert.throws(() => ui.button({ label: "x", attrs: { onclick: "alert(1)" } }), /onclick/);
  assert.throws(() => ui.button({ label: "x", attrs: { 'a"b': "1" } }), /attribute name/);
});

test("fields wire labels, hints and errors for assistive technology", () => {
  const ui = createUi("fi");
  const field = ui.input({ label: "Sähköposti", name: "email", id: "email", hint: "Työosoite", error: "Tarkista osoite", optional: true }).value;
  assert.match(field, /<label class="kb-label" for="email">Sähköposti <span class="kb-optional">\(valinnainen\)<\/span><\/label>/);
  assert.match(field, /aria-describedby="email-error email-hint"/);
  assert.match(field, /aria-invalid="true"/);
  const icon = ui.button({ label: "Asetukset", icon: "settings", iconOnly: true }).value;
  assert.match(icon, /<span class="kb-sr-only">Asetukset<\/span>/);
  assert.match(icon, /aria-hidden="true"/);
  const pages = ui.pagination({ page: 5, pages: 9, href: (n) => `?page=${n}`, total: 180, perPage: 20 }).value;
  assert.match(pages, /aria-current="page">5</);
  assert.match(pages, /81–100 \/ 180/);
});

test("theme.css derives readable accent text and a visible dark accent from any accent", () => {
  for (const accent of ["#1f3a5f", "#F0c020", "#ffffff", "#000000", "#e11d48", "#22c55e"]) {
    const css = themeCss(loadSite({ KAMUBASE_SITE_ACCENT: accent }, "https://x.example.fi"));
    const [light, dark] = css.split("@media");
    const pick = (block: string, name: string) => new RegExp(`--${name}: (#[0-9a-fA-F]{6});`).exec(block)![1]!;
    assert.ok(contrast(pick(light!, "accent-text"), "#fafafa") >= 4.5, `${accent} light text`);
    assert.ok(contrast(pick(light!, "accent"), pick(light!, "on-accent")) >= 4.5 || ["#e11d48", "#22c55e"].includes(accent), `${accent} on-accent`);
    assert.ok(contrast(pick(dark!, "accent-text"), "#111113") >= 4.5, `${accent} dark text`);
    assert.ok(contrast(pick(dark!, "accent"), "#111113") >= 3, `${accent} dark accent`);
  }
});

// ---------- Pages ----------

test("the style guide is on locally or by switch, off on a customer instance", async () => {
  const pages = ["", "/list", "/list?q=aino&status=active&page=2", "/form", "/settings", "/settings?tab=email", "/public", "/public?state=error", "/focus"];
  const local = await createApp({ config: config("http://127.0.0.1:4321"), env: {} });
  const call = client(local, "http://127.0.0.1:4321");
  for (const path of pages) {
    const res = await call(`/_kamubase/styleguide${path}`);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-security-policy")!, /script-src 'self' 'inline-speculation-rules'; style-src 'self'/);
    const page = await res.text();
    assert.doesNotMatch(page, NOTHING_INLINE, path);
    assert.match(page, /<meta name="robots" content="noindex">/);
  }
  assert.equal((await call("/_kamubase/styleguide/nope")).status, 404);
  for (const file of ["styleguide.css", "styleguide.js"]) assert.equal((await call(`/_kamubase/${file}`)).status, 200);
  local.close();

  const customer = await createApp({ config: config("https://talk.example.fi"), env: {} });
  assert.equal((await client(customer, "https://talk.example.fi")("/_kamubase/styleguide")).status, 404);
  customer.close();
  const switched = await createApp({ config: config("https://talk.example.fi"), env: { KAMUBASE_STYLEGUIDE: "1" } });
  assert.equal((await client(switched, "https://talk.example.fi")("/_kamubase/styleguide")).status, 200);
  switched.close();
  const forcedOff = await createApp({ config: config("http://localhost:4321"), env: { KAMUBASE_STYLEGUIDE: "0" } });
  assert.equal((await client(forcedOff, "http://localhost:4321")("/_kamubase/styleguide")).status, 404);
  forcedOff.close();
});

test("renderAppPage: role-holders only; the sidebar is the places their roles may see, the current one marked", async () => {
  const base = "https://app.example.fi";
  const mail: Mail[] = [];
  const app = await createApp({
    config: config(base, { ownerEmails: ["sa@example.fi"] }),
    env: { KAMUBASE_SITE_NAME: "Uutiset <ja> muut", KAMUBASE_SITE_LANG: "en" },
    roles: [{ name: "editor", label: "Editor" }, { name: "boss", label: "Boss" }],
    sendEmail: async (m) => void mail.push(m),
  });
  app.addPlace({ label: "Subscribers", href: "/subscribers", icon: "users", roles: ["editor"] });
  app.addPlace({ label: "Secret", href: "/secret", roles: ["boss"] });
  app.addPlace({ label: "Snippet only", code: "<x>" });
  app.routes.get("/subscribers/:id", (c) =>
    app.renderAppPage(c, {
      title: `Person ${c.req.param("id")}`,
      description: EVIL,
      breadcrumbs: [{ label: "Subscribers", href: "/subscribers" }, { label: EVIL }],
      actions: app.ui.button({ label: "Save", variant: "primary" }),
      main: app.ui.card({ title: EVIL }),
    }),
  );
  const call = browser(app, base);
  const audience = await userSignUp(call, "nobody@example.fi");
  const cookie = await roleHolder(call, mail, await superadminSignIn(call, mail, "sa@example.fi"), "a@example.fi", "editor");
  const res = await call("/subscribers/7", { cookie });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy")!, /default-src 'self'/);
  const page = await res.text();
  assert.doesNotMatch(page, NOTHING_INLINE);
  assert.doesNotMatch(page, /<script>alert/);
  assert.match(page, /<title>Person 7 · Uutiset &lt;ja&gt; muut<\/title>/);
  assert.match(page, /<h1 class="kb-page-title">Person 7<\/h1>/);
  assert.match(page, /href="\/subscribers" aria-current="page"/);
  assert.match(page, /href="\/admin">.*Admin/s);
  assert.match(page, /href="\/auth-account"/);
  assert.doesNotMatch(page, /Secret|Snippet only|href="\/_\//);
  assert.match(page, /data-kb="sign-out" data-kb-auth="\/auth" data-kb-home="\/"/);
  assert.match(page, /a@example\.fi/);
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.match(page, /<script src="\/_kamubase\/ui\.js" defer><\/script>/);
  // Signed out, a browser is sent to the sign-in and anything else gets a
  // 401; an account with no role gets a 403.
  const out = await call("/subscribers/7", { headers: { accept: "text/html" } });
  assert.equal(out.status, 303);
  assert.equal(out.headers.get("location"), "/sign-in?next=%2Fsubscribers%2F7");
  assert.equal((await call("/subscribers/7")).status, 401);
  assert.equal((await call("/subscribers/7", { cookie: audience, headers: { accept: "text/html" } })).status, 403);
  assert.equal((await call("/subscribers/7", { cookie: audience })).status, 403);
  app.close();
});

test("renderPage layouts: page has the top bar, focus the brand above the content", async () => {
  const base = "https://app.example.fi";
  const app = await createApp({ config: config(base), env: { KAMUBASE_SITE_NAME: "Bageriet" } });
  app.routes.get("/bye", (c) => app.renderPage(c, { main: app.ui.result({ title: "Done", text: EVIL }) }));
  app.routes.get("/confirm", (c) => app.renderPage(c, { layout: "focus", main: html`<p>${EVIL}</p>`, status: 400 }));
  const call = client(app, base);
  const bye = await (await call("/bye")).text();
  assert.match(bye, /<body class="kb kb-page"/);
  assert.match(bye, /class="kb-topbar"/);
  assert.match(bye, /<span class="kb-brand-mark" aria-hidden="true">B<\/span><span class="kb-brand-name">Bageriet<\/span>/);
  assert.doesNotMatch(bye, NOTHING_INLINE);
  const confirm = await call("/confirm");
  assert.equal(confirm.status, 400);
  const html2 = await confirm.text();
  assert.match(html2, /<body class="kb kb-focus"/);
  assert.match(html2, new RegExp(`<p>${ESCAPED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</p>`));
  app.close();
});

test("kamutalk's moderator page: moderators only, the list blueprint", async () => {
  const base = "https://talk.example.fi";
  const mail: Mail[] = [];
  const talk = await createTalk({
    config: config(base, { trustedOrigins: ["https://example.fi"], ownerEmails: ["mod@example.fi"] }),
    sendEmail: async (m) => void mail.push(m),
  });
  const call = browser(talk, base);
  // The old address leads to the moderators' page, which sends a signed-out browser to the sign-in.
  assert.equal((await call("/moderator")).headers.get("location"), "/admin/comments");
  assert.equal((await call("/admin/comments", { headers: { accept: "text/html" } })).headers.get("location"), "/sign-in?next=%2Fadmin%2Fcomments");

  const signUp = async (email: string, name: string) => {
    await call("/auth/sign-up/email", { json: { email, name, password: "correct horse battery" } });
    return cookiesOf(await call("/auth/sign-in/email", { json: { email, password: "correct horse battery" } }));
  };
  const anna = await signUp("anna@example.fi", "Anna <b>");
  for (const body of [EVIL, "Toinen kommentti 100%", "Kolmas"]) {
    assert.equal((await call("/api/comments", { json: { page: "/blogi/eka", body }, cookie: anna })).status, 201);
  }
  // Anna is a commenter with no role: no queue for her.
  assert.equal((await call("/admin/comments", { cookie: anna })).status, 403);

  const mod = await roleHolder(call, mail, await superadminSignIn(call, mail, "mod@example.fi"), "mod@example.fi", "moderator");
  const res = await call("/admin/comments", { cookie: mod });
  const page = await res.text();
  assert.match(page, /<body class="kb kb-app"/);
  assert.match(page, /href="\/admin\/comments" aria-current="page"/);
  assert.match(page, /<a class="kb-tab" href="\/admin\/comments" aria-current="page" data-kb-target="comments"><span>Odottavat<\/span><span class="kb-count">3<\/span>/);
  assert.match(page, new RegExp(ESCAPED.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(page, /Anna &lt;b&gt;/);
  // Row actions are forms (they work without JavaScript) that ui.js sends in the background into the list's region.
  assert.match(page, /<div class="kb-region" data-kb-region="comments" id="kb-region-comments" tabindex="-1">/);
  assert.match(page, /<form method="post" action="\/admin\/comments\/1\/approve" data-kb-target="comments"><input type="hidden" name="back" value="\/admin\/comments">/);
  assert.match(page, /<form method="post" action="\/admin\/comments\/1\/delete" data-kb-target="comments">.*?<button[^>]*type="submit"[^>]*data-kb-confirm="Poistetaanko kommentti\?/);
  assert.match(page, /<span class="kb-avatar kb-avatar-sm kb-avatar-\d" aria-hidden="true">AB<\/span>/);
  assert.doesNotMatch(page, NOTHING_INLINE);
  assert.doesNotMatch(page, /<script>alert/);

  // Search (LIKE wildcards are literal) and the other tabs.
  const found = await (await call(`/admin/comments?q=${encodeURIComponent("100%")}`, { cookie: mod })).text();
  assert.match(found, /Toinen kommentti 100%/);
  assert.doesNotMatch(found, /Kolmas/);
  assert.match(await (await call("/admin/comments?q=zzz", { cookie: mod })).text(), /Ei osumia\./);
  assert.match(await (await call("/admin/comments?status=hidden", { cookie: mod })).text(), /Ei piilotettuja kommentteja\./);
  assert.equal((await call("/moderator.css")).status, 200);
  talk.close();
});

test("the course app loads the shared design system before its own CSS", async () => {
  const base = "https://kurssit.example.fi";
  const lms = await createLms({ config: config(base), env: {}, sendEmail: async () => {} });
  const page = await (await client(lms, base)("/courses/x")).text();
  const links = [...page.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(links, ["/_kamubase/ui.css", "/theme.css", "/assets/app.css", "/site.css"]);
  assert.match(page, /<body class="kb">/);
  assert.equal((await client(lms, base)("/_kamubase/ui.css")).status, 200);
  lms.close();
});
