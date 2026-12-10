// The Node host (see ../host.ts): an instance on a server, with the volume,
// node:sqlite, a child process for the SQL box and real sockets. This
// folder is the only part of src/ that may use Node's APIs.

import { AsyncLocalStorage } from "node:async_hooks";
import { fork } from "node:child_process";
import { createHash, createHmac, randomUUID, verify, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { closeSync, createReadStream, createWriteStream, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeFileSync, writeSync } from "node:fs";
import { mkdir, rename, rm, stat, unlink } from "node:fs/promises";
import { request, type Server as HttpServer } from "node:http";
import { isIP } from "node:net";
import { dirname, join, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { fileURLToPath } from "node:url";
import { deflateSync, gzipSync } from "node:zlib";
import { serve } from "@hono/node-server";
import { HTTPException } from "hono/http-exception";
import { type Download, FileKeyClash, FileTooLarge, FileTooShort, type Host, type LocalFiles, type RequestContext } from "../host.ts";
import { SQL_HEAP_MB } from "../sql.ts";
import type { SqlResult } from "../sqlbox.ts";
import { isPrivateAddress, openSmtp, resolveMailHost } from "./smtp.ts";

const code = (err: unknown) => (err as NodeJS.ErrnoException).code;

/** A file sent as a download: opened, then unlinked, so nothing stays on the volume. */
async function sendFile(file: string): Promise<Download> {
  const size = statSync(file).size;
  const stream = createReadStream(file);
  await once(stream, "open");
  await unlink(file);
  const done = new Promise<void>((resolve) => stream.once("close", () => resolve()));
  return { size, body: Readable.toWeb(stream) as ReadableStream<Uint8Array>, done };
}

/** Files on the volume under `root` (`<data dir>/files/`). */
function volumeFiles(root: string): LocalFiles {
  root = resolve(root);
  // Keys never start with ".", so this folder cannot collide with a stored file.
  const tmpDir = join(root, ".tmp");
  const pathOf = (key: string) => {
    const path = resolve(root, key);
    // The caller's key check already rules out traversal; this is the second lock.
    if (!path.startsWith(root + sep)) throw new HTTPException(400, { message: "Bad file key" });
    return path;
  };
  return {
    async size(key) {
      const info = await stat(pathOf(key)).catch(() => null);
      return info?.isFile() ? info.size : null;
    },
    read(key, start, end) {
      // Streamed from disk: videos are far too big to hold in memory.
      return Readable.toWeb(createReadStream(pathOf(key), { start, end })) as ReadableStream<Uint8Array>;
    },
    async write(key, body, maxBytes, exactBytes) {
      const path = pathOf(key);
      await mkdir(tmpDir, { recursive: true });
      const tmp = join(tmpDir, randomUUID());
      let size = 0;
      const limit = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          size += chunk.length;
          if (size > maxBytes) done(new FileTooLarge());
          else done(null, chunk);
        },
      });
      try {
        const source = body ? Readable.fromWeb(body as NodeReadableStream) : Readable.from([]);
        await pipeline(source, limit, createWriteStream(tmp, { flags: "wx" }));
        if (exactBytes !== undefined && size !== exactBytes) throw new FileTooShort();
        // Written aside and renamed in, so a reader never sees a half-written file.
        await mkdir(dirname(path), { recursive: true });
        await rename(tmp, path);
      } catch (err) {
        await rm(tmp, { force: true });
        const c = code(err);
        if (c === "ENOTDIR" || c === "EISDIR" || c === "EEXIST") throw new FileKeyClash();
        throw err;
      }
      return size;
    },
    async remove(key) {
      try {
        await unlink(pathOf(key));
      } catch (err) {
        const c = code(err);
        if (c !== "ENOENT" && c !== "ENOTDIR" && c !== "EISDIR" && c !== "EPERM") throw err;
      }
    },
  };
}

/** How long one answer from Litestream may take. */
const LITESTREAM_TIMEOUT_MS = 1_000;

/** The time Litestream last finished uploading to the replica (its control socket's /list), or null. */
function litestreamLastSync(socketPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    const req = request({ socketPath, path: "/list", timeout: LITESTREAM_TIMEOUT_MS }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        body += chunk;
        if (body.length > 64 * 1024) req.destroy();
      });
      res.on("end", () => {
        try {
          const list = JSON.parse(body) as { databases?: { path?: string; last_sync_at?: string }[] };
          const db = list.databases?.find((d) => d.path?.endsWith("/app.db"));
          const t = db?.last_sync_at ? new Date(db.last_sync_at) : null;
          resolve(t && !Number.isNaN(t.getTime()) ? t.toISOString() : null);
        } catch {
          resolve(null);
        }
      });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => resolve(null));
    req.end();
  });
}

/**
 * Runs the SQL box's query in a child process (sqlworker.ts). A process,
 * not a worker thread: terminating a thread does not stop SQLite inside a
 * step (a long join kept a core busy for minutes after the answer), while
 * SIGKILL ends the process at once. Resolves only once the child is gone.
 */
