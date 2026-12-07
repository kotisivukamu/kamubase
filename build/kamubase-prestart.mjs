// The backup add-on's start step, run by kamubase-start before the app when
// replication is configured (see AGENTS.md, "Continuous backup"). It
//   1. checks the replication settings and builds Litestream's config,
//   2. clears Litestream's local state when the replica changed or the last
//      start ran without replication (the WAL was checkpointed meanwhile),
//   3. does a restore the platform asked for (KAMUBASE_RESTORE_ID, once per id),
// and prints the config (JSON, which is YAML) on stdout for
// `litestream replicate -config -`. Nothing else goes to stdout: Litestream's
// own output is sent to stderr. Exits non-zero only when the settings are
// unusable; kamubase-start then starts the app without replication.
//
// The config holds the replica's key. It only ever travels through pipes
// (stdin of the litestream commands): never a file, never a log line.
import { spawnSync } from "node:child_process";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const env = process.env;
const log = (msg) => console.error(`kamubase-start: ${msg}`);

const dataDir = resolve(env.KAMUBASE_DATA_DIR || "./data");
const dbPath = join(dataDir, "app.db");
// Where Litestream keeps its local state for app.db (its default).
const metaDir = join(dataDir, ".app.db-litestream");
// Read by @kamubase/core for /healthz: keep the names in step with its backup.ts.
const RESTORE_STATE = join(dataDir, ".kamubase-restore.json");
const REPLICA_MARKER = join(dataDir, ".kamubase-replica");
// The longest a restore may take before it counts as failed.
const RESTORE_TIMEOUT_MS = 30 * 60 * 1000;

/** The replica's settings; throws with the variable to fix. */
function replicaSettings() {
  // Development and tests only: a folder instead of a bucket.
  const fileDir = env.KAMUBASE_REPLICA_FILE_DIR;
  if (fileDir) return { type: "file", path: resolve(fileDir) };
  const bucket = env.KAMUBASE_REPLICA_BUCKET ?? "";
  const endpoint = env.KAMUBASE_REPLICA_ENDPOINT ?? "";
  if (!/^[a-z0-9][a-z0-9.-]{1,62}$/.test(bucket)) throw new Error("KAMUBASE_REPLICA_BUCKET is not a bucket name");
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/?$/.test(endpoint) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(endpoint)) {
    throw new Error("KAMUBASE_REPLICA_ENDPOINT must be an https:// URL of the S3 endpoint (e.g. https://fly.storage.tigris.dev)");
  }
  const path = env.KAMUBASE_REPLICA_PATH || "app.db";
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/.test(path) || path.length > 200) {
    throw new Error("KAMUBASE_REPLICA_PATH must be a relative path of letters, digits, . _ - and /");
  }
  const keyId = env.KB_SECRET_KAMUBASE_REPLICA_ACCESS_KEY_ID ?? "";
  const key = env.KB_SECRET_KAMUBASE_REPLICA_SECRET_ACCESS_KEY ?? "";
  if (!keyId || !key) {
    throw new Error("the secrets KAMUBASE_REPLICA_ACCESS_KEY_ID and KAMUBASE_REPLICA_SECRET_ACCESS_KEY (env KB_SECRET_...) must both be set");
  }
  return {
    type: "s3",
    bucket,
    path,
    endpoint: endpoint.replace(/\/$/, ""),
    region: env.KAMUBASE_REPLICA_REGION || "auto",
    "access-key-id": keyId,
    "secret-access-key": key,
  };
}

function retentionHours() {
  const days = Number(env.KAMUBASE_REPLICA_RETENTION_DAYS || 7);
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("KAMUBASE_REPLICA_RETENTION_DAYS must be a whole number of days, 1 to 90");
  return days * 24;
}

/**
 * Litestream's config. The settings and why are in AGENTS.md ("Continuous
 * backup"); in short: changes leave the machine within 5 seconds, a snapshot
 * a day, restore points every 5 s for the last 5 minutes and every 30 s
 * back to the retention, and the final sync on a stop bounded well inside
 * the machine's kill timeout.
 */
function litestreamConfig(replica, socket) {
  return {
    logging: { level: "info", stderr: true },
    "shutdown-sync-timeout": "10s",
    "shutdown-sync-interval": "500ms",
    socket: socket ? { enabled: true, path: socket, permissions: 0o600 } : undefined,
    snapshot: { interval: "24h", retention: `${retentionHours()}h` },
    dbs: [
      {
        path: dbPath,
        // A burst of writes may grow the WAL up to this before Litestream
        // truncates it (its default is ~500 MB, too much for a 1 GB volume).
        "truncate-page-n": 16384,
        // 5 s, not Litestream's 1 s: a stop or a crash loses nothing either
        // way (the WAL stays on the volume and goes out on the next start),
        // only losing the volume itself does; and an app that writes all day
        // makes one upload per interval, which is what the bucket bills.
        replica: { ...replica, "sync-interval": "5s" },
      },
    ],
  };
}

/** Runs a litestream command with the config on stdin; its output goes to stderr. */
function litestream(args, config, timeout) {
  const r = spawnSync("litestream", [...args.slice(0, 1), "-config", "-", "-no-expand-env", ...args.slice(1)], {
    input: JSON.stringify(config),
    stdio: ["pipe", 2, 2],
    timeout,
  });
  if (r.error) return `could not run litestream (${r.error.code ?? r.error.message})`;
  if (r.status !== 0) return r.signal ? `litestream ${args[0]} was stopped (${r.signal})` : `litestream ${args[0]} failed (exit ${r.status})`;
  return null;
}

