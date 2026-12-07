import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { type Config, createApp, type CreateAppOptions, type Env } from "../packages/kamubase/dist/index.js";

const ORIGIN = "https://site.example";

async function setup(extra: Partial<Config> = {}, options: Partial<CreateAppOptions> = {}, env: Env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-"));
  const migrations = join(dir, "migrations");
  mkdirSync(migrations);
  writeFileSync(
    join(migrations, "001_notes.sql"),
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id), body TEXT NOT NULL);",
  );
  const app = await createApp({
    migrations,
    env,
    config: {
      dataDir: join(dir, "data"),
      port: 0,
      baseUrl: "http://localhost:8080",
      authSecret: "",
      trustedOrigins: [ORIGIN],
      instanceId: "inst-1",
      ...extra,
    },
    ...options,
  });
  app.routes.get("/api/me", async (c) => c.json(await app.requireUser(c)));
  const call = (path: string, init: RequestInit = {}) =>
    app.fetch(new Request(`http://localhost:8080${path}`, { ...init, headers: { host: "localhost:8080", ...(init.headers as Record<string, string>) } }));
  return { app, dir, migrations, call };
}

test("end customer signs up, signs in and is recognised", async () => {
  const { app, call } = await setup();
  assert.equal((await call("/api/me")).status, 401);
  const signUp = await call("/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email: "a@example.com", password: "correct horse battery", name: "A" }),
  });
  assert.equal(signUp.status, 200, await signUp.clone().text());
  // A sign-up signs no one in (the answer is the same for a taken address); the client signs in next.
  assert.equal(signUp.headers.getSetCookie().length, 0);
  const signIn = await call("/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email: "a@example.com", password: "correct horse battery" }),
  });
  assert.equal(signIn.status, 200, await signIn.clone().text());
  const cookie = signIn.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const me = await call("/api/me", { headers: { cookie } });
  assert.equal(me.status, 200);
  assert.equal(((await me.json()) as { email: string }).email, "a@example.com");
  app.close();
});

test("an edited migration stops the boot", async () => {
  const { app, dir, migrations } = await setup();
  const config = app.config;
  app.close();
  writeFileSync(join(migrations, "001_notes.sql"), "CREATE TABLE notes (id INTEGER PRIMARY KEY);");
  await assert.rejects(createApp({ migrations, config }), /changed after it was applied/);
  void dir;
});

test("several migration folders apply in order, keep bare names, and refuse duplicate names", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-"));
  const appDir = join(dir, "app");
  const customerDir = join(dir, "customer");
  mkdirSync(appDir);
  mkdirSync(customerDir);
  writeFileSync(join(appDir, "001_courses.sql"), "CREATE TABLE courses (id INTEGER PRIMARY KEY);");
  // Sorts before the app's file but must run after it: it references courses.
  writeFileSync(join(customerDir, "000_extra.sql"), "CREATE TABLE extra (course_id INTEGER REFERENCES courses(id));");
  const config = {
    dataDir: join(dir, "data"),
    port: 0,
    baseUrl: "http://localhost:8080",
    authSecret: "",
    trustedOrigins: [],
    instanceId: "",
  };
  const app = await createApp({ migrations: [appDir, new URL(`file://${customerDir}/`)], config });
  const rows = app.db.prepare("SELECT name FROM _kamubase_migrations ORDER BY rowid").all() as { name: string }[];
  assert.deepEqual(rows.map((r) => r.name), ["001_courses.sql", "000_extra.sql"]);
  app.close();
  // A second boot applies nothing new.
  const again = await createApp({ migrations: [appDir, customerDir], config });
  again.close();
  writeFileSync(join(customerDir, "001_courses.sql"), "SELECT 1;");
  await assert.rejects(createApp({ migrations: [appDir, customerDir], config }), /001_courses\.sql is in both .*unique across migration folders/);
});

test("CORS answers only the trusted site origin", async () => {
  const { app, call } = await setup();
  const ok = await call("/api/me", { method: "OPTIONS", headers: { origin: ORIGIN, "access-control-request-method": "GET" } });
  assert.equal(ok.headers.get("access-control-allow-origin"), ORIGIN);
  const bad = await call("/api/me", { method: "OPTIONS", headers: { origin: "https://evil.example", "access-control-request-method": "GET" } });
  assert.equal(bad.headers.get("access-control-allow-origin"), null);
  app.close();
});