function runReadOnlySql(job: Parameters<Host["runReadOnlySql"]>[0], options: Parameters<Host["runReadOnlySql"]>[1]): Promise<SqlResult> {
  return new Promise((resolve) => {
    // No inherited flags (a test runner's) and no environment: the child needs neither, and the secrets stay here.
    // The heap cap fits the smallest machine (256 MB, shared with the app): a
    // query whose rows outgrow it ends the child, not the instance, and is
    // answered "The query stopped."
    const child = fork(fileURLToPath(new URL("./sqlworker.js", import.meta.url)), [], {
      execArgv: [`--max-old-space-size=${SQL_HEAP_MB}`],
      env: {},
      serialization: "advanced",
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    if (child.pid !== undefined) options.onSpawn?.(child.pid);
    let answer: SqlResult | null = null;
    const settle = (r: SqlResult) => {
      answer ??= r;
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    };
    const timer = setTimeout(() => settle({ ok: false, error: `The query ran over ${options.timeoutMs / 1000} seconds and was stopped.` }), options.timeoutMs);
    child.once("message", (m: SqlResult) => settle(m));
    child.once("error", (err) => settle({ ok: false, error: err.message }));
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(answer ?? { ok: false, error: "The query stopped." });
    });
    child.send(job);
  });
}

export const nodeHost: Host = {
  name: "node",

  env: () => process.env,
  serve(fetch, o) {
    const server = serve(
      {
        fetch,
        port: o.port,
        hostname: o.hostname,
        serverOptions: {
          headersTimeout: o.limits.headersTimeout,
          requestTimeout: o.limits.requestTimeout,
          keepAliveTimeout: o.limits.keepAliveTimeout,
          connectionsCheckingInterval: o.limits.connectionsCheckingInterval,
          maxHeaderSize: o.limits.maxHeaderSize,
        },
      },
      (info) => o.onListening(info.port),
    );
    // Idle sockets (no byte either way): server.timeout is not a constructor option.
    (server as HttpServer).setTimeout(o.limits.socketTimeout);
    return {
      server,
      close() {
        server.close();
        // close() only stops new connections: a kept-alive one would go on being
        // served by this app after its database is closed (a 500 for the client).
        // Dropped, the client connects again, to whatever listens next.
        (server as HttpServer).closeAllConnections();
      },
    };
  },
  onStop(stop) {
    // Fly stops idle machines with SIGINT/SIGTERM.
    for (const signal of ["SIGINT", "SIGTERM"] as const) {
      process.once(signal, () => {
        void stop().finally(() => process.exit(0));
      });
    }
  },
  requestContext<T>(): RequestContext<T> {
    const store = new AsyncLocalStorage<T>();
    return { run: <R>(value: T, fn: () => R): R => store.run(value, fn), get: () => store.getStore() };
  },

  openDatabase(path, options = {}) {
    if (path !== ":memory:" && !options.readOnly) mkdirSync(dirname(path), { recursive: true });
    return new DatabaseSync(path, { readOnly: options.readOnly ?? false });
  },
  runReadOnlySql,
  async snapshot(db, dataDir, scrub) {
    const file = join(dataDir, `.snapshot-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
    try {
      db.prepare("VACUUM INTO ?").run(file);
      const copy = new DatabaseSync(file);
      try {
        scrub(copy);
      } finally {
        copy.close();
      }
      return await sendFile(file);
    } finally {
      await unlink(file).catch(() => {});
    }
  },

  files: {
    list(dir) {
      try {
        return readdirSync(dir, { withFileTypes: true })
          .filter((e) => e.isFile())
          .map((e) => e.name)
          .sort();
      } catch (err) {
        if (code(err) === "ENOENT") return null;
        throw err;
      }
    },
    read(path) {
      try {
        return new Uint8Array(readFileSync(path));
      } catch (err) {
        if (code(err) === "ENOENT") return null;
        throw err;
      }
    },
    create(path, data) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data, { mode: 0o600, flag: "wx" });
    },
    size(path) {
      try {
        return statSync(path).size;
      } catch {
        return 0;
      }
    },
  },
  localFiles: volumeFiles,
  async spool(dir, prefix, chunks) {
    const file = join(dir, `.${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}`);
    const fd = openSync(file, "wx", 0o600);
    try {
      try {
        for (const chunk of chunks) writeSync(fd, chunk);
      } finally {
        closeSync(fd);
      }
      return await sendFile(file);
    } finally {
      await unlink(file).catch(() => {});
    }
  },

  smtp: { open: openSmtp, resolveMailHost, isPrivateAddress },
  litestreamLastSync,
  verifyCertificateSignature(pem, algorithm, data, signature, now) {
    const cert = new X509Certificate(pem);
    if (now < new Date(cert.validFrom) || now > new Date(cert.validTo)) return "not-valid-now";
    return verify(algorithm, data, cert.publicKey, signature) ? "ok" : "bad-signature";
  },

  crypto: {
    sha256: (data) => createHash("sha256").update(data).digest(),
    hmacSha256: (key, data) => createHmac("sha256", key).update(data).digest(),
  },
  gzip: (data) => new Uint8Array(gzipSync(data, { level: 9 })),
  deflate: (data) => new Uint8Array(deflateSync(data)),
  isIP: (value) => isIP(value) as 0 | 4 | 6,
  path: (location) => (typeof location === "string" ? location : fileURLToPath(location)),
};
