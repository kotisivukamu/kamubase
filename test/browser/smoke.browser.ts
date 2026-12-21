// The browser runtime's smoke test: a generated comments repo (talk, from
// scripts/repo-template/generate.ts) runs in headless Chromium on the built
// runtime (packages/kamubase/browser/dist, `pnpm build:browser`), behind a
// shell page, a service worker and a worker like Studio's (this folder's).
// It boots, serves its front page, signs a user up and in, posts a comment
// and reads it back, lets a superadmin into the control plane by the
// emailed link (the runtime's outbox), runs the SQL box (a second
// connection), downloads a snapshot and a CSV export (the backups page
// says continuous backup is not in the preview), and finds the
// comment again after a reload (a new worker on the same OPFS). The editor's
// agent calls the app in a cookie jar of its own (signing in as another user
// leaves the visitor's session alone) and calls /mcp as the owner with a
// platform token whose key set the service worker serves to the app's
// worker over plain http on the preview's own origin. Any console
// error or page error fails it.
//
//   pnpm test:browser          (builds the workspace and the runtime first)
//   SHOTS=/tmp node --test test/browser/smoke.browser.ts   (screenshots)
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { extname, join, relative } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { type Browser, chromium, type Frame, type Page } from "playwright-core";
import { generateFiles, renderTemplate, writeRepo } from "../../scripts/repo-template/generate.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));
const core = join(root, "packages/kamubase");
const dist = join(core, "browser/dist");
// esbuild is the library's dev dependency (its browser build); the test bundles with the same copy.
const esbuild = createRequire(join(core, "package.json"))("esbuild") as typeof import("esbuild");
const SHOTS = process.env.SHOTS;

const OWNER = "owner@example.test";
const PASSWORD = "correct horse battery";

let server: Server;
let origin: string;
let browser: Browser;
const problems: string[] = [];

/** The repo bundled as the editor would: its own TypeScript, "@kamubase/core" left to the runtime, import.meta.url its path in the tree. */
async function bundleRepo(dir: string): Promise<string> {
  const result = await esbuild.build({
    entryPoints: [join(dir, "src/server.ts")],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2023",
    write: false,
    logLevel: "silent",
    plugins: [
      {
        name: "repo",
        setup(build) {
          build.onResolve({ filter: /^@kamubase\/core$/ }, () => ({ path: "/__kamu/runtime.js", external: true }));
          build.onResolve({ filter: /^[^./]/ }, (args) => ({ errors: [{ text: `${args.path}: only @kamubase/core is available in the preview` }] }));
          build.onLoad({ filter: /\.ts$/ }, (args) => ({
            contents: readFileSync(args.path, "utf8").replaceAll("import.meta.url", JSON.stringify(`file:///${relative(dir, args.path)}`)),
            loader: "ts",
          }));
        },
      },
    ],
  });
  return result.outputFiles[0]!.text;
}

before(async () => {
  assert.ok(statSync(join(dist, "runtime.js"), { throwIfNoEntry: false }), "no browser/dist/runtime.js: run pnpm build:browser first");
  const version = (JSON.parse(readFileSync(join(core, "package.json"), "utf8")) as { version: string }).version;
  const files = renderTemplate(generateFiles("talk", version), { siteName: "Selaintesti", repoName: "browser-talk" });
  const dir = mkdtempSync(join(tmpdir(), "kamubase-browser-talk-"));
  writeRepo(dir, files);
  const repo = JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([path, text]) => [`/${path}`, text])) });
  const app = await bundleRepo(dir);
  const harness = await esbuild.build({
    entryPoints: { worker: join(here, "worker.ts"), sw: join(here, "sw.ts") },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2023",
    write: false,
    outdir: "/out",
    logLevel: "silent",
  });
  const served = new Map<string, string | Uint8Array>([
    ["/__kamu/shell.html", readFileSync(join(here, "shell.html"), "utf8")],
    ["/__kamu/repo.json", repo],
    ["/__kamu/app.js", app],
    ...harness.outputFiles.map((f): [string, Uint8Array] => [`/__kamu/${f.path.split("/").pop()}`, f.contents]),
  ]);
  const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".wasm": "application/wasm" };
  server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    const headers: Record<string, string> = { "x-content-type-options": "nosniff", "cache-control": "no-cache" };
    if (path === "/__kamu/sw.js") headers["service-worker-allowed"] = "/";
    let body = served.get(path);
    if (body === undefined && path.startsWith("/__kamu/")) {
      const file = join(dist, path.slice("/__kamu/".length));
      if (file.startsWith(dist + "/") && statSync(file, { throwIfNoEntry: false })?.isFile()) body = readFileSync(file);
    }
    if (body === undefined) return void res.writeHead(404, headers).end("not found");
    res.writeHead(200, { ...headers, "content-type": TYPES[extname(path)] ?? "application/octet-stream" }).end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  // A subdomain of localhost, as Studio's preview in development (http://d-<id>.localhost:5190): a secure
  // context to the browser, but not "this machine" to core's https rule for the platform's key set.
  origin = `http://preview.localhost:${(server.address() as { port: number }).port}`;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  server?.close();
});