test("only the instance's own hostname is served, and writes need a trusted origin", async () => {
  const { app, call } = await setup();
  const otherHost = await app.fetch(new Request("http://instance-x.example.net/api/me", { headers: { host: "instance-x.example.net" } }));
  assert.equal(otherHost.status, 404);
  assert.equal((await app.fetch(new Request("http://instance-x.example.net/healthz"))).status, 200);
  const foreign = await call("/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://evil.example" },
    body: JSON.stringify({ email: "c@example.com", password: "correct horse battery", name: "C" }),
  });
  assert.equal(foreign.status, 403);
  app.close();
});

// ---------- Secrets (env KB_SECRET_<NAME>) ----------

test("secrets come from env KB_SECRET_<NAME>, as they were at start; nothing writes them", async () => {
  const env: Record<string, string> = {
    KB_SECRET_STRIPE_KEY: "sk_live_first",
    KB_SECRET_API_KEY: "api",
    KB_SECRET_EMPTY: "",
    KB_SECRET_lower: "x",
    KB_SECRET__UNDER: "x",
    [`KB_SECRET_${"A".repeat(65)}`]: "x",
    STRIPE_KEY: "not a secret: no prefix",
  };
  const { app } = await setup({}, {}, env);
  assert.deepEqual(app.secrets.names(), ["API_KEY", "STRIPE_KEY"]);
  assert.equal(app.secrets.get("STRIPE_KEY"), "sk_live_first");
  assert.equal(app.secrets.find("EMPTY"), undefined);
  assert.equal(app.secrets.find("OTHER"), undefined);
  assert.throws(
    () => app.secrets.get("OTHER"),
    (err: Error) => err.message === "Secret OTHER is not set. It is the environment variable KB_SECRET_OTHER, set from the Kotisivukamu dashboard.",
  );
  assert.throws(() => app.secrets.find("lower"), /Bad secret name: lower/);
  // A change takes effect at the next start, not before.
  env.KB_SECRET_STRIPE_KEY = "rotated";
  env.KB_SECRET_NEW = "new";
  assert.equal(app.secrets.get("STRIPE_KEY"), "sk_live_first");
  assert.deepEqual(app.secrets.names(), ["API_KEY", "STRIPE_KEY"]);
  assert.equal("set" in app.secrets, false);
  app.close();
});

test("the old /_admin door is gone: every path is a 404, at any host", async () => {
  const { app, call } = await setup({}, {}, { KB_SECRET_API_KEY: "x" });
  for (const [path, method] of [["/_admin/status", "GET"], ["/_admin/secrets", "GET"], ["/_admin/secrets", "PUT"], ["/_admin/secrets/API_KEY", "PUT"], ["/_admin/tables", "GET"], ["/_admin/users", "GET"]] as const) {
    assert.equal((await call(path, { method, headers: { authorization: "Bearer x" } })).status, 404, `${method} ${path}`);
    const atFly = await app.fetch(new Request(`https://instance-1.example.net${path}`, { method, headers: { host: "instance-1.example.net" } }));
    assert.equal(atFly.status, 404, `${method} ${path} at another host`);
  }
  app.close();
});

