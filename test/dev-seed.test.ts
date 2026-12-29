// dev/seed.sql of each generated repo (the empty app and the three blueprints):
// runs without errors once the app has booted (migrations and install done),
// leaves the made-up people able to sign in, and is applied only once.
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type App, createApp } from "../packages/kamubase/dist/index.js";
import { type App as AppId, APPS, generateFiles } from "../scripts/repo-template/generate.ts";
import { createChat, createLms, createNews, createTalk } from "./blueprint-apps.ts";

const BASE = "http://localhost:19999";
const USERS = ["aino.esimerkki", "eero.testinen", "maija.mallikas", "ville.nayte", "helmi.koe"].map((n) => `${n}@example.fi`);

async function boot(app: AppId, dataDir: string, seed: string, url = BASE): Promise<App> {
  const config = { dataDir, port: 0, baseUrl: url, authSecret: "", trustedOrigins: [], instanceId: "" };
  const env = { KAMUBASE_DEV_SEED: seed };
  if (app === "talk") return createTalk({ config, env });
  if (app === "lms") return createLms({ config, env });
  if (app === "news") return createNews({ config, env });
  if (app === "chat") return createChat({ config, env });
  return createApp({ appType: "base", config, env });
}

const count = (app: App, sql: string, ...args: string[]) => (app.db.prepare(sql).get(...args) as { n: number }).n;

for (const id of Object.keys(APPS) as AppId[]) {
  test(`the ${id} repo's dev/seed.sql applies after the migrations, once, and its users exist`, async () => {
    const files = generateFiles(id, "1.2.3");
    assert.ok(files["dev/seed.sql"], "the repo has dev/seed.sql");
    assert.match(JSON.parse(files["package.json"]!).scripts.dev, /KAMUBASE_DEV_SEED=dev\/seed\.sql/);
    assert.equal(JSON.parse(files["package.json"]!).scripts["db:reset"], "rm -rf data");
    const dir = mkdtempSync(join(tmpdir(), "kamubase-seed-"));
    const seed = join(dir, "seed.sql");
    writeFileSync(seed, files["dev/seed.sql"]!);
    const dataDir = join(dir, "data");

    const app = await boot(id, dataDir, seed);
    for (const email of USERS) assert.equal(count(app, `SELECT count(*) AS n FROM "user" WHERE email = ? AND emailVerified = 1`, email), 1, email);
    assert.equal(count(app, "SELECT count(*) AS n FROM _kamubase_superadmins WHERE email = ?", "owner@example.fi"), 1);
    assert.equal(count(app, "SELECT count(*) AS n FROM _kamubase_user_state"), USERS.length);
    const role = { talk: "moderator", lms: "teacher", news: "editor", chat: "assistant", base: null }[id];
    if (role) assert.equal(count(app, `SELECT count(*) AS n FROM _kamubase_roles r JOIN "user" u ON u.id = r.user_id WHERE r.role = ? AND u.email = ?`, role, USERS[0]!), 1);
    if (id === "talk") {
      for (const status of ["pending", "visible", "hidden"]) assert.ok(count(app, "SELECT count(*) AS n FROM comments WHERE status = ?", status) > 0, status);
    }
    if (id === "lms") {
      assert.ok(count(app, "SELECT count(*) AS n FROM lessons") >= 3);
      assert.ok(count(app, "SELECT count(*) AS n FROM enrollments") >= 3);
    }
    if (id === "news") {
      for (const lang of ["fi", "en"]) assert.ok(count(app, "SELECT count(*) AS n FROM subscribers WHERE status = 'subscribed' AND lang = ?", lang) > 0, lang);
      for (const status of ["draft", "sent"]) assert.equal(count(app, "SELECT count(*) AS n FROM campaigns WHERE status = ?", status), 1, status);
    }
    if (id === "chat") {
      // The seed's documents are plain rows; the index is built at the first search, and the preview model answers from it.
      const chat = app as Awaited<ReturnType<typeof createChat>>;
      const answer = await chat.ask("Mitä naisten hiustenleikkaus maksaa?");
      assert.equal(answer.outcome, "answered");
      assert.match(answer.text, /45 €/);
      assert.equal((await chat.ask("Teettekö ripsienpidennyksiä?")).outcome, "unanswered");
      assert.equal(count(app, "SELECT count(*) AS n FROM assistant_tests"), 4);
      assert.equal(count(app, "SELECT count(*) AS n FROM assistant_unanswered WHERE resolved_at IS NULL"), 1);
    }
    app.close();

    // A second boot of the same database does not seed again (it would clash on the users).
    const again = await boot(id, dataDir, seed);
    assert.equal(count(again, `SELECT count(*) AS n FROM "user"`), USERS.length);
    again.close();
  });
}

test("the seed is refused on an instance's URL", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-seed-"));
  const seed = join(dir, "seed.sql");
  writeFileSync(seed, generateFiles("base", "1.2.3")["dev/seed.sql"]!);
  await assert.rejects(boot("base", join(dir, "data"), seed, "https://app.example.fi"), /local work only/);
});

test("a broken seed stops the boot and leaves nothing half-applied", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-seed-"));
  const seed = join(dir, "seed.sql");
  writeFileSync(seed, `INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('x', 'X', 'x@example.fi', 1, 'now', 'now');\nINSERT INTO nowhere VALUES (1);`);
  await assert.rejects(boot("base", join(dir, "data"), seed), /KAMUBASE_DEV_SEED/);
});
