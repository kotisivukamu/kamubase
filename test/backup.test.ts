// The backup add-on (AGENTS.md, "Continuous backup"): the image's entrypoint
// (build/kamubase-start) runs the app under Litestream when a replica is set,
// does the restores the platform asks for through env, and /healthz tells
// how both went. The live tests need the litestream binary on PATH (CI
// installs the version pinned in build/runtime.Dockerfile) and use a folder
// as the replica, as KAMUBASE_REPLICA_FILE_DIR allows in development.
import assert from "node:assert/strict";
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, test } from "node:test";
import { createApp } from "../packages/kamubase/dist/index.js";

const root = join(import.meta.dirname, "..");
const entrypoint = join(root, "build", "kamubase-start");
const fixture = join(import.meta.dirname, "backup", "server.ts");
const haveLitestream = spawnSync("litestream", ["version"]).status === 0;
const SKIP = haveLitestream ? false : "litestream is not on PATH: install the version pinned in build/runtime.Dockerfile to run the backup tests";

const work = mkdtempSync(join(tmpdir(), "kamubase-backup-"));
// A failed assertion must not leave an instance running (it would hold the test run open).
const running = new Set<ChildProcess>();
after(() => {
  for (const child of running) child.kill("SIGKILL");
  rmSync(work, { recursive: true, force: true });
});

/** The processes whose parent is `pid` (Litestream starts the app from any of its threads). */
function childrenOf(pid: number): number[] {
  return readdirSync("/proc").filter((n) => /^\d+$/.test(n)).filter((n) => {
    try {
      // The fields after the command's closing parenthesis: state, ppid, ...
      return readFileSync(`/proc/${n}/stat`, "utf8").split(") ").at(-1)!.split(" ")[1] === String(pid);
    } catch {
      return false;
    }
  }).map(Number);
}

test("both images pin the same litestream, by version and checksum", () => {
  const pins = (file: string) => {
    const text = readFileSync(join(root, file), "utf8");
    return ["LITESTREAM_VERSION", "LITESTREAM_SHA256_AMD64", "LITESTREAM_SHA256_ARM64"].map((name) => {
      const m = text.match(new RegExp(`^ARG ${name}=(\\S+)$`, "m"));
      assert.ok(m, `${file} has no ARG ${name}`);
      return m[1];
    });
  };
  const runtime = pins("build/runtime.Dockerfile");
  assert.deepEqual(pins("Dockerfile"), runtime);
  assert.match(runtime[0]!, /^\d+\.\d+\.\d+$/);
  for (const sum of runtime.slice(1)) assert.match(sum!, /^[0-9a-f]{64}$/);
});

test("without the add-on /healthz is just ok", async () => {
  const app = await createApp({ env: { KAMUBASE_DATA_DIR: join(work, "plain") }, users: false });
  assert.deepEqual(await (await app.fetch(new Request("http://localhost:8080/healthz"))).json(), { ok: true });
  app.close();
});

test("a restore asked for without a replica is reported as not run", async () => {
  const app = await createApp({ env: { KAMUBASE_DATA_DIR: join(work, "norepl"), KAMUBASE_RESTORE_ID: "r-x" }, users: false });
  assert.deepEqual(await (await app.fetch(new Request("http://localhost:8080/healthz"))).json(), { ok: true, restore: { id: "r-x", state: "not-run" } });
  app.close();
});

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });
}

interface Instance {
  base: string;
  output: () => string;
  stop: () => Promise<{ code: number | null; ms: number }>;
  child: ChildProcess;
}

