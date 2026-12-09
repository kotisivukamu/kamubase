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
import { createApp, type SiteLang } from "../packages/kamubase/dist/index.js";
import { addRoutes } from "../templates/base/src/routes.ts";
import { browser, type Mail, userSignIn } from "./helpers.ts";

const BASE = "https://app.example.fi";
const HTML = { accept: "text/html" };
const template = fileURLToPath(new URL("../templates/base/", import.meta.url));

async function setup(lang: SiteLang) {
  const mail: Mail[] = [];
  const app = await createApp({
    appType: "base",
    env: { KAMUBASE_SITE_NAME: "Kahvila", KAMUBASE_SITE_LANG: lang, KAMUBASE_SITE_INTRO: "Kahvilan oma palvelu." },
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-base-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "" },
    sendEmail: async (m) => void mail.push(m),
  });
  await addRoutes(app);
  return { app, mail, call: browser(app, BASE) };
}

test("the front page is the library's front door: what this is, a sign-in, the signed-in person's card, in fi, en and sv", async () => {
  const words = {
    fi: { next: "Jatka", account: "Oma tili", signOut: "Kirjaudu ulos" },
    en: { next: "Continue", account: "Your account", signOut: "Sign out" },
    sv: { next: "Fortsätt", account: "Ditt konto", signOut: "Logga ut" },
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
    // The library's pages stay: the sign-in, the account page, the control panel's door.
    assert.equal((await call("/sign-in", { headers: HTML })).status, 200);
    assert.equal((await call("/profile", { cookie, headers: HTML })).status, 200);
    assert.equal((await call("/_/", { headers: HTML })).status, 200);
    assert.equal((await call("/site.css")).status, 200);
    app.close();
  }
});

test("the template is the bare starting point: no migrations, no features", () => {
  assert.deepEqual(readdirSync(join(template, "migrations")), ["app"]);
  assert.deepEqual(readdirSync(join(template, "migrations", "app")), [".gitkeep"]);
  assert.deepEqual(readdirSync(join(template, "src")).sort(), ["routes.ts", "server.ts", "ui"]);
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
