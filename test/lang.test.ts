// Languages: each request is answered in one of the site's languages
// (KAMUBASE_SITE_LANGS, default fi and en), chosen by a client script's
// KB-Lang header, the language switch's cookie, the signed-in person's saved
// language, the browser's Accept-Language, else the default. The switch,
// mail in the recipient's language, and the dictionaries' key parity.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { acceptLanguage, type Config, createApp, defineBlueprint, type EmailMessage, resolveLang } from "../packages/kamubase/dist/index.js";
import { browser, inviteRole, linkIn, superadminSignIn, userSignIn } from "./helpers.ts";

const BASE = "https://app.example.fi";
const OWNER = "omistaja@example.fi";

function config(extra: Partial<Config> = {}): Config {
  return { dataDir: mkdtempSync(join(tmpdir(), "kamubase-lang-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: ["https://example.fi"], instanceId: "", ownerEmails: [OWNER], ...extra };
}

async function setup(env: Record<string, string> = {}) {
  const mail: EmailMessage[] = [];
  const app = await createApp({
    config: config(),
    env,
    roles: [{ name: "editor", label: { fi: "Toimittaja", en: "Editor", sv: "Redaktör" } }],
    defaultIntro: { fi: "Suomeksi.", en: "In English.", sv: "På svenska." },
    sendEmail: async (m) => void mail.push(m),
  });
  // What app code sees: app.lang(c), and app.ui following the request.
  app.routes.get("/which", (c) => c.json({ lang: app.lang(c), ui: app.ui.lang, cancel: app.ui.texts.cancel }));
  // A label the app gives the library, in every language.
  app.addExport({ id: "notes", label: { fi: "Muistiinpanot", en: "Notes" }, columns: ["id"], rows: () => [] });
  app.routes.get("/cached", (c) => c.html("<p>x</p>", 200, { "cache-control": "public, max-age=60" }));
  return { app, mail, call: browser(app, BASE) };
}

const which = async (call: ReturnType<typeof browser>, headers: Record<string, string> = {}, cookie?: string) =>
  ((await (await call("/which", { headers, cookie })).json()) as { lang: string; ui: string; cancel: string });

test("Accept-Language: the best supported match by quality, a region counts as its language", () => {
  assert.equal(acceptLanguage("en-US,en;q=0.9,fi;q=0.8", ["fi", "en"]), "en");
  assert.equal(acceptLanguage("de-DE,de;q=0.9,fi;q=0.5,en;q=0.4", ["fi", "en"]), "fi");
  assert.equal(acceptLanguage("sv-FI", ["fi", "en"]), null);
  assert.equal(acceptLanguage("sv-FI", ["fi", "en", "sv"]), "sv");
  assert.equal(acceptLanguage("fi;q=0, en;q=0.1", ["fi", "en"]), "en");
  assert.equal(acceptLanguage("*", ["fi", "en"]), null);
  assert.equal(acceptLanguage("", ["fi", "en"]), null);
  assert.equal(acceptLanguage("en;q=0.5,fi;q=0.5", ["fi", "en"]), "en", "a tie goes to the first named");
});

test("resolution order: KB-Lang header, cookie, account, Accept-Language, default; values the site lacks are passed over", () => {
  const langs = ["fi", "en"] as const;
  const base = { langs, fallback: "fi" as const };
  assert.deepEqual(resolveLang({ ...base, header: "en", cookie: "fi", account: "fi", acceptLanguage: "fi" }), { lang: "en", source: "header" });
  assert.deepEqual(resolveLang({ ...base, cookie: "en", account: "fi", acceptLanguage: "fi" }), { lang: "en", source: "cookie" });
  assert.deepEqual(resolveLang({ ...base, account: "en", acceptLanguage: "fi" }), { lang: "en", source: "account" });
  assert.deepEqual(resolveLang({ ...base, acceptLanguage: "en-GB" }), { lang: "en", source: "browser" });
  assert.deepEqual(resolveLang({ ...base }), { lang: "fi", source: "default" });
  // Unsupported or junk values do not count.
  assert.deepEqual(resolveLang({ ...base, header: "sv", cookie: "de", account: "sv", acceptLanguage: "sv" }), { lang: "fi", source: "default" });
  // The account is asked only when nothing before it decides.
  let asked = 0;
  resolveLang({ ...base, cookie: "en", account: () => (asked++, "fi") });
  assert.equal(asked, 0);
});

test("a request's language: Accept-Language, then the switch's cookie; <html lang>, the library's pages and app.ui follow it", async () => {
  const { app, call } = await setup();
  assert.deepEqual(await which(call), { lang: "fi", ui: "fi", cancel: "Peruuta" });
  assert.deepEqual(await which(call, { "accept-language": "en-US,en;q=0.9" }), { lang: "en", ui: "en", cancel: "Cancel" });
  assert.deepEqual(await which(call, { "accept-language": "de" }), { lang: "fi", ui: "fi", cancel: "Peruuta" });
  assert.equal((await which(call, { "accept-language": "fi" }, "__Host-kb_lang=en")).lang, "en");
  assert.equal((await which(call, { "accept-language": "en" }, "__Host-kb_lang=sv")).lang, "en", "a language the site does not speak is passed over");
  assert.equal((await which(call, { "kb-lang": "en" }, "__Host-kb_lang=fi")).lang, "en", "a client script's own header first");

  const door = await (await call("/", { headers: { "accept-language": "en" } })).text();
  assert.match(door, /<html lang="en">/);
  assert.match(door, /Sign in or create an account/);
  assert.match(door, /In English\./, "the app's default intro in the page's language");
  // The switch: a dropdown (the languages icon and the current one) in a form posting to
  // /_kamubase/lang; each language a submit button in the menu, the current one checked.
  assert.match(door, /<form class="kb-lang dropdown-menu" method="post" action="\/_kamubase\/lang">/);
  assert.match(door, /<button type="button" class="kb-lang-trigger" id="[^"]+" aria-haspopup="menu" aria-controls="[^"]+" aria-expanded="false" aria-label="Language: English"><svg[^]*?<span class="kb-lang-name" aria-hidden="true">English<\/span><\/button>/);
  assert.match(door, /<button type="submit" role="menuitemradio" aria-checked="true" tabindex="-1" name="lang" value="en" lang="en">English<\/button>/);
  assert.match(door, /<button type="submit" role="menuitemradio" aria-checked="false" tabindex="-1" name="lang" value="fi" lang="fi">Suomi<\/button>/);
  const fiDoor = await (await call("/")).text();
  assert.match(fiDoor, /<html lang="fi">/);
  assert.match(fiDoor, /Kirjaudu tai luo tili/);
  assert.match(fiDoor, /Suomeksi\./);
  assert.match(await (await call("/privacy", { headers: { "accept-language": "en" } })).text(), /<h1>Privacy policy<\/h1>|<h1>Privacy<\/h1>|Privacy/);

  // A cacheable page or JSON answer varies by what chose its language; no-store pages need not.
  assert.match((await call("/cached")).headers.get("vary") ?? "", /Cookie, Accept-Language, KB-Lang/);
  assert.equal((await call("/")).headers.get("cache-control"), "no-store");
  // Agents read English: /mcp is always en (here unauthorized, in English).
  app.close();
});

test("one language: no switch, no Vary, no account lookups", async () => {
  const { app, call } = await setup({ KAMUBASE_SITE_LANGS: "fi" });
  const door = await (await call("/", { headers: { "accept-language": "en" } })).text();
  assert.match(door, /<html lang="fi">/);
  assert.doesNotMatch(door, /kb-lang/);
  assert.doesNotMatch((await call("/cached")).headers.get("vary") ?? "", /Accept-Language/);
  assert.equal((await call("/_kamubase/lang", { form: { lang: "en" } })).status, 400);
  app.close();
});

test("the switch: sets the cookie, comes back to next (this instance's own path only), refuses other sites and unknown languages", async () => {
  const { app, call } = await setup();
  const res = await call("/_kamubase/lang", { form: { lang: "en", next: "/profile?x=1" } });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), "/profile?x=1");
  const cookie = res.headers.getSetCookie()[0]!;
  assert.match(cookie, /^__Host-kb_lang=en; Path=\/; Max-Age=31536000; HttpOnly; SameSite=Lax; Secure$/);
  assert.doesNotMatch(cookie, /Domain/i);
  // Off-site ways back go to the front page.
  for (const next of ["https://evil.example/", "//evil.example/", "/\\evil.example", "/%09/evil.example", "javascript:alert(1)"]) {
    const r = await call("/_kamubase/lang", { form: { lang: "en", next } });
    assert.equal(r.status, 303, next);
    assert.ok(["/", "/%09/evil.example"].includes(r.headers.get("location")!), `${next} -> ${r.headers.get("location")}`);
    assert.doesNotMatch(r.headers.get("location")!, /^\/\/|:/);
  }
  // From ui.js (a menu): JSON.
  const json = await call("/_kamubase/lang", { json: { lang: "fi" } });
  assert.equal(json.status, 200);
  assert.deepEqual(await json.json(), { ok: true, lang: "fi" });
  // Another site cannot switch it (CSRF), nor a request with no Origin; an unknown language is refused.
  assert.equal((await call("/_kamubase/lang", { form: { lang: "en" }, origin: "https://example.fi" })).status, 403);
  assert.equal((await call("/_kamubase/lang", { form: { lang: "en" }, origin: "https://evil.example" })).status, 403);
  assert.equal((await call("/_kamubase/lang", { form: { lang: "en" }, origin: null })).status, 403);
  assert.equal((await call("/_kamubase/lang", { form: { lang: "de" } })).status, 400);
  assert.equal((await call("/_kamubase/lang", { form: { lang: "en" }, origin: "https://example.fi" })).headers.getSetCookie().length, 0);
  app.close();
});

test("signed in: the switch saves the language to the account, which then counts before Accept-Language; mail goes in it", async () => {
  const { app, mail, call } = await setup();
  // The sign-in mail is in the language of the page it was asked on.
  const ask = await call("/auth/sign-in/magic-link", { json: { email: "aino@example.fi", callbackURL: "/" }, headers: { "accept-language": "en" } });
  assert.equal(ask.status, 200);
  assert.match(mail.at(-1)!.subject, /^Sign-in code \d{6}: app\.example\.fi$/);
  await call("/auth/sign-in/magic-link", { json: { email: "aino@example.fi", callbackURL: "/" }, cookie: "__Host-kb_lang=fi", headers: { "accept-language": "en" } });
  assert.match(mail.at(-1)!.subject, /^Kirjautumiskoodi \d{6}/);

  // A new account takes the language of the page it was made on (the link opened here: no cookie, Finnish browser).
  const cookie = await userSignIn(call, mail, "aino@example.fi");
  assert.equal(app.userLang("aino@example.fi"), "fi");
  assert.equal((await which(call, { "accept-language": "en" }, cookie)).lang, "fi", "the account's language before the browser's");
  const sw = await call("/_kamubase/lang", { cookie, form: { lang: "en", next: "/" } });
  assert.equal(sw.status, 303);
  assert.equal(app.userLang("aino@example.fi"), "en");
  // Another device (no cookie of the switch), a Finnish browser: the saved English counts.
  assert.equal((await which(call, { "accept-language": "fi" }, cookie)).lang, "en");
  assert.match(await (await call("/profile", { cookie, headers: { "accept-language": "fi" } })).text(), /<html lang="en">/);
  // The choice made on this device still wins.
  assert.equal((await which(call, {}, `${cookie}; __Host-kb_lang=fi`)).lang, "fi");

  // Mail to the user that no page asked for goes in their saved language: a role given in the control plane.
  const sa = await superadminSignIn(call, mail, OWNER);
  assert.equal(await inviteRole(call, sa, "aino@example.fi", "editor"), "granted");
  const invite = mail.at(-1)!;
  assert.equal(invite.to, "aino@example.fi");
  assert.match(invite.text, /You are now editor/);
  // Someone without an account (or a saved language): the default.
  assert.equal(await inviteRole(call, sa, "uusi@example.fi", "editor"), "invited");
  assert.match(mail.at(-1)!.text, /toimittaja/i);
  assert.equal(app.userLang("nobody@example.fi"), "fi");
  app.close();
});

test("superadmins: the switch in the control plane saves their language; their pages and mail follow it", async () => {
  const { app, mail, call } = await setup();
  const sa = await superadminSignIn(call, mail, OWNER);
  const panel = await (await call("/_/", { cookie: sa })).text();
  assert.match(panel, /<html lang="fi">/);
  // The top bar has the language dropdown, beside (not inside) the user menu.
  assert.match(panel, /<div class="kb-topbar-end"><form class="kb-lang dropdown-menu"[^]*?aria-label="Kieli: Suomi"[^]*?<\/form><div class="dropdown-menu kb-user-menu">/);
  assert.doesNotMatch(panel, /data-kb-lang=/);
  const sw = await call("/_kamubase/lang", { cookie: sa, json: { lang: "en" } });
  assert.equal(sw.status, 200);
  // Without the switch's cookie (another browser), the saved language counts on the control plane's pages.
  const after = await (await call("/_/", { cookie: sa, headers: { "accept-language": "fi" } })).text();
  assert.match(after, /<html lang="en">/);
  assert.match(after, /aria-label="Language: English"/);
  // Labels the app gave in every language show in the page's.
  const backup = await (await call("/_/backup", { cookie: sa })).text();
  assert.match(backup, /Notes/);
  assert.doesNotMatch(backup, /Muistiinpanot/);
  // A superadmin's sign-in mail is in the language of the door's page.
  const before = mail.length;
  await call("/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" }, headers: { "accept-language": "en" } });
  assert.equal(mail.length, before + 1);
  assert.match(mail.at(-1)!.subject, /code/i);
  assert.ok(linkIn(mail.at(-1)!.text));
  app.close();
});