/** Starts the fixture app through the entrypoint, as the image does, and waits for /healthz. */
async function boot(dir: string, env: Record<string, string> = {}): Promise<Instance> {
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const child = spawn(entrypoint, ["node", fixture], {
    cwd: dir,
    env: {
      PATH: process.env.PATH,
      HOME: dir,
      TMPDIR: dir,
      PORT: String(port),
      KAMUBASE_URL: base,
      KAMUBASE_DATA_DIR: join(dir, "data"),
      KAMUBASE_REPLICA_FILE_DIR: join(dir, "replica"),
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  running.add(child);
  child.once("exit", () => running.delete(child));
  let out = "";
  child.stdout!.on("data", (b) => (out += b));
  child.stderr!.on("data", (b) => (out += b));
  const exited = new Promise<number | null>((resolve) => child.once("exit", (code) => resolve(code)));
  for (let i = 0; ; i++) {
    if (child.exitCode !== null) throw new Error(`the app exited (${child.exitCode}):\n${out}`);
    try {
      if ((await fetch(`${base}/healthz`)).ok) break;
    } catch {}
    if (i > 150) throw new Error(`the app did not start:\n${out}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  return {
    base,
    child,
    output: () => out,
    async stop() {
      const started = Date.now();
      child.kill("SIGINT"); // what Fly sends to stop an idle machine
      const code = await exited;
      return { code, ms: Date.now() - started };
    },
  };
}

const health = async (i: Instance) => (await fetch(`${i.base}/healthz`)).json() as Promise<Record<string, any>>;
const rows = async (i: Instance) => (await fetch(`${i.base}/rows`)).json() as Promise<string[]>;
async function write(i: Instance, ...labels: string[]) {
  for (const label of labels) {
    const res = await fetch(`${i.base}/rows`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ label }) });
    assert.equal(res.status, 200);
  }
}

/** Litestream's own answer (not /healthz, which keeps one for 5 s): the last time it finished uploading. */
function lastSync(dir: string): Promise<number> {
  const run = readdirSync(dir).filter((n) => n.startsWith("kamubase.")).map((n) => join(dir, n, "litestream.sock")).filter(existsSync).at(-1);
  assert.ok(run, "no litestream control socket");
  return new Promise((resolve, reject) => {
    request({ socketPath: run, path: "/list" }, (res) => {
      let body = "";
      res.on("data", (b) => (body += b));
      res.on("end", () => {
        const at = JSON.parse(body).databases?.[0]?.last_sync_at;
        resolve(at ? new Date(at).getTime() : 0);
      });
    }).on("error", reject).end();
  });
}

/** Waits until everything written before now is in the replica. */
async function synced(dir: string) {
  const since = Date.now();
  for (let i = 0; i < 200; i++) {
    if ((await lastSync(dir)) > since) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("litestream did not sync within 20 s");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const keptFolders = (dir: string) => (existsSync(join(dir, "data", "before-restore")) ? readdirSync(join(dir, "data", "before-restore")).sort() : []);
const rowsIn = (file: string) => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return (db.prepare("SELECT label FROM rows ORDER BY id").all() as { label: string }[]).map((r) => r.label);
  } finally {
    db.close();
  }
};

test("point-in-time restore through env: earlier rows only, old files kept, once per id; a failed one keeps the old data", { skip: SKIP, timeout: 180_000 }, async () => {
  const dir = join(work, "pitr");
  mkdirSync(dir);

  // 1. Replicating: rows A, a moment, rows B.
  let app = await boot(dir);
  const h = await health(app);
  assert.equal(h.replication.running, true);
  assert.equal(h.restore, undefined);
  await write(app, "a1", "a2", "a3");
  await synced(dir);
  await sleep(1100);
  const between = new Date().toISOString();
  await sleep(1100);
  await write(app, "b1", "b2");
  assert.deepEqual(await rows(app), ["a1", "a2", "a3", "b1", "b2"]);
  // A stop syncs the last writes and exits like the app: 0.
  let stop = await app.stop();
  assert.equal(stop.code, 0, app.output());
  console.log(`stop with the final sync: ${stop.ms} ms`);
  assert.ok(stop.ms < 5_000, `stopping took ${stop.ms} ms`);

  // 2. Restore to the moment between: exactly the A rows.
  let started = Date.now();
  app = await boot(dir, { KAMUBASE_RESTORE_ID: "r1", KAMUBASE_RESTORE_TIMESTAMP: between });
  console.log(`boot with a restore: ${Date.now() - started} ms`);
  assert.deepEqual(await rows(app), ["a1", "a2", "a3"]);
  assert.deepEqual((await health(app)).restore, { id: "r1", state: "done" });
  assert.match(app.output(), /restore r1 done/);
  // The database from before is kept, with every row it had.
  const kept = keptFolders(dir);
  assert.equal(kept.length, 1);
  assert.match(kept[0]!, /^\d{8}T\d{6}Z-r1$/);
  assert.deepEqual(rowsIn(join(dir, "data", "before-restore", kept[0]!, "app.db")), ["a1", "a2", "a3", "b1", "b2"]);
  // Replication goes on from the restored database.
  await write(app, "c1");
  await synced(dir);
  stop = await app.stop();
  assert.equal(stop.code, 0, app.output());

  // 3. The same id again (the env stays set): nothing is restored.
  app = await boot(dir, { KAMUBASE_RESTORE_ID: "r1", KAMUBASE_RESTORE_TIMESTAMP: between });
  assert.deepEqual(await rows(app), ["a1", "a2", "a3", "c1"]);
  assert.deepEqual((await health(app)).restore, { id: "r1", state: "done" });
  assert.match(app.output(), /restore r1 was done at .*; not running it again/);
  assert.equal(keptFolders(dir).length, 1);
  await app.stop();

  // 4. Failures leave the app on the data it had, and say so.
  for (const [id, timestamp, why] of [
    ["r2", "2001-01-01T00:00:00Z", /litestream restore failed/],
    ["r3", "yesterday", /not an ISO time/],
    ["r4", "2999-01-01T00:00:00Z", /in the future/],
  ] as const) {
    app = await boot(dir, { KAMUBASE_RESTORE_ID: id, KAMUBASE_RESTORE_TIMESTAMP: timestamp });
    assert.deepEqual(await rows(app), ["a1", "a2", "a3", "c1"], id);
    const hh = await health(app);
    assert.deepEqual(hh.restore, { id, state: "failed" });
    assert.equal(hh.replication.running, true, `${id}: replication goes on`);
    assert.match(app.output(), new RegExp(`RESTORE FAILED: ${id}: `));
    assert.match(app.output(), why);
    assert.ok(!existsSync(join(dir, "data", `.restore-${id}`)), "the work folder is gone");
    await app.stop();
  }
  assert.equal(keptFolders(dir).length, 1);

  // 5. The latest state of the replica is the restored timeline plus what came after.
  app = await boot(dir, { KAMUBASE_RESTORE_ID: "r5" });
  assert.deepEqual(await rows(app), ["a1", "a2", "a3", "c1"]);
  assert.deepEqual((await health(app)).restore, { id: "r5", state: "done" });
  assert.equal(keptFolders(dir).length, 2);
  await app.stop();

  // 6. And a restore from a replica that has nothing (a new, empty one) fails and keeps the data.
  app = await boot(dir, { KAMUBASE_RESTORE_ID: "r6", KAMUBASE_REPLICA_FILE_DIR: join(dir, "empty-replica") });
  assert.deepEqual(await rows(app), ["a1", "a2", "a3", "c1"]);
  assert.deepEqual((await health(app)).restore, { id: "r6", state: "failed" });
  await app.stop();
});

test("settings that do not work start the app without replication, and the key never reaches the app", { timeout: 60_000 }, async () => {
  const dir = join(work, "bad");
  mkdirSync(dir);
  const app = await boot(dir, {
    KAMUBASE_REPLICA_FILE_DIR: "",
    KAMUBASE_REPLICA_BUCKET: "backups",
    // No endpoint.
    KB_SECRET_KAMUBASE_REPLICA_ACCESS_KEY_ID: "id-made-up",
    KB_SECRET_KAMUBASE_REPLICA_SECRET_ACCESS_KEY: "key-made-up",
  });
  assert.deepEqual(await health(app), { ok: true, replication: { running: false, lastSyncAt: null } });
  assert.match(app.output(), /REPLICATION IS OFF for this run/);
  const environ = readFileSync(`/proc/${app.child.pid}/environ`, "utf8");
  assert.doesNotMatch(environ, /made-up|KB_SECRET_KAMUBASE_REPLICA/);
  assert.doesNotMatch(app.output(), /made-up/);
  await app.stop();
});

test("under litestream the replica's key is in neither litestream's nor the app's environment", { skip: SKIP, timeout: 60_000 }, async () => {
  const dir = join(work, "keys");
  mkdirSync(dir);
  const app = await boot(dir, {
    KB_SECRET_KAMUBASE_REPLICA_ACCESS_KEY_ID: "id-made-up",
    KB_SECRET_KAMUBASE_REPLICA_SECRET_ACCESS_KEY: "key-made-up",
    KB_SECRET_OTHER: "stays",
  });
  // The entrypoint became litestream (exec); the app is its child.
  assert.equal(readFileSync(`/proc/${app.child.pid}/comm`, "utf8").trim(), "litestream");
  const kids = childrenOf(app.child.pid!);
  assert.equal(kids.length, 1, "the app runs as litestream's child");
  for (const pid of [app.child.pid, ...kids]) {
    const environ = readFileSync(`/proc/${pid}/environ`, "utf8");
    assert.doesNotMatch(environ, /made-up|KB_SECRET_KAMUBASE_REPLICA/);
  }
  assert.match(readFileSync(`/proc/${kids[0]}/environ`, "utf8"), /KB_SECRET_OTHER=stays/);
  assert.doesNotMatch(app.output(), /made-up/);
  await app.stop();
});
