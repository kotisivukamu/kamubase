// The empty app (templates/base): what the platform's fourth app type
// "base" serves. Its front page in three languages, signed out and in; the
// server as the image runs it.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createApp, html, type SiteLang } from "../packages/kamubase/dist/index.js";
import { addRoutes } from "../templates/base/src/routes.ts";
import { addPublicPages, publicShell } from "../templates/base/src/site/index.ts";
import { browser, type Mail, superadminSignIn, userSignIn } from "./helpers.ts";

const BASE = "https://app.example.fi";
const HTML = { accept: "text/html" };
const template = fileURLToPath(new URL("../templates/base/", import.meta.url));

/** The app as src/server.ts makes it (`own`: with the repo's public pages in src/site/), or with the library's defaults only. */
async function setup(lang: SiteLang, own = true, env: Record<string, string> = {}) {
  const mail: Mail[] = [];
  const app = await createApp({
    appType: "base",
    env: { KAMUBASE_SITE_NAME: "Kahvila", KAMUBASE_SITE_LANG: lang, KAMUBASE_SITE_INTRO: "Kahvilan oma palvelu.", ...env },
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-base-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "" },
    sendEmail: async (m) => void mail.push(m),
    ...(own ? { publicShell } : {}),
  });
  await addRoutes(app);
  if (own) await addPublicPages(app);
  return { app, mail, call: browser(app, BASE) };
}

// The repo's public pages (src/site/) start as a copy of the library's
// defaults: until someone edits them, a page is the same byte for byte,
// but for its script (the repo's own public/site/sign-in.js, not front.js).
test("src/site/ draws the same public pages as the library's defaults, signed out and in, in fi, en and sv", async () => {
  for (const lang of ["fi", "en", "sv"] as const) {
    for (const env of [{}, { KAMUBASE_SITE_LANGS: "fi,en,sv", KAMUBASE_SITE_OPERATOR: "Kahvila Oy" }]) {
      const own = await setup(lang, true, env);
      const lib = await setup(lang, false, env);
      const pages = async (s: typeof own, cookie?: string) => {
        const out: Record<string, string> = {};
        for (const path of ["/", "/sign-in", "/sign-in?next=%2Fadmin", "/?error=x", "/?deleted", "/privacy", "/terms", "/profile", "/profile?error=confirm", "/admin"]) {
          const res = await s.call(path, { cookie, headers: HTML });
          out[path] = `${res.status} ${res.headers.get("location") ?? ""}\n${(await res.text()).replace(/data-kb-csrf="[^"]*"|name="kb-csrf" value="[^"]*"/g, "").replace(/"(f-[a-z]+)-[0-9a-z]+(-hint)?"/g, '"$1$2"').replace('<script src="/site/sign-in.js" defer>', '<script src="/_kamubase/front.js" defer>')}`;
        }
        return out;
      };
      assert.deepEqual(await pages(own), await pages(lib), `signed out, ${lang} ${JSON.stringify(env)}`);
      const ownTerms = await userSignIn(own.call, own.mail, "anna@example.fi", false);
      const libTerms = await userSignIn(lib.call, lib.mail, "anna@example.fi", false);
      assert.deepEqual(await pages(own, ownTerms), await pages(lib, libTerms), `terms pending, ${lang}`);
      for (const [s, cookie] of [[own, ownTerms], [lib, libTerms]] as const) assert.equal((await s.call("/auth-terms/accept", { cookie, json: { accept: true } })).status, 200);
      assert.deepEqual(await pages(own, ownTerms), await pages(lib, libTerms), `signed in, ${lang}`);
      own.app.close();
      lib.app.close();
    }
  }
});

test("the repo's shell draws the public pages, never the control panel's or the agents'", async () => {
  const mail: Mail[] = [];
  const app = await createApp({
    appType: "base",
    env: { KAMUBASE_SITE_NAME: "Kahvila" },
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-base-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "" },
    sendEmail: async (m) => void mail.push(m),
    publicShell: ({ layout, main }) => html`<header class="mine">Nakki ${layout}</header><main id="main">${main}</main>`,
  });
  await addPublicPages(app);
  const call = browser(app, BASE);
  for (const path of ["/", "/sign-in", "/privacy", "/terms"]) assert.match(await (await call(path, { headers: HTML })).text(), /<header class="mine">Nakki (door|page)<\/header>/, path);
  for (const path of ["/_/", "/mcp/sign-in"]) {
    const page = await (await call(path, { headers: HTML })).text();
    assert.doesNotMatch(page, /Nakki/, path);
  }
  app.close();
});

