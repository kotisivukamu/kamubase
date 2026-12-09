// The front door every instance answers at /: the audience's sign-in by
// emailed link (never the superadmins', which is /_/), the site settings, and
// the rate-limit IP rule.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { test } from "node:test";
import { createLms } from "./blueprint-apps.ts";
import { createTalk } from "./blueprint-apps.ts";
import { loadConfig } from "../packages/kamubase/dist/config.js";
import { clientIp, type Config, createApp, type EmailMessage, loadSite } from "../packages/kamubase/dist/index.js";

const HOST = "talk.example.fi";
const BASE = `https://${HOST}`;
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";
const HTML = { accept: "text/html" };

function config(extra: Partial<Config> = {}): Config {
  return {
    dataDir: mkdtempSync(join(tmpdir(), "kamubase-door-")),
    port: 0,
    baseUrl: BASE,
    authSecret: "",
    trustedOrigins: [SITE],
    instanceId: "",
    ownerEmails: [OWNER],
    ...extra,
  };
}

const cookiesOf = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

/** Calls an app as a browser on the instance's own origin would. */
function client(app: { fetch(r: Request): Response | Promise<Response> }, base = BASE) {
  const host = new URL(base).host;
  return async (path: string, init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {}) => {
    const res = await app.fetch(
      new Request(`${base}${path}`, {
        method: init.method ?? (init.body === undefined ? "GET" : "POST"),
        headers: {
          host,
          origin: base,
          cookie: init.cookie ?? "",
          ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
          ...init.headers,
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      }),
    );
    return res;
  };
}

async function talkSetup(env: Record<string, string> = {}, extra: Partial<Config> = {}) {
  const mail: EmailMessage[] = [];
  const talk = await createTalk({ config: config(extra), env, sendEmail: async (m) => void mail.push(m) });
  const call = client(talk, extra.baseUrl ?? BASE);
  /** Asks for a link the way the front door's script does, opens it, returns the session cookie. */
  const signInByLink = async (email: string) => {
    const before = mail.length;
    const ask = await call("/auth/sign-in/magic-link", { body: { email, callbackURL: "/", errorCallbackURL: "/" } });
    assert.equal(ask.status, 200, await ask.text());
    assert.equal(mail.length, before + 1);
    const link = new URL(/^(https?:\/\/\S+)$/m.exec(mail.at(-1)!.text)![1]!);
    assert.equal(link.origin, new URL(extra.baseUrl ?? BASE).origin);
    const verify = await call(link.pathname + link.search);
    assert.equal(verify.status, 302);
    assert.equal(verify.headers.get("location"), `${extra.baseUrl ?? BASE}/`);
    return { cookie: cookiesOf(verify), setCookie: verify.headers.getSetCookie() };
  };
  const signUp = async (email: string, password = "correct horse battery") => {
    assert.equal((await call("/auth/sign-up/email", { body: { email, password, name: "Someone" } })).status, 200);
    // A sign-up signs no one in; the client signs in next.
    const res = await call("/auth/sign-in/email", { body: { email, password } });
    assert.equal(res.status, 200, await res.clone().text());
    return cookiesOf(res);
  };
  const me = async (cookie: string) => (await (await call("/api/comments/me", { cookie })).json()) as { user: { name: string } | null };
  /** Whether the cookie opens the moderators' API. */
  const isStaff = async (cookie: string) => (await call("/api/pending", { cookie })).status === 200;
  return { talk, call, mail, signInByLink, signUp, me, isStaff };
}

// ---------- The page ----------

test("/ answers 200 with the site's name, intro and a sign-in form under a strict CSP", async () => {
  const { talk, call } = await talkSetup({
    KAMUBASE_SITE_NAME: "Kylätalon <kommentit>",
    KAMUBASE_SITE_INTRO: "Kommentit blogiin.\n\nToinen kappale.",
    KAMUBASE_SITE_LOGO_URL: "https://cdn.example.fi/logo.svg",
    KAMUBASE_SITE_LANG: "en",
    KAMUBASE_SITE_ACCENT: "#F0c020",
  });
  const res = await call("/", { headers: HTML });
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type")!, /^text\/html/);
  const csp = res.headers.get("content-security-policy")!;
  // Scripts from the instance only; the one inline thing allowed is a speculation rule (JSON naming URLs to prefetch).
  assert.match(csp, /script-src 'self' 'inline-speculation-rules';/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /style-src 'self';/);
  assert.match(csp, /img-src 'self' https:\/\/cdn\.example\.fi;/);
  assert.match(csp, /frame-ancestors 'none'/);
  const html = await res.text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>Kylätalon &lt;kommentit&gt;<\/title>/);
  assert.match(html, /<h1>Kylätalon &lt;kommentit&gt;<\/h1>/);
  assert.match(html, /<p>Kommentit blogiin\.<\/p>\n<p>Toinen kappale\.<\/p>/);
  assert.match(html, /src="https:\/\/cdn\.example\.fi\/logo\.svg"/);
  assert.match(html, />Continue</);
  assert.match(html, /data-kb="code"[\s\S]*autocomplete="one-time-code"/);
  // The door signs in by code or link only (the widget keeps passwords), after the terms.
  assert.doesNotMatch(html, /data-kb="password"/);
  assert.match(html, /id="kb-signin">Sign in or create an account<\/h2>/);
  // Before the address is given: what is sent and where the privacy policy is (information, no checkbox).
  assert.doesNotMatch(html, /name="consent"/);
  assert.match(html, /<p class="kb-door-notice">We send a sign-in code to this address\. Read in the <a href="\/privacy"[^>]*>privacy policy<\/a> how we handle the information you give\.<\/p>/);
  assert.match(html, /<footer class="kb-door-foot"><a href="\/privacy">Privacy<\/a><a href="\/terms">Terms<\/a><\/footer>/);
  assert.match(html, /href="https:\/\/github\.com\/kotisivukamu\/kamubase"/);
  // Nothing inline: no style attribute, no inline script.
  assert.doesNotMatch(html, /style=|<script>|<script(?![^>]*\bsrc=)[^>]*>/);
  // The stylesheets in order, the customer's last.
  const links = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(links, ["/_kamubase/ui.css", "/_kamubase/theme.css", "/site.css"]);
  assert.match(await (await call("/_kamubase/theme.css")).text(), /--primary: #F0c020;\n  --primary-foreground: #111111;/);
  for (const file of ["ui.css", "ui.js", "basecoat.js", "theme-mode.js", "front.js", "basecoat-chevron-down.svg"]) assert.equal((await call(`/_kamubase/${file}`)).status, 200, file);
  // The design system's CSS goes gzipped where accepted, the same bytes unpacked.
  const plain = await call("/_kamubase/ui.css");
  const packed = await call("/_kamubase/ui.css", { headers: { "accept-encoding": "gzip, br" } });
  assert.equal(packed.headers.get("content-encoding"), "gzip");
  assert.match(packed.headers.get("vary")!, /accept-encoding/);
  const bytes = new Uint8Array(await packed.arrayBuffer());
  const unpacked = gunzipSync(bytes).toString("utf8");
  assert.equal(unpacked, await plain.text());
  assert.ok(bytes.length * 5 < unpacked.length, `${bytes.length} of ${unpacked.length}`);
  assert.equal((await call("/_kamubase/nope.js")).status, 404);
  const site = await call("/site.css");
  assert.equal(site.status, 200);
  assert.equal(await site.text(), "");
  talk.close();
});

test("/ on the course app is its own page shell, named by the same site settings", async () => {
  const lms = await createLms({ config: config(), env: { KAMUBASE_SITE_NAME: "Leipomokoulu" }, sendEmail: async () => {} });
  const res = await client(lms)("/", { headers: HTML });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /<title>Leipomokoulu<\/title>/);
  assert.match(html, /<link rel="stylesheet" href="\/site\.css">/);
  assert.equal(lms.site.name, "Leipomokoulu");
  lms.close();
});