test("a secrets table left on the volume by an older version is dropped at boot, its values gone from the file", async () => {
  const { app, dir, migrations } = await setup();
  const config = app.config;
  app.close();
  const file = join(config.dataDir, "app.db");
  const raw = new DatabaseSync(file);
  raw.exec("CREATE TABLE _kamubase_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
  raw.exec("CREATE TABLE _kamubase_admin_audit (id INTEGER PRIMARY KEY, actor TEXT)");
  raw.prepare("INSERT INTO _kamubase_secrets (name, value) VALUES (?, ?)").run("API_KEY", "sk_live_lingering_value");
  raw.close();
  assert.ok(readFileSync(file).includes("sk_live_lingering_value"));

  const again = await createApp({ migrations, config, env: { KB_SECRET_API_KEY: "from-env" } });
  assert.equal(again.db.prepare("SELECT 1 FROM sqlite_master WHERE name IN ('_kamubase_secrets', '_kamubase_admin_audit')").get(), undefined);
  assert.equal(again.secrets.get("API_KEY"), "from-env");
  for (const f of [file, `${file}-wal`]) {
    if (existsSync(f)) assert.ok(!readFileSync(f).includes("sk_live_lingering_value"), `${f} still holds the value`);
  }
  again.close();
  void dir;
});

test("the platform's mail token: the secret wins over plain env KAMUBASE_MAIL_TOKEN", async () => {
  const calls: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_url: URL, init: RequestInit) => {
    calls.push(new Headers(init.headers).get("authorization") ?? "");
    return new Response("{}", { status: 202 });
  }) as typeof fetch;
  try {
    const mail = { to: "a@example.fi", subject: "Hei", text: "x" };
    const withEnv = await setup({ mailUrl: "https://mail.example", mailToken: "env-token" });
    await withEnv.app.sendEmail(mail);
    withEnv.app.close();
    const withSecret = await setup({ mailUrl: "https://mail.example", mailToken: "env-token" }, {}, { KB_SECRET_KAMUBASE_MAIL_TOKEN: "secret-token" });
    await withSecret.app.sendEmail(mail);
    withSecret.app.close();
    assert.deepEqual(calls, ["Bearer env-token", "Bearer secret-token"]);

    // No token anywhere: logged, as before.
    const none = await setup({ mailUrl: "https://mail.example" });
    await none.app.sendEmail(mail);
    none.app.close();
    assert.equal(calls.length, 2);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("a bucket is chosen at boot by name; its keys are the secrets, else plain env", async () => {
  const s3 = { bucket: "videot", endpoint: "https://fly.storage.tigris.dev", region: "auto" };
  const none = await setup({ s3 });
  await assert.rejects(
    none.app.storage.uploadUrl("a.mp4", { contentType: "video/mp4" }),
    /bucket videot is configured but the secrets AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are not both set/,
  );
  none.app.close();
  const half = await setup({ s3 }, {}, { KB_SECRET_AWS_ACCESS_KEY_ID: "tid_SECRET" });
  await assert.rejects(half.app.storage.downloadUrl("a.mp4"), /not both set/);
  half.app.close();
  const both = await setup({ s3 }, {}, { KB_SECRET_AWS_ACCESS_KEY_ID: "tid_SECRET", KB_SECRET_AWS_SECRET_ACCESS_KEY: "tsec_SECRET" });
  const url = new URL(await both.app.storage.uploadUrl("a.mp4", { contentType: "video/mp4" }));
  assert.equal(url.host, "videot.fly.storage.tigris.dev");
  assert.match(url.searchParams.get("X-Amz-Credential")!, /^tid_SECRET\//);
  both.app.close();

  const envKeys = { ...s3, accessKeyId: "tid_ENV", secretAccessKey: "tsec_ENV" };
  const fromEnv = await setup({ s3: envKeys });
  assert.match(new URL(await fromEnv.app.storage.downloadUrl("a.mp4")).searchParams.get("X-Amz-Credential")!, /^tid_ENV\//);
  fromEnv.app.close();
  const secretWins = await setup({ s3: envKeys }, {}, { KB_SECRET_AWS_ACCESS_KEY_ID: "tid_SECRET" });
  assert.match(new URL(await secretWins.app.storage.downloadUrl("a.mp4")).searchParams.get("X-Amz-Credential")!, /^tid_SECRET\//);
  secretWins.app.close();

  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-"));
  await assert.rejects(
    createApp({ env: { KAMUBASE_DATA_DIR: dataDir, BUCKET_NAME: "videot" } }),
    /BUCKET_NAME is set but AWS_ENDPOINT_URL_S3 is not/,
  );
});

test("on https the session cookies are locked to this exact host", async () => {
  const { app } = await setup({ baseUrl: "https://app.example.com", trustedOrigins: [] });
  const call = (path: string, init: RequestInit = {}) =>
    app.fetch(
      new Request(`https://app.example.com${path}`, {
        ...init,
        headers: { host: "app.example.com", ...(init.headers as Record<string, string>) },
      }),
    );
  const signUp = await call("/auth/sign-up/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://app.example.com" },
    body: JSON.stringify({ email: "h@example.com", password: "correct horse battery", name: "H" }),
  });
  assert.equal(signUp.status, 200, await signUp.clone().text());
  const signIn = await call("/auth/sign-in/email", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://app.example.com" },
    body: JSON.stringify({ email: "h@example.com", password: "correct horse battery" }),
  });
  assert.equal(signIn.status, 200, await signIn.clone().text());
  const set = signIn.headers.getSetCookie();
  assert.ok(set.length > 0);
  for (const c of set) {
    // The browser accepts a __Host- cookie only with Secure, Path=/ and no Domain.
    assert.match(c, /^__Host-kamubase\./, c);
    assert.match(c, /;\s*Secure/i, c);
    assert.match(c, /;\s*Path=\//i, c);
    assert.doesNotMatch(c, /;\s*Domain=/i, c);
  }
  const cookie = set.map((c) => c.split(";")[0]).join("; ");
  const me = await call("/api/me", { headers: { cookie } });
  assert.equal(me.status, 200);
  // A cookie under the name a sibling subdomain could plant is not a session.
  const planted = cookie.replaceAll("__Host-kamubase.", "__Secure-better-auth.");
  assert.equal((await call("/api/me", { headers: { cookie: planted } })).status, 401);
  app.close();
});
