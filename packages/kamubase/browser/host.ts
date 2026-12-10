// The browser host (see ../src/host.ts): the library in a dedicated browser
// worker, Studio's preview of an app. What it does in place of a server:
//
//   - SQLite: SQLite WASM (sqlite.ts), in OPFS when the preview persists,
//     else in memory. The SQL box runs on a second, read-only connection in
//     the same worker, with the same authorizer and value length limit; its
//     time limit is SQLite's progress handler (a server kills a process).
//   - Files: the file tree the worker was booted with (the library's public/
//     and package.json, the repo's src/, migrations/, public/), held in
//     memory; what the app writes to its data folder stays in memory too.
//     `app.storage` without a bucket: OPFS when persisting, else memory.
//   - Snapshots and CSV exports: built in memory.
//   - Crypto: @noble/hashes for the synchronous SHA-256 and HMAC; the rest
//     of the library uses Web Crypto as on Node.
//   - Mail: never sent. Every message lands in the outbox (`onMail`), which
//     the editor shows, and in the console as the log mailer writes it.
//   - Not available, said so with NotInPreview (a 501 page or JSON): the
//     customer's own SMTP server, Amazon SNS feedback, Litestream.
//   - gzip: none (assets go uncompressed; a service worker's Response is
//     never decoded by the browser anyway).
//   - Request context: one value at a time, right because the runtime
//     answers one request at a time (runtime.ts).

import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import type { ServerType } from "@hono/node-server";
import type { DatabaseSync as NodeDatabaseSync } from "node:sqlite";
import type { EmailMessage } from "../src/email.ts";
import { type Download, FileKeyClash, FileTooLarge, FileTooShort, type Host, type LocalFiles, NotInPreview, type RequestContext } from "../src/host.ts";
import { runSqlJob, SQL_MAX_VALUE_LENGTH } from "../src/sqlbox.ts";
import { databaseBytes, DatabaseSync } from "./sqlite.ts";

type Handler = (request: Request) => Response | Promise<Response>;

export interface BrowserHostOptions {
  env: Record<string, string | undefined>;
  /** The file tree: absolute posix path to bytes. */
  files: Map<string, Uint8Array>;
  /** OPFS folder name for `app.storage` when the preview persists; null keeps files in memory. */
  persist: string | null;
  /** Each message the app sends. */
  onMail(message: EmailMessage): void;
  /** `app.listen()`: the fetch handler the runtime answers requests with (null on close). */
  onServe(handler: Handler | null): void;
  /** What a stop (the runtime's `stop()`) runs. */
  onStop(stop: () => Promise<void>): void;
}

const encoder = new TextEncoder();
const bytesOf = (d: string | Uint8Array) => (typeof d === "string" ? encoder.encode(d) : d);

/** A body of bytes, read once. */
function download(bytes: Uint8Array): Download {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return { size: bytes.byteLength, body, done: Promise.resolve() };
}

/** A zlib stream of stored (uncompressed) deflate blocks: valid PNG image data, just not smaller. */
function storedDeflate(data: Uint8Array): Uint8Array {
  const blocks = Math.max(1, Math.ceil(data.length / 65535));
  const out = new Uint8Array(2 + blocks * 5 + data.length + 4);
  out[0] = 0x78;
  out[1] = 0x01;
  let o = 2;
  for (let i = 0; i < blocks; i++) {
    const chunk = data.subarray(i * 65535, (i + 1) * 65535);
    out[o++] = i === blocks - 1 ? 1 : 0;
    out[o++] = chunk.length & 0xff;
    out[o++] = chunk.length >> 8;
    out[o++] = ~chunk.length & 0xff;
    out[o++] = (~chunk.length >> 8) & 0xff;
    out.set(chunk, o);
    o += chunk.length;
  }
  let a = 1;
  let b = 0;
  for (const x of data) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  new DataView(out.buffer).setUint32(o, ((b << 16) | a) >>> 0);
  return out;
}

/** Node's net.isIP: a dotted quad without leading zeros, or an IPv6 address the URL parser takes. */
function isIP(value: string): 0 | 4 | 6 {
  if (/^((25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]\d|\d)$/.test(value)) return 4;
  if (!/^[0-9A-Fa-f:.]+$/.test(value) || !value.includes(":")) return 0;
  try {
    new URL(`http://[${value}]/`);
    return 6;
  } catch {
    return 0;
  }
}

