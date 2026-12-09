// Blueprints mounted together on one app (createApp({ blueprints })): each
// keeps its migrations in a folder of its own name in the ledger, serves its
// routes next to the other's, and two that would take the same name stop
// the start with an error naming both.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { comments } from "../blueprints/comments/src/comments/index.ts";
import { courses } from "../blueprints/courses/src/courses/index.ts";
import { newsletter } from "../blueprints/newsletter/src/newsletter/index.ts";
import { type Blueprint, type Config, createApp, defineBlueprint } from "../packages/kamubase/dist/index.js";
import { browser, type Mail, roleHolder, superadminSignIn, userSignUp } from "./helpers.ts";

const BASE = "https://app.example.fi";
const SITE = "https://example.fi";
const OWNER = "omistaja@example.fi";

const config = (dataDir = mkdtempSync(join(tmpdir(), "kamubase-blueprints-"))): Config => ({
  dataDir,
  port: 0,
  baseUrl: BASE,
  authSecret: "",
  trustedOrigins: [SITE],
  instanceId: "",
  ownerEmails: [OWNER],
});

test("comments and courses on one app: both migrate, both serve their routes and roles, no clash", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-two-"));
  const own = join(dir, "migrations", "app");
  mkdirSync(own, { recursive: true });
  // The app's own table may reference both blueprints' (they are applied first).
  writeFileSync(join(own, "001_course_comments.sql"), "CREATE TABLE course_comments (course_id INTEGER REFERENCES courses(id), comment_id INTEGER REFERENCES comments(id));");
  const mail: Mail[] = [];
  const talk = comments();
  const lms = courses();
  const make = (dataDir: string) => createApp({ config: config(dataDir), env: {}, sendEmail: async (m) => void mail.push(m), blueprints: [talk, lms], migrations: own });
  const dataDir = join(dir, "data");
  const app = await make(dataDir);
  const ledger = () => (app.db.prepare("SELECT name FROM _kamubase_migrations ORDER BY rowid").all() as { name: string }[]).map((r) => r.name);
  assert.deepEqual(ledger(), ["comments/001_comments.sql", "courses/001_courses.sql", "app/001_course_comments.sql"]);
  assert.deepEqual(app.roles.definitions().map((r) => r.name), ["moderator", "teacher"]);
  assert.equal(typeof app.blueprint(talk).notifyModerators, "function");
  assert.equal(typeof app.blueprint(lms).syncOrders, "function");
  assert.throws(() => app.blueprint(comments()), /not mounted on this app/);

  const call = browser(app, BASE);
  // The comments' widget: its script, a commenter's first comment waits.
  assert.equal((await call("/embed.js")).status, 200);
  const anna = await userSignUp(call, "anna@example.fi");
  const posted = await call("/api/comments", { json: { page: "/kurssi", body: "Hyvä kurssi" }, cookie: anna, origin: SITE });
  assert.equal(posted.status, 201, await posted.clone().text());
  assert.equal(((await posted.json()) as { status: string }).status, "pending");
  // The courses' API and pages answer next to them.
  assert.equal((await call("/api/courses")).status, 200);
  assert.equal((await call("/api/site")).status, 200);
  assert.equal((await call("/", { headers: { accept: "text/html" } })).status, 200, "the courses' front page");

  // One person per role; each role opens its own blueprint's work only.
  const sa = await superadminSignIn(call, mail, OWNER);
  const teacher = await roleHolder(call, mail, sa, "ope@example.fi", "teacher");
  const moderator = await roleHolder(call, mail, sa, "moderaattori@example.fi", "moderator");
  const course = await call("/api/teacher/courses", { json: { slug: "kahvi", title: "Kahvi", published: true }, cookie: teacher, origin: BASE });
  assert.equal(course.status, 201, await course.clone().text());
  assert.equal((await call("/api/pending", { cookie: moderator, origin: BASE })).status, 200);
  assert.equal((await call("/api/pending", { cookie: teacher, origin: BASE })).status, 403);
  assert.equal((await call("/api/teacher/courses", { json: { slug: "tee", title: "Tee" }, cookie: moderator, origin: BASE })).status, 403);
  // Both blueprints' tools are the agents'.
  const describe = await call("/_/api/describe", { cookie: sa });
  assert.equal(describe.status, 200);
  app.close();

  // A second start applies nothing again.
  const again = await make(dataDir);
  assert.equal((again.db.prepare("SELECT count(*) AS n FROM _kamubase_migrations").get() as { n: number }).n, 3);
  again.close();
});