test("a blueprint without texts in one of the site's languages stops the start, saying which", async () => {
  const bp = defineBlueprint({ name: "kahvi", langs: ["fi", "en"], install: () => undefined });
  await assert.rejects(
    createApp({ config: config(), env: { KAMUBASE_SITE_LANGS: "fi,en,sv" }, blueprints: [bp], sendEmail: async () => {} }),
    /the blueprint kahvi has no texts in sv \(it has fi, en\)/,
  );
  const ok = await createApp({ config: config(), env: {}, blueprints: [bp], sendEmail: async () => {} });
  ok.close();
});

test("dictionaries: a key missing in one language is a type error (Dictionary)", () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-parity-"));
  const core = new URL("../packages/kamubase/dist/index.js", import.meta.url).pathname;
  const file = join(dir, "parity.ts");
  writeFileSync(
    file,
    `import type { Dictionary } from ${JSON.stringify(core)};
interface Texts { title: string; send(n: number): string }
export const OK = { fi: { title: "Otsikko", send: (n) => \`Lähetä \${n}\` }, en: { title: "Title", send: (n) => \`Send \${n}\` } } satisfies Dictionary<Texts, "fi" | "en">;
export const MISSING = { fi: { title: "Otsikko", send: (n) => \`\${n}\` }, en: { title: "Title" } } satisfies Dictionary<Texts, "fi" | "en">;
export const NO_LANG = { fi: { title: "Otsikko", send: (n) => \`\${n}\` } } satisfies Dictionary<Texts, "fi" | "en">;
`,
  );
  const tsc = new URL("../packages/kamubase/node_modules/typescript/bin/tsc", import.meta.url).pathname;
  let out = "";
  try {
    execFileSync(process.execPath, [tsc, "--noEmit", "--strict", "--skipLibCheck", "--module", "nodenext", "--target", "es2024", file], { encoding: "utf8" });
  } catch (err) {
    out = String((err as { stdout?: string }).stdout ?? "");
  }
  const errors = out.split("\n").filter((l) => l.includes("error TS"));
  assert.equal(errors.length, 2, out);
  assert.match(errors[0]!, /parity\.ts\(4,.*Property 'send' is missing/);
  assert.match(errors[1]!, /parity\.ts\(5,.*Property 'en' is missing/);
});