/** The file tree as folders: `list`, `read`, `create`, `size`. */
function treeFiles(tree: Map<string, Uint8Array>): Host["files"] {
  const norm = (path: string) => (path.length > 1 ? path.replace(/\/+$/, "") : path);
  return {
    list(dir) {
      const prefix = norm(dir) === "/" ? "/" : `${norm(dir)}/`;
      const names: string[] = [];
      let any = false;
      for (const key of tree.keys()) {
        if (!key.startsWith(prefix)) continue;
        any = true;
        const rest = key.slice(prefix.length);
        if (!rest.includes("/")) names.push(rest);
      }
      return any ? names.sort() : null;
    },
    read: (path) => tree.get(norm(path)) ?? null,
    create(path, data) {
      const key = norm(path);
      if (tree.has(key)) throw new Error(`EEXIST: file already exists, open '${key}'`);
      tree.set(key, encoder.encode(data));
    },
    size: (path) => tree.get(norm(path))?.byteLength ?? databaseBytes(norm(path)),
  };
}

/** Reads `body` whole, stopping past `maxBytes`. */
async function readAll(body: ReadableStream<Uint8Array> | null, maxBytes: number): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  if (body) {
    const reader = body.getReader();
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      size += r.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new FileTooLarge();
      }
      chunks.push(r.value);
    }
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

/** `app.storage`'s bytes in memory, with a filesystem's rule that "a" and "a/b" cannot both be files. */
function memoryFiles(): LocalFiles {
  const files = new Map<string, Uint8Array>();
  const clashes = (key: string) => [...files.keys()].some((k) => k.startsWith(`${key}/`) || key.startsWith(`${k}/`));
  return {
    size: async (key) => files.get(key)?.byteLength ?? null,
    read(key, start, end) {
      const bytes = files.get(key);
      if (!bytes) throw new Error(`${key} is gone`);
      return download(bytes.slice(start, end + 1)).body;
    },
    async write(key, body, maxBytes, exactBytes) {
      const bytes = await readAll(body, maxBytes);
      if (exactBytes !== undefined && bytes.byteLength !== exactBytes) throw new FileTooShort();
      if (clashes(key)) throw new FileKeyClash();
      files.set(key, bytes);
      return bytes.byteLength;
    },
    remove: async (key) => void files.delete(key),
  };
}

/** `app.storage`'s bytes in OPFS, under the folder `name`. */
function opfsFiles(name: string): LocalFiles {
  const root = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  const isMissing = (err: unknown) => err instanceof DOMException && (err.name === "NotFoundError" || err.name === "TypeMismatchError");
  const placeOf = async (key: string, create: boolean) => {
    const parts = key.split("/");
    const file = parts.pop()!;
    let dir = await root();
    for (const p of parts) dir = await dir.getDirectoryHandle(p, { create });
    return { dir, file };
  };
  const fileOf = async (key: string): Promise<File | null> => {
    try {
      const { dir, file } = await placeOf(key, false);
      return await (await dir.getFileHandle(file)).getFile();
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  };
  return {
    size: async (key) => (await fileOf(key))?.size ?? null,
    read(key, start, end) {
      let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      return new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (!reader) {
            const file = await fileOf(key);
            if (!file) throw new Error(`${key} is gone`);
            reader = (file.slice(start, end + 1).stream() as ReadableStream<Uint8Array>).getReader();
          }
          const r = await reader.read();
          if (r.done) controller.close();
          else controller.enqueue(r.value);
        },
      });
    },
    async write(key, body, maxBytes, exactBytes) {
      // Whole in memory first (the limit is checked as it arrives), then one
      // createWritable(), which writes a swap file and moves it in on close.
      const bytes = await readAll(body, maxBytes);
      if (exactBytes !== undefined && bytes.byteLength !== exactBytes) throw new FileTooShort();
      let handle: FileSystemFileHandle;
      try {
        const { dir, file } = await placeOf(key, true);
        handle = await dir.getFileHandle(file, { create: true });
      } catch (err) {
        // A folder where the file would go, or a file where a folder would.
        if (err instanceof DOMException && err.name === "TypeMismatchError") throw new FileKeyClash();
        throw err;
      }
      const out = await handle.createWritable();
      await out.write(bytes as Uint8Array<ArrayBuffer>);
      await out.close();
      return bytes.byteLength;
    },
    async remove(key) {
      try {
        const { dir, file } = await placeOf(key, false);
        await dir.removeEntry(file);
      } catch (err) {
        if (!isMissing(err) && !(err instanceof DOMException && err.name === "InvalidModificationError")) throw err;
      }
    },
  };
}