/** A blueprint of a test's own, mounted after the comments. */
const copycat = (part: Partial<Blueprint<void>>) => defineBlueprint<void>({ name: "copycat", install: () => {}, ...part });
const withComments = (other: Blueprint<void>) => createApp({ config: config(), env: {}, sendEmail: async () => {}, blueprints: [comments(), other] });

test("two blueprints taking the same name stop the start with an error naming both", async () => {
  await assert.rejects(
    withComments(copycat({ install: (app) => void app.routes.get("/api/comments", (c) => c.json({})) })),
    /blueprint copycat: the blueprints comments and copycat both add the route GET \/api\/comments/,
  );
  await assert.rejects(
    withComments(copycat({ roles: [{ name: "moderator", label: { fi: "Valvoja", en: "Moderator" } }] })),
    /the role moderator is declared by both the blueprint comments and the blueprint copycat/,
  );
  await assert.rejects(
    withComments(copycat({ install: (app) => app.toolArea({ name: "comments", title: { fi: "Kommentit", en: "Comments" } }) })),
    /the blueprint copycat adds the tool area comments, which the blueprint comments already has/,
  );
  await assert.rejects(
    withComments(copycat({ install: (app) => void app.rateLimit({ name: "comment post", by: "client", max: 1, per: 60 }) })),
    /the blueprint copycat adds the rate limit comment post, which the blueprint comments already has/,
  );
  const sql = mkdtempSync(join(tmpdir(), "kamubase-copycat-"));
  writeFileSync(join(sql, "001_comments.sql"), "CREATE TABLE comments (id INTEGER PRIMARY KEY);");
  await assert.rejects(withComments(copycat({ migrations: sql })), /The table comments is created by the migrations of both comments and copycat/);
  // The same blueprint twice, and the app's own folder named like a blueprint.
  await assert.rejects(createApp({ config: config(), env: {}, blueprints: [comments(), comments()] }), /the blueprint comments is mounted twice/);
  const named = join(mkdtempSync(join(tmpdir(), "kamubase-named-")), "comments");
  mkdirSync(named);
  await assert.rejects(createApp({ config: config(), env: {}, blueprints: [comments()], migrations: named }), /Two migration folders are both labelled "comments"/);
  // Jobs: a second job of one name.
  const job = { name: "order-sync", schedule: { every: "15m" }, handler: () => {} } as const;
  await assert.rejects(
    createApp({ config: config(), env: {}, sendEmail: async () => {}, blueprints: [courses(), copycat({ install: (app) => app.cron(job) })] }),
    /the blueprint copycat adds the scheduled job order-sync, which the blueprint courses already has/,
  );
  // Default pages too (all but the front page, below): the courses' sign-in page and another blueprint's.
  await assert.rejects(
    createApp({ config: config(), env: {}, sendEmail: async () => {}, blueprints: [courses(), copycat({ install: (app) => void app.pages.get("/sign-in", (c) => c.text("mine")) })] }),
    /both add the page GET \/sign-in/,
  );
  assert.throws(() => defineBlueprint({ name: "Not A Name", install: () => {} }), /name must be lowercase/);
});

test("courses and the newsletter on one app: both default front pages, the first mounted answers /, a repo route replaces it", async () => {
  const front = async (blueprints: Blueprint[], own?: (app: Awaited<ReturnType<typeof createApp>>) => void) => {
    const app = await createApp({ config: config(), env: {}, sendEmail: async () => {}, blueprints });
    own?.(app);
    const call = browser(app, BASE);
    const page = await call("/", { headers: { accept: "text/html" } });
    assert.equal(page.status, 200);
    const html = await page.text();
    // Both blueprints' own pages answer either way.
    assert.equal((await call("/subscribe", { headers: { accept: "text/html" } })).status, 200, "the newsletter's subscribe page");
    assert.equal((await call("/api/courses")).status, 200, "the courses' API");
    app.close();
    return html;
  };
  assert.match(await front([courses(), newsletter()]), /<div id="app"><\/div>/, "the courses' shell");
  assert.match(await front([newsletter(), courses()]), /news-subscribe/, "the newsletter's front door");
  assert.equal(await front([courses(), newsletter()], (app) => void app.routes.get("/", (c) => c.html("<p>oma</p>"))), "<p>oma</p>");
});