function fsyncDir(dir) {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function writeAtomic(file, text) {
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600 });
  const fd = openSync(tmp, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, file);
  fsyncDir(dataDir);
}

function readRestoreState() {
  try {
    return JSON.parse(readFileSync(RESTORE_STATE, "utf8"));
  } catch {
    return null;
  }
}

/**
 * The point to restore to, as Litestream takes it, or "latest". An ISO time
 * with a zone, not in the future.
 */
function restoreTarget(value) {
  const v = (value ?? "").trim();
  if (v === "" || v === "latest") return "latest";
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/.test(v)) return { error: "KAMUBASE_RESTORE_TIMESTAMP is not an ISO time with a zone (2026-12-07T09:30:00Z)" };
  const t = new Date(v);
  if (Number.isNaN(t.getTime())) return { error: "KAMUBASE_RESTORE_TIMESTAMP is not a valid time" };
  if (t.getTime() > Date.now() + 60_000) return { error: "KAMUBASE_RESTORE_TIMESTAMP is in the future" };
  return t.toISOString();
}

/** Opens the file and runs integrity_check; null when it passes, else why not. */
function checkDatabase(file) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    const rows = db.prepare("PRAGMA integrity_check").all();
    if (rows.length !== 1 || Object.values(rows[0])[0] !== "ok") return "the restored database failed PRAGMA integrity_check";
    db.prepare("SELECT count(*) FROM sqlite_master").get();
    return null;
  } catch (err) {
    return `the restored database does not open (${err.message})`;
  } finally {
    db?.close();
  }
}

/**
 * A restore the platform asked for: once per KAMUBASE_RESTORE_ID. The old
 * database files are moved, never deleted, into before-restore/<time>-<id>/.
 * Any failure leaves the old database where it was.
 */
function restore(config) {
  const rawId = (env.KAMUBASE_RESTORE_ID ?? "").trim();
  if (!rawId) return;
  const id = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(rawId) ? rawId : null;
  const previous = readRestoreState();
  if (id && previous?.id === id) {
    log(`restore ${id} was ${previous.state} at ${previous.at}; not running it again`);
    return;
  }
  const at = new Date().toISOString();
  const record = (state, fields) => writeAtomic(RESTORE_STATE, `${JSON.stringify({ id: id ?? "invalid", state, at, ...fields })}\n`);
  const fail = (reason) => {
    log(`RESTORE FAILED: ${id ?? "(invalid id)"}: ${reason}. The app starts on the database it had.`);
    record("failed", { reason });
  };
  if (!id) return fail("KAMUBASE_RESTORE_ID must be 1-64 letters, digits, . _ - (starting with a letter or digit)");
  const target = restoreTarget(env.KAMUBASE_RESTORE_TIMESTAMP);
  if (typeof target === "object") return fail(target.error);

  log(`restore ${id}: restoring the replica as it was ${target === "latest" ? "most recently" : `before ${target}`}`);
  const work = join(dataDir, `.restore-${id}`);
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const restored = join(work, "app.db");
  try {
    const args = ["restore", "-o", restored, ...(target === "latest" ? [] : ["-timestamp", target]), dbPath];
    const failed = litestream(args, config, RESTORE_TIMEOUT_MS) ?? checkDatabase(restored);
    if (failed) return fail(failed);

    // The swap. Everything that makes up the old database moves together:
    // the file, its WAL and shared memory (a WAL may hold the newest
    // transactions), and Litestream's local state for it, which describes
    // the old file and would be wrong for the new one.
    const stamp = at.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const aside = join(dataDir, "before-restore", `${stamp}-${id}`);
    mkdirSync(aside, { recursive: true, mode: 0o700 });
    const moved = [];
    try {
      for (const name of ["app.db", "app.db-wal", "app.db-shm", ".app.db-litestream"]) {
        if (!existsSync(join(dataDir, name))) continue;
        renameSync(join(dataDir, name), join(aside, name));
        moved.push(name);
      }
      renameSync(restored, dbPath);
      fsyncDir(dataDir);
    } catch (err) {
      for (const name of moved.reverse()) {
        try {
          renameSync(join(aside, name), join(dataDir, name));
        } catch (back) {
          log(`could not move ${name} back from ${aside}: ${back.message}`);
        }
      }
      return fail(`could not put the restored database in place (${err.message})`);
    }
    record("done", { target, keptIn: relative(dataDir, aside) });
    log(`restore ${id} done; the database from before is kept in ${aside}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function main() {
  let replica;
  let config;
  try {
    replica = replicaSettings();
    config = litestreamConfig(replica, env.KAMUBASE_REPLICATION_SOCKET);
  } catch (err) {
    log(`replication settings: ${err.message}`);
    process.exit(2);
  }
  mkdirSync(dataDir, { recursive: true });

  // What the local state was made against. A different replica, or a start
  // without replication in between (the marker is removed then), makes it
  // stale: Litestream then starts over with a snapshot.
  const fingerprint = `${replica.type} ${replica.endpoint ?? ""} ${replica.bucket ?? ""} ${replica.path}\n`;
  let previous = null;
  try {
    previous = readFileSync(REPLICA_MARKER, "utf8");
  } catch {}
  if (previous !== fingerprint && existsSync(metaDir)) {
    log("the replica changed or replication was off since the last start: clearing Litestream's local state");
    const failed = litestream(["reset", dbPath], config, 60_000);
    if (failed) {
      log(`${failed}; removing ${metaDir} instead`);
      rmSync(metaDir, { recursive: true, force: true });
    }
  }

  restore(config);

  writeAtomic(REPLICA_MARKER, fingerprint);
  process.stdout.write(JSON.stringify(config));
}

main();