export function createBrowserHost(o: BrowserHostOptions): Host {
  let snapshots = 0;
  const asNode = (db: DatabaseSync) => db as unknown as NodeDatabaseSync;
  return {
    name: "browser",

    env: () => o.env,
    serve(fetch, options) {
      o.onServe((request) => fetch(request));
      queueMicrotask(() => options.onListening(0));
      // No socket: what listen() gives back only closes.
      const server = { close() {}, listening: true, address: () => null } as unknown as ServerType;
      return { server, close: () => o.onServe(null) };
    },
    onStop: (stop) => o.onStop(stop),
    requestContext<T>(): RequestContext<T> {
      let current: T | undefined;
      return {
        run<R>(value: T, fn: () => R): R {
          const before = current;
          current = value;
          let r: R;
          try {
            r = fn();
          } catch (err) {
            current = before;
            throw err;
          }
          if (r instanceof Promise) {
            return r.finally(() => {
              current = before;
            }) as R;
          }
          current = before;
          return r;
        },
        get: () => current,
      };
    },

    openDatabase: (path, options = {}) => asNode(new DatabaseSync(path, { readOnly: options.readOnly })),
    async runReadOnlySql(job, options) {
      let timedOut = false;
      const deadline = performance.now() + options.timeoutMs;
      let db: DatabaseSync;
      try {
        db = new DatabaseSync(job.file, { readOnly: true, maxLength: SQL_MAX_VALUE_LENGTH });
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
      db.setProgressHandler(() => (timedOut ||= performance.now() > deadline));
      const result = runSqlJob(asNode(db), job);
      return timedOut ? { ok: false, error: `The query ran over ${options.timeoutMs / 1000} seconds and was stopped.` } : result;
    },
    async snapshot(db, _dataDir, scrub) {
      // A named in-memory database that the VACUUM INTO fills while this connection holds it open.
      const name = `file:/kamubase-snapshot-${++snapshots}?vfs=memdb`;
      const copy = new DatabaseSync(name);
      try {
        db.prepare("VACUUM INTO ?").run(name);
        scrub(asNode(copy));
        return download(copy.serialize());
      } finally {
        copy.close();
      }
    },

    files: treeFiles(o.files),
    localFiles: () => (o.persist ? opfsFiles(`kamubase-${o.persist}-files`) : memoryFiles()),
    async spool(_dir, _prefix, chunks) {
      const parts: Uint8Array[] = [];
      let size = 0;
      for (const chunk of chunks) {
        const b = encoder.encode(chunk);
        parts.push(b);
        size += b.byteLength;
      }
      const out = new Uint8Array(size);
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.byteLength;
      }
      return download(out);
    },

    smtp: {
      open: async () => {
        throw new NotInPreview("own-mail");
      },
      resolveMailHost: async () => {
        throw new NotInPreview("own-mail");
      },
      isPrivateAddress: () => {
        throw new NotInPreview("own-mail");
      },
    },
    litestreamLastSync: async () => {
      throw new NotInPreview("replication");
    },
    verifyCertificateSignature: () => {
      throw new NotInPreview("sns");
    },
    sendEmail: async (message) => {
      console.log(`kamubase: email to ${message.to}: ${message.subject} (preview: not sent)\n${message.text}`);
      o.onMail(message);
    },

    crypto: {
      sha256: (data) => sha256(bytesOf(data)),
      hmacSha256: (key, data) => hmac(sha256, bytesOf(key), bytesOf(data)),
    },
    gzip: () => null,
    deflate: storedDeflate,
    isIP,
    path: (location) => {
      if (typeof location === "string") return location;
      if (location.protocol !== "file:") throw new TypeError(`Not a file: URL: ${location.href}`);
      return decodeURIComponent(location.pathname);
    },
  };
}