test("a failed link lands on / with a notice", async () => {
  const { talk, call } = await talkSetup();
  const html = await (await call("/?error=INVALID_TOKEN")).text();
  assert.match(html, /Kirjautumislinkki ei ole voimassa/);
  assert.doesNotMatch(await (await call("/")).text(), /ei ole voimassa/);
  talk.close();
});

test("site settings: the hostname by default, validated, one set for every app", () => {
  const site = loadSite({}, "https://talk.example.com");
  assert.deepEqual(site, { name: "talk.example.com", intro: "", logoUrl: null, lang: "fi", langs: ["fi", "en"], accent: "#1f3a5f", iconUrl: null, operator: "", privacyUrl: null, termsUrl: null });
  assert.equal(loadSite({}, BASE, { name: "Kurssit" }).name, "Kurssit");
  assert.equal(loadSite({ KAMUBASE_SITE_NAME: "Oma" }, BASE, { name: "Kurssit" }).name, "Oma");
  assert.equal(loadSite({ KAMUBASE_SITE_LANG: "sv" }, BASE).lang, "sv");
  // The languages: fi and en by default, the default language added when it is another; a given list must hold the default.
  assert.deepEqual(loadSite({ KAMUBASE_SITE_LANG: "sv" }, BASE).langs, ["fi", "en", "sv"]);
  assert.deepEqual(loadSite({ KAMUBASE_SITE_LANGS: "en, sv,fi", KAMUBASE_SITE_LANG: "en" }, BASE).langs, ["en", "sv", "fi"]);
  assert.deepEqual(loadSite({ KAMUBASE_SITE_LANGS: "fi" }, BASE).langs, ["fi"]);
  assert.throws(() => loadSite({ KAMUBASE_SITE_LANGS: "fi,de" }, BASE), /KAMUBASE_SITE_LANGS: de is not a language/);
  assert.throws(() => loadSite({ KAMUBASE_SITE_LANGS: "en,sv" }, BASE), /KAMUBASE_SITE_LANG fi must be one of KAMUBASE_SITE_LANGS/);
  assert.throws(() => loadSite({ KAMUBASE_SITE_LANG: "de" }, BASE), /KAMUBASE_SITE_LANG must be fi, en or sv/);
  assert.throws(() => loadSite({ KAMUBASE_SITE_ACCENT: "red" }, BASE), /KAMUBASE_SITE_ACCENT/);
  assert.throws(() => loadSite({ KAMUBASE_SITE_LOGO_URL: "http://example.fi/l.png" }, BASE), /KAMUBASE_SITE_LOGO_URL/);
  assert.throws(() => loadSite({ KAMUBASE_SITE_NAME: "x".repeat(81) }, BASE), /KAMUBASE_SITE_NAME/);
});