function watch(page: Page): void {
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console: ${m.text()}`);
  });
  page.on("pageerror", (e) => problems.push(`pageerror: ${e.message}`));
}

/** Opens the shell (a new worker) and waits for the app's front page in its frame. */
async function boot(page: Page, persist: string, query = ""): Promise<{ frame: Frame; ms: unknown }> {
  await page.goto(`${origin}/__kamu/shell.html?persist=${persist}${query}`);
  const booted = (await page.waitForFunction(() => (window as unknown as { __boot?: unknown }).__boot, null, { timeout: 60_000 }).then((h) => h.jsonValue())) as {
    type: string;
    error?: string;
    ms?: unknown;
    totalMs?: number;
  };
  assert.equal(booted.type, "booted", booted.error);
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  await frame.waitForLoadState("load");
  await page.waitForFunction(() => {
    const w = (document.getElementById("app") as HTMLIFrameElement).contentWindow!;
    return w.location.pathname === "/" && w.document.readyState === "complete";
  });
  return { frame, ms: { ...(booted.ms as object), worker: booted.totalMs } };
}

const fetchIn = (frame: Frame, path: string, init?: { method?: string; json?: unknown }) =>
  frame.evaluate(
    async ([p, i]) => {
      const r = await fetch(p, i?.json === undefined ? { method: i?.method } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(i.json) });
      return { status: r.status, type: r.headers.get("content-type"), text: await r.text() };
    },
    [path, init] as const,
  );

/** Submits the POST form to `action` on the frame's page, as the page would (its CSRF field included). */
const submit = (frame: Frame, action: string, fields: Record<string, string>) =>
  frame.evaluate(
    async ([to, extra]) => {
      const form = [...document.forms].find((f) => f.method.toLowerCase() === "post" && new URL(f.action).pathname === to);
      if (!form) return { status: 0, type: null, head: "no form", text: "" };
      const data = new FormData(form);
      for (const [k, v] of Object.entries(extra)) data.set(k, v);
      const r = await fetch(form.action, { method: "POST", body: new URLSearchParams(data as unknown as Record<string, string>) });
      const bytes = new Uint8Array(await r.arrayBuffer());
      const text = new TextDecoder().decode(bytes);
      return { status: r.status, type: r.headers.get("content-type"), head: text.slice(0, 200), text: text.replace(/<[^>]+>/g, " ") };
    },
    [action, fields] as const,
  );

test("a generated comments repo runs in Chromium on the browser runtime", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  watch(page);
  const persist = `smoke${Date.now()}`;

  // 1. Boot and the front page.
  const { frame, ms } = await boot(page, persist);
  console.log("boot ms", JSON.stringify(ms));
  const front = await frame.evaluate(() => ({ lang: document.documentElement.lang, h1: document.querySelector("h1")?.textContent?.trim() }));
  assert.equal(front.lang, "fi");
  assert.ok(front.h1, "the front page has a heading");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "kamubase-browser-front.png") });

  // 2. A user signs up and in (Better Auth, scrypt), posts a comment and reads it back.
  const email = `user${Date.now()}@example.test`;
  assert.equal((await fetchIn(frame, "/auth/sign-up/email", { json: { email, password: PASSWORD, name: "Selain" } })).status, 200);
  assert.equal((await fetchIn(frame, "/auth/sign-in/email", { json: { email, password: PASSWORD } })).status, 200);
  const posted = await fetchIn(frame, "/api/comments", { json: { page: "/hello", body: "Ensimmäinen kommentti selaimesta" } });
  assert.ok(posted.status === 200 || posted.status === 201, `${posted.status} ${posted.text}`);
  const list = await fetchIn(frame, "/api/comments?page=/hello");
  assert.equal(list.status, 200);
  assert.match(list.text, /Ensimmäinen kommentti selaimesta/);

  // 2b. The editor's agent in its own jar: signing up and in as someone else, then out, leaves the visitor signed in.
  type Call = { status: number; text: string };
  const call = (path: string, o: Record<string, unknown> = {}) => page.evaluate(([p, i]) => (window as unknown as { kamuCall(p: string, i: unknown): Promise<Call> }).kamuCall(p, i), [path, o] as const);
  const jars = () => page.evaluate(() => (window as unknown as { kamuCookies(): Promise<{ user: [string, string][]; agent: [string, string][] }> }).kamuCookies());
  const userJar = (await jars()).user;
  assert.ok(userJar.length > 0, "the visitor has a session cookie");
  const seed = `seed${Date.now()}@example.test`;
  assert.equal((await call("/auth/sign-up/email", { json: { email: seed, password: PASSWORD, name: "Siemen" } })).status, 200);
  assert.equal((await call("/auth/sign-in/email", { json: { email: seed, password: PASSWORD } })).status, 200);
  assert.match((await call("/auth/get-session")).text, new RegExp(seed));
  assert.match((await fetchIn(frame, "/auth/get-session")).text, new RegExp(email));
  assert.deepEqual((await jars()).user, userJar);
  assert.ok((await jars()).agent.length > 0, "the agent has a session of its own");
  assert.equal((await call("/auth/sign-out", { json: {} })).status, 200);
  assert.doesNotMatch((await call("/auth/get-session")).text, new RegExp(seed));
  assert.match((await fetchIn(frame, "/auth/get-session")).text, new RegExp(email));

  // 2c. The platform's agent at /mcp: a token the shell signs, its key set from the service worker (same origin, http).
  const mcp = async (token: string) => {
    const headers = { authorization: `Bearer ${token}`, accept: "application/json, text/event-stream", "mcp-protocol-version": "2025-06-18" };
    return call("/mcp", { headers, json: { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, origin: null });
  };
  const sign = (claims: Record<string, unknown>) => page.evaluate((c) => (window as unknown as { kamuSign(c: unknown): Promise<string> }).kamuSign(c), claims);
  const tools = await mcp(await sign({ sub: OWNER }));
  assert.equal(tools.status, 200, `${tools.text} ${JSON.stringify(problems)}`);
  assert.ok((JSON.parse(tools.text) as { result: { tools: unknown[] } }).result.tools.length > 0);
  const stranger = await mcp(await sign({ sub: email }));
  assert.equal(stranger.status, 403, stranger.text);
  const forged = await mcp(`${(await sign({ sub: OWNER })).slice(0, -4)}AAAA`);
  assert.equal(forged.status, 401, forged.text);

  // 3. A superadmin's emailed link (the outbox: no mail leaves the browser), then the control plane.
  assert.equal((await fetchIn(frame, "/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } })).status, 200);
  const mail = (await page.evaluate(() => (window as unknown as { kamuMail(): Promise<{ to: string; text: string }[]> }).kamuMail())) as { to: string; text: string }[];
  const link = mail.filter((m) => m.to === OWNER).map((m) => /https?:\/\/\S+\/_\/auth\/magic-link\/verify\?\S+/.exec(m.text)?.[0]).find(Boolean);
  assert.ok(link, `no sign-in link in the outbox: ${JSON.stringify(mail.map((m) => m.to))}`);
  await frame.goto(link);
  assert.equal(new URL(frame.url()).pathname, "/_/");
  for (const path of ["/_/data", "/_/users", "/_/audit", "/_/settings"]) {
    await frame.goto(origin + path);
    assert.equal(new URL(frame.url()).pathname, path);
  }

  // 4. The SQL box: a second, read-only connection with the authorizer; hidden tables stay hidden.
  await frame.goto(`${origin}/_/sql`);
  const sql = await submit(frame, "/_/sql", { sql: "select page, body from comments" });
  assert.equal(sql.status, 200);
  assert.match(sql.text, /Ensimmäinen kommentti selaimesta/);
  const refused = await submit(frame, "/_/sql", { sql: "select token from session" });
  assert.match(refused.text, /prohibited|not authorized/);
  assert.doesNotMatch(refused.text, /Ensimmäinen/);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "kamubase-browser-sql.png") });

  // 5. A snapshot (VACUUM INTO, in memory) and a CSV export.
  await frame.goto(`${origin}/_/backup`);
  // No Litestream in the preview: the page says so rather than promising replication.
  assert.match(await frame.evaluate(() => document.body.textContent ?? ""), /ei editorin esikatselussa/);
  const snapshot = await submit(frame, "/_/backup/snapshot", {});
  assert.equal(snapshot.status, 200, snapshot.head);
  assert.equal(snapshot.type, "application/vnd.sqlite3");
  assert.ok(snapshot.head.startsWith("SQLite format 3"));
  const csv = await fetchIn(frame, "/_/export/audit.csv");
  assert.equal(csv.status, 200);
  assert.match(csv.type ?? "", /^text\/csv/);

  // 6. A reload: a new worker on the same OPFS finds the account and the comment.
  const again = await boot(page, persist);
  console.log("warm boot ms", JSON.stringify(again.ms));
  assert.equal((await fetchIn(again.frame, "/auth/sign-in/email", { json: { email, password: PASSWORD } })).status, 200);
  assert.match((await fetchIn(again.frame, "/api/comments?page=/hello")).text, /Ensimmäinen kommentti selaimesta/);

  await context.close();
  assert.deepEqual(problems, []);
});

test("a browser whose Request has no body stream (Firefox) still signs in", async () => {
  const page = await browser.newPage();
  watch(page);
  const { frame } = await boot(page, "no-body", "&no-request-body");
  const email = "kettu@example.test";
  const up = await fetchIn(frame, "/auth/sign-up/email", { json: { email, password: PASSWORD, name: "Kettu" } });
  assert.equal(up.status, 200, up.text);
  assert.equal((await fetchIn(frame, "/auth/sign-in/email", { json: { email, password: PASSWORD } })).status, 200);
  assert.equal((await fetchIn(frame, "/_/auth/sign-in/magic-link", { json: { email: OWNER, callbackURL: "/_/" } })).status, 200);
  await page.close();
});