test("the front page (src/site/front.ts): what this is, a sign-in, the signed-in person's card, in fi, en and sv", async () => {
  const words = {
    fi: { next: "Jatka", account: "Oma tili", signOut: "Kirjaudu ulos", signIn: "Kirjaudu" },
    en: { next: "Continue", account: "Your account", signOut: "Sign out", signIn: "Sign in" },
    sv: { next: "Fortsätt", account: "Ditt konto", signOut: "Logga ut", signIn: "Logga in" },
  };
  for (const lang of ["fi", "en", "sv"] as const) {
    const { app, mail, call } = await setup(lang);
    const out = await call("/", { headers: HTML });
    assert.equal(out.status, 200);
    assert.match(out.headers.get("content-security-policy")!, /default-src 'self'/);
    const page = await out.text();
    assert.match(page, new RegExp(`<html lang="${lang}"`));
    assert.match(page, /<h1>Kahvila<\/h1><div class="kb-intro"><p>Kahvilan oma palvelu\.<\/p>/);
    assert.match(page, new RegExp(`data-kb="link"[\\s\\S]*>${words[lang].next}<`));
    assert.doesNotMatch(page, /href="\/_\/"/, "no link to the control panel");
    assert.doesNotMatch(page, /\sstyle=|<script>|\son[a-z]+=/i);
    const cookie = await userSignIn(call, mail, "anna@example.fi");
    const signedIn = await (await call("/", { cookie, headers: HTML })).text();
    assert.match(signedIn, /kb-profile-email">anna@example\.fi</);
    assert.match(signedIn, new RegExp(`href="/profile"[\\s\\S]*${words[lang].account}`));
    assert.match(signedIn, new RegExp(`data-kb="sign-out"[\\s\\S]*${words[lang].signOut}`));
    assert.doesNotMatch(signedIn, /href="\/admin"/, "no role, no admin link");
    // The page layout's header (src/site/shell.ts): a sign-in link signed out, one account menu signed in.
    const header = (page: string) => /<header class="kb-topbar">[\s\S]*?<\/header>/.exec(page)![0];
    const outBar = header(await (await call("/privacy", { headers: HTML })).text());
    assert.match(outBar, new RegExp(`href="/sign-in"[^>]*>(<[^>]+>)*${words[lang].signIn}<`));
    assert.doesNotMatch(outBar, /kb-account-menu/);
    const inBar = header(await (await call("/privacy", { cookie, headers: HTML })).text());
    assert.match(inBar, /class="dropdown-menu kb-account-menu"[\s\S]*kb-account-name">anna<[\s\S]*<strong>anna@example\.fi<\/strong>/);
    assert.match(inBar, new RegExp(`href="/profile"[\\s\\S]*${words[lang].account}[\\s\\S]*data-kb-lang="en"[\\s\\S]*data-kb="sign-out"[\\s\\S]*${words[lang].signOut}`));
    assert.doesNotMatch(inBar, /href="\/admin"|class="kb-lang/, "no role: no admin; the languages are in the menu, no switch of their own");
    // The library's pages stay: the sign-in, the account page, the control panel's door.
    assert.equal((await call("/sign-in", { headers: HTML })).status, 200);
    assert.equal((await call("/profile", { cookie, headers: HTML })).status, 200);
    assert.equal((await call("/_/", { headers: HTML })).status, 200);
    assert.equal((await call("/site.css")).status, 200);
    app.close();
  }
});

test("the control panel's users page says an app without roles has none to give, and where they are defined", async () => {
  const mail: Mail[] = [];
  const app = await createApp({
    appType: "base",
    env: { KAMUBASE_SITE_LANG: "fi" },
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-base-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: ["owner@example.fi"] },
    sendEmail: async (m) => void mail.push(m),
  });
  const call = browser(app, BASE);
  const sa = await superadminSignIn(call, mail, "owner@example.fi");
  const page = await (await call("/_/users", { cookie: sa })).text();
  assert.match(page, /Sovelluksessa ei ole annettavia rooleja/);
  assert.match(page, /createApp\(\{ roles \}\)/);
  assert.doesNotMatch(page, /action="\/_\/users\/invite"/);
  app.close();
});

test("the template is the bare starting point: no migrations, no features", () => {
  assert.deepEqual(readdirSync(join(template, "migrations")), ["app"]);
  assert.deepEqual(readdirSync(join(template, "migrations", "app")), [".gitkeep"]);
  assert.deepEqual(readdirSync(join(template, "src")).sort(), ["routes.ts", "server.ts", "site", "ui"]);
  assert.deepEqual(readdirSync(join(template, "src", "site")).sort(), ["art.ts", "front.ts", "index.ts", "legal.ts", "profile.ts", "shell.ts"]);
  // src/ui: the look (site.css, Tailwind) and the vendored Basecoat, a link to the workspace's one copy.
  assert.deepEqual(readdirSync(join(template, "src", "ui")).sort(), ["basecoat", "site.css"]);
});

test("src/server.ts as the image runs it: appType base, no default intro, /mcp with the library's tools only, no jobs", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-base-boot-"));
  const port = 19000 + Math.floor(Math.random() * 500);
  const base = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["src/server.ts"], {
    cwd: template,
    env: { PATH: process.env.PATH!, PORT: String(port), KAMUBASE_DATA_DIR: dataDir, KAMUBASE_URL: base, KAMUBASE_SITE_LANG: "en" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  let exited = false;
  child.on("exit", () => (exited = true));
  try {
    let healthy = false;
    for (let i = 0; i < 100 && !exited && !healthy; i++) {
      healthy = await fetch(`${base}/healthz`).then((r) => r.ok, () => false);
      if (!healthy) await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(healthy, "answers /healthz");
    const doc = (await (await fetch(`${base}/.well-known/kamubase`)).json()) as Record<string, any>;
    assert.deepEqual(doc.app, { type: "base", name: "localhost", lang: "en", langs: ["fi", "en"] });
    assert.deepEqual(doc.cron.jobs, []);
    const meta = (await (await fetch(`${base}/.well-known/oauth-protected-resource/mcp`)).json()) as Record<string, any>;
    assert.equal(meta.kamubase.app.type, "base");
    assert.deepEqual(meta.kamubase.tools.map((t: { name: string }) => t.name), [
      ...["whoami", "overview", "db_schema", "db_query", "db_insert", "db_update", "db_delete"],
      ...["users_find", "user_get", "user_sessions_end", "user_disable", "user_enable", "user_delete"],
      ...["logs_recent", "usage_daily", "files_list", "files_upload_url", "files_delete", "export_list", "export_rows", "settings_get", "settings_test_mail", "backup_status", "audit_recent"],
    ]);
    // No intro of its own: the door shows the name and the sign-in only.
    const door = await (await fetch(`${base}/`, { headers: HTML })).text();
    assert.match(door, /<h1>localhost<\/h1><\/header>/);
    assert.doesNotMatch(door, /class="kb-intro"/);
  } finally {
    child.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