// ---------- Overrides ----------

test("a customer's route for / and /site.css wins over the defaults, on both apps", async () => {
  const { talk, call } = await talkSetup();
  // What a customer repo's routes.ts does, after the app is made.
  talk.routes.get("/", (c) => c.html("<h1>Oma etusivu</h1>"));
  talk.routes.get("/site.css", (c) => c.body(":root { --primary: #8a2be2; }", 200, { "content-type": "text/css" }));
  assert.equal(await (await call("/")).text(), "<h1>Oma etusivu</h1>");
  assert.match(await (await call("/site.css")).text(), /#8a2be2/);
  // The library's own paths are not replaceable.
  assert.equal((await call("/healthz")).status, 200);
  talk.close();

  const lms = await createLms({ config: config(), env: {}, sendEmail: async () => {} });
  lms.routes.get("/", (c) => c.html("<h1>Kurssit alkavat</h1>"));
  const lcall = client(lms);
  assert.equal(await (await lcall("/", { headers: HTML })).text(), "<h1>Kurssit alkavat</h1>");
  // The LMS's other pages stay.
  assert.match(await (await lcall("/courses/leivonta", { headers: HTML })).text(), /<div id="app"><\/div>/);
  lms.close();
});

// ---------- The owner's address on the front door ----------

test("the owner's address on the front door is an ordinary commenter; a stranger's sign-up with it gains nothing from the owner's link", async () => {
  const { talk, call, signInByLink, signUp, me, isStaff } = await talkSetup();
  // A stranger signs up first with the owner's address.
  const stranger = await signUp(OWNER, "strangers password");
  assert.equal(await isStaff(stranger), false);
  const strangerDoor = await (await call("/", { cookie: stranger })).text();
  // A first sign-in: the door asks for the terms before anything else.
  assert.match(strangerDoor, /kb-terms[\s\S]*omistaja@example\.fi[\s\S]*name="accept" required/);
  assert.doesNotMatch(strangerDoor, /Moderointi/);

  // The owner opens a front-door link from that mailbox: proven, and still only a commenter.
  const { cookie } = await signInByLink(OWNER);
  assert.equal(await isStaff(cookie), false);
  const door = await (await call("/", { cookie })).text();
  assert.doesNotMatch(door, /Moderointi|kb-place/);
  // The door does not link to the control plane, a separate sign-in.
  assert.doesNotMatch(door, /href="\/_\/"/);

  // The proof did not carry over to the stranger: their session and their
  // password are gone (Better Auth drops unproven access on a link sign-in).
  assert.equal((await me(stranger)).user, null);
  const pw = await call("/auth/sign-in/email", { body: { email: OWNER, password: "strangers password" } });
  assert.notEqual(pw.status, 200);

  // A link sign-up gets a name for the comment list.
  const other = await signInByLink("muu@example.fi");
  assert.equal((await me(other.cookie)).user!.name, "muu");
  talk.close();
});

// ---------- https, __Host- cookies, password after a link ----------

test("over https the link sign-in sets __Host- cookies that sign the browser in; a password can follow", async () => {
  const { talk, call, signInByLink, me, isStaff } = await talkSetup({}, { baseUrl: BASE });
  const { cookie, setCookie } = await signInByLink(OWNER);
  assert.ok(setCookie.length > 0);
  for (const c of setCookie) {
    assert.match(c, /^__Host-kamubase\./, c);
    assert.match(c, /;\s*Secure/i, c);
    assert.match(c, /;\s*Path=\//i, c);
    assert.doesNotMatch(c, /;\s*Domain=/i, c);
  }
  assert.match(cookie, /__Host-kamubase\.session_token=/);
  assert.match(await (await call("/", { cookie })).text(), /kb-terms/);
  // Accepted once (recorded with the terms' version), the door is the person's card.
  assert.equal((await call("/auth-terms/accept", { cookie, body: { accept: false } })).status, 400);
  assert.equal((await call("/auth-terms/accept", { body: { accept: true } })).status, 401);
  assert.equal((await call("/auth-terms/accept", { cookie, body: { accept: true } })).status, 200);
  const door = await (await call("/", { cookie })).text();
  assert.match(door, /kb-profile-email">omistaja@example\.fi</);
  assert.doesNotMatch(door, /kb-terms/);

  assert.equal((await call("/auth-password/set", { body: { password: "x" }, cookie })).status, 400);
  assert.equal((await call("/auth-password/set", { body: { password: "owners own password" } })).status, 401);
  assert.equal((await call("/auth-password/set", { body: { password: "owners own password" }, cookie })).status, 200);
  assert.equal((await call("/auth-password/set", { body: { password: "another password" }, cookie })).status, 400);

  const pw = await call("/auth/sign-in/email", { body: { email: OWNER, password: "owners own password" } });
  assert.equal(pw.status, 200);
  assert.ok((await me(cookiesOf(pw))).user);
  assert.equal(await isStaff(cookiesOf(pw)), false);

  // A cookie under a name a sibling subdomain could plant is not a session.
  const planted = cookie.replaceAll("__Host-kamubase.", "__Secure-better-auth.");
  assert.equal(((await (await call("/api/comments/me", { cookie: planted })).json()) as any).user, null);
  talk.close();
});

test("an app without passwords offers none, and the link email is in the site's language", async () => {
  const mail: EmailMessage[] = [];
  const app = await createApp({
    config: config(),
    env: { KAMUBASE_SITE_LANG: "sv", KAMUBASE_SITE_NAME: "Bageriet" },
    sendEmail: async (m) => void mail.push(m),
    auth: { emailAndPassword: { enabled: false } },
  });
  const call = client(app);
  const html = await (await call("/")).text();
  assert.match(html, />Fortsätt</);
  assert.doesNotMatch(html, /data-kb="password"|Logga in med lösenord/);
  assert.equal((await call("/auth/sign-in/magic-link", { body: { email: "a@example.fi", callbackURL: "/" } })).status, 200);
  assert.match(mail[0]!.subject, /^Inloggningskod \d{6}: Bageriet$/);
  assert.match(mail[0]!.text, /^ {4}\d{6}$/m);
  assert.match(mail[0]!.text, /^https:\/\/talk\.example\.fi\/auth\/magic-link\/verify\?token=/m);
  assert.doesNotMatch(mail[0]!.text + mail[0]!.subject, /[!–—]/);
  assert.equal((await call("/auth-password/set", { body: { password: "whatever whatever" } })).status, 404);
  app.close();
});

// ---------- Rate limiting sees the visitor ----------

test("client IP: the proxy's one header (Fly-Client-IP on Fly, or KAMUBASE_CLIENT_IP_HEADER), else the TCP peer; never a chain", () => {
  const headers = new Headers({ "fly-client-ip": "203.0.113.7", "x-forwarded-for": "198.51.100.1" });
  assert.equal(clientIp(headers, "10.0.0.2", "fly-client-ip"), "203.0.113.7");
  // Without the header (a request that did not come through the proxy), or with something that is not one address: the peer.
  assert.equal(clientIp(new Headers(), "10.0.0.2", "fly-client-ip"), "10.0.0.2");
  assert.equal(clientIp(new Headers({ "fly-client-ip": "203.0.113.7, 198.51.100.1" }), "10.0.0.2", "fly-client-ip"), "10.0.0.2");
  assert.equal(clientIp(headers, "192.0.2.9", undefined), "192.0.2.9");
  assert.equal(clientIp(headers, undefined, undefined), undefined);
  assert.equal(loadConfig({ FLY_APP_NAME: "kamutalk-x" }).clientIpHeader, "fly-client-ip");
  assert.equal(loadConfig({}).clientIpHeader, undefined);
  assert.equal(loadConfig({ KAMUBASE_CLIENT_IP_HEADER: "CF-Connecting-IP" }).clientIpHeader, "cf-connecting-ip");
  assert.equal(loadConfig({ FLY_APP_NAME: "x", KAMUBASE_CLIENT_IP_HEADER: "none" }).clientIpHeader, undefined);
  assert.throws(() => loadConfig({ KAMUBASE_CLIENT_IP_HEADER: "X-Forwarded-For" }), /chain/);
});

test("rate limiting keeps a bucket per visitor behind Fly's proxy, and ignores forged headers elsewhere", async () => {
  const tryPassword = (call: ReturnType<typeof client>, headers: Record<string, string>) =>
    call("/auth/sign-in/email", { body: { email: `nobody${Math.random()}@example.fi`, password: "wrong wrong wrong" }, headers });
  // 3 password sign-ins per client here (the library's "password sign-in" limit, made tighter for the test).
  const limits = { "password sign-in": { max: 3 } };
  const onFly = await createApp({ config: config({ clientIpHeader: "fly-client-ip", limits }), env: {} });
  const fly = client(onFly);
  for (let i = 0; i < 3; i++) assert.notEqual((await tryPassword(fly, { "fly-client-ip": "203.0.113.1" })).status, 429);
  assert.equal((await tryPassword(fly, { "fly-client-ip": "203.0.113.1" })).status, 429);
  // Another visitor is not blocked by the first one.
  assert.notEqual((await tryPassword(fly, { "fly-client-ip": "203.0.113.2" })).status, 429);
  // The library's own header cannot be forged past the proxy's.
  assert.equal((await tryPassword(fly, { "fly-client-ip": "203.0.113.1", "x-kamubase-client-ip": "198.51.100.50" })).status, 429);
  onFly.close();

  // Off Fly, the request here has no TCP peer, so all share one bucket:
  // headers the client made up do not buy a fresh one.
  const offFly = await createApp({ config: config({ limits }), env: {} });
  const off = client(offFly);
  for (let i = 0; i < 3; i++) await tryPassword(off, { "fly-client-ip": `198.51.100.${10 + i}` });
  for (const forged of [{ "fly-client-ip": "198.51.100.99" }, { "x-forwarded-for": "198.51.100.98" }, { "x-kamubase-client-ip": "198.51.100.97" }]) {
    assert.equal((await tryPassword(off, forged)).status, 429, JSON.stringify(forged));
  }
  offFly.close();
});

test("the base template's routes serve its own /site.css over the default, with a blueprint mounted too", async () => {
  const { addRoutes } = await import("../templates/base/src/routes.ts");
  const talk = await createTalk({ config: config(), env: {} });
  await addRoutes(talk);
  const css = await (await client(talk)("/site.css")).text();
  assert.match(css, /tailwindcss v4/, "the template's Tailwind build");
  assert.equal((await client(talk)("/")).status, 200);
  talk.close();
  const lms = await createLms({ config: config(), env: {}, sendEmail: async () => {} });
  await addRoutes(lms);
  assert.match(await (await client(lms)("/site.css")).text(), /tailwindcss v4/);
  lms.close();
});

test("privacy and terms: the defaults say they are defaults until the operator is named; a site's own pages take over", async () => {
  const mail: unknown[] = [];
  const plain = await createApp({ config: config(), env: { KAMUBASE_SITE_NAME: "Kahvila" }, sendEmail: async (m) => void mail.push(m) });
  const call = client(plain);
  const privacy = await (await call("/privacy")).text();
  assert.match(privacy, /<h1>Tietosuoja<\/h1>/);
  assert.match(privacy, /Tämä on palvelun oletusteksti\./);
  assert.match(privacy, /Palvelun Kahvila ylläpitäjä/);
  assert.match(await (await call("/terms")).text(), /<h1>Käyttöehdot<\/h1>/);
  plain.close();
  const own = await createApp({
    config: config(),
    env: { KAMUBASE_SITE_OPERATOR: "Kahvila Oy, info@kahvila.example", KAMUBASE_PRIVACY_URL: "https://kahvila.example/tietosuoja" },
    sendEmail: async (m) => void mail.push(m),
  });
  const call2 = client(own);
  const redirect = await call2("/privacy");
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get("location"), "https://kahvila.example/tietosuoja");
  const terms = await (await call2("/terms")).text();
  assert.match(terms, /Palvelun tarjoaa Kahvila Oy, info@kahvila\.example\./);
  assert.doesNotMatch(terms, /oletusteksti/);
  assert.match(await (await call2("/")).text(), /<a href="https:\/\/kahvila\.example\/tietosuoja" target="_blank" rel="noopener">Tietosuoja<\/a>/);
  assert.throws(() => loadSite({ KAMUBASE_TERMS_URL: "http://x.example/terms" }, BASE), /KAMUBASE_TERMS_URL must be an https URL/);
  own.close();
});
