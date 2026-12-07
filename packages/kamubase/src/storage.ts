import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat, unlink } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { AwsClient } from "aws4fetch";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { type Config, DEFAULT_MAX_UPLOAD_BYTES, type S3Config } from "./config.ts";

export interface UploadUrlOptions {
  /** The upload must send exactly this Content-Type header; it is part of the signature. */
  contentType: string;
  /** Seconds the URL stays valid. Default 3600, at most 7 days. */
  expiresIn?: number;
  /**
   * The upload must be exactly this many bytes; it is part of the signature
   * (S3: the signed `content-length` header; the volume: checked as it is
   * written). The browser sets the header itself from the file it sends.
   */
  contentLength?: number;
}

export interface DownloadUrlOptions {
  /** Seconds the URL stays valid. Default 3600, at most 7 days. */
  expiresIn?: number;
}

export interface Storage {
  /** A presigned URL the browser PUTs the file to directly. */
  uploadUrl(key: string, options: UploadUrlOptions): Promise<string>;
  /** A presigned GET URL; works as `<video src>`, Range requests included. */
  downloadUrl(key: string, options?: DownloadUrlOptions): Promise<string>;
  /** Removes the file. A missing file is not an error. */
  delete(key: string): Promise<void>;
  /** What is stored, newest first: at most 1000 files (the control plane's Files view). */
  list(): Promise<FileEntry[]>;
}

export interface FileEntry {
  key: string;
  size: number;
  /** ISO time of the last write. */
  modified: string;
}

const LIST_MAX = 1000;
const xmlText = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

const DEFAULT_EXPIRES_IN = 3600;
// S3 SigV4 presigned URLs cannot outlive 7 days; the local backend keeps the same limit.
const MAX_EXPIRES_IN = 7 * 24 * 3600;
const KEY_LENGTH_MAX = 501;
// Every path segment starts with a letter or digit: no "..", ".", empty
// segments or dotfiles, so a key can never leave the files folder or hit
// the temp folder.
const KEY_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Content types the local backend serves as they were uploaded, inline:
 * media and plain text, which a page can only show. Anything else (HTML,
 * SVG, JavaScript, CSS, JSON, XML, an unknown type) is served as an
 * `application/octet-stream` attachment. The files are on the instance's own
 * origin, whose CSP allows `script-src 'self'` and `style-src 'self'`; the
 * sandbox CSP on the file answers a navigation, but not a `<script src>` or
 * `<link rel=stylesheet>` of another page, which `nosniff` blocks only when
 * the type is not a script or style type.
 */
const INLINE_TYPE = /^(image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon)|video\/[a-z0-9.+-]+|audio\/[a-z0-9.+-]+|text\/plain|application\/pdf|font\/[a-z0-9.+-]+)$/;

/** How a stored content type is served from the instance's own origin: as is (media) or as a download. */
export function servedType(stored: string): { type: string; attachment: boolean } {
  const bare = stored.split(";")[0]!.trim().toLowerCase();
  return INLINE_TYPE.test(bare) ? { type: stored, attachment: false } : { type: "application/octet-stream", attachment: true };
}

export function isValidKey(key: string): boolean {
  return typeof key === "string" && key.length <= KEY_LENGTH_MAX && key.split("/").every((s) => KEY_SEGMENT.test(s));
}

function checkKey(key: string): void {
  if (!isValidKey(key)) throw new HTTPException(400, { message: "Bad file key" });
}

function checkExpiresIn(expiresIn: number | undefined): number {
  const seconds = expiresIn ?? DEFAULT_EXPIRES_IN;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > MAX_EXPIRES_IN) {
    throw new Error(`expiresIn must be a whole number of seconds between 1 and ${MAX_EXPIRES_IN}`);
  }
  return seconds;
}

function checkContentLength(contentLength: number | undefined): void {
  if (contentLength !== undefined && (!Number.isSafeInteger(contentLength) || contentLength < 0)) {
    throw new Error("contentLength must be a whole number of bytes");
  }
}

function checkContentType(contentType: string): void {
  if (typeof contentType !== "string" || !/^[\x21-\x7e][\x20-\x7e]{0,199}$/.test(contentType)) {
    throw new Error("contentType must be a non-empty printable string");
  }
}

export interface S3Keys {
  accessKeyId?: string;
  secretAccessKey?: string;
}

/**
 * Tigris and other S3-compatible stores, presigned with SigV4 query
 * parameters. `keys` is called at every use (the secrets, then plain env);
 * while they are missing every call fails with an error saying so.
 */
export function createS3Storage(
  s3: S3Config,
  keys: () => S3Keys = () => ({ accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey }),
): Storage {
  const clientOf = () => {
    const { accessKeyId, secretAccessKey } = keys();
    if (!accessKeyId || !secretAccessKey) {
      throw new Error(
        `kamubase: bucket ${s3.bucket} is configured but the secrets AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are not both set`,
      );
    }
    // Cheap to build: it only holds the keys, and caching it would keep a rotated key.
    return new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: s3.region });
  };
  const endpoint = new URL(s3.endpoint);
  // Virtual-hosted style (bucket in the hostname), which Tigris documents for presigned URLs.
  const objectUrl = (key: string) => new URL(`${endpoint.protocol}//${s3.bucket}.${endpoint.host}/${key}`);
  const presign = async (method: string, key: string, expiresIn: number, headers: Record<string, string> = {}) => {
    const url = objectUrl(key);
    url.searchParams.set("X-Amz-Expires", String(expiresIn));
    // allHeaders signs content-type too, so an upload cannot change the type it was granted.
    const signed = await clientOf().sign(url, { method, headers, aws: { signQuery: true, allHeaders: true } });
    return signed.url;
  };
  return {
    async uploadUrl(key, options) {
      checkKey(key);
      checkContentType(options.contentType);
      checkContentLength(options.contentLength);
      const headers: Record<string, string> = { "content-type": options.contentType };
      if (options.contentLength !== undefined) headers["content-length"] = String(options.contentLength);
      return presign("PUT", key, checkExpiresIn(options.expiresIn), headers);
    },
    async downloadUrl(key, options = {}) {
      checkKey(key);
      return presign("GET", key, checkExpiresIn(options.expiresIn));
    },
    async delete(key) {
      checkKey(key);
      const res = await clientOf().fetch(objectUrl(key), { method: "DELETE" });
      if (!res.ok && res.status !== 404) {
        throw new Error(`kamubase: deleting ${key} from the bucket failed: ${res.status} ${await res.text()}`);
      }
    },
    async list() {
      const url = new URL(`${endpoint.protocol}//${s3.bucket}.${endpoint.host}/`);
      url.searchParams.set("list-type", "2");
      url.searchParams.set("max-keys", String(LIST_MAX));
      const res = await clientOf().fetch(url);
      if (!res.ok) throw new Error(`kamubase: listing the bucket failed: ${res.status}`);
      const body = await res.text();
      const files: FileEntry[] = [];
      for (const m of body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
        const part = m[1]!;
        const key = /<Key>([\s\S]*?)<\/Key>/.exec(part)?.[1];
        if (key === undefined) continue;
        files.push({
          key: xmlText(key),
          size: Number(/<Size>(\d+)<\/Size>/.exec(part)?.[1] ?? 0),
          modified: /<LastModified>([^<]+)<\/LastModified>/.exec(part)?.[1] ?? "",
        });
      }
      return files.sort((a, b) => b.modified.localeCompare(a.modified));
    },
  };
}

export interface LocalStorage {
  storage: Storage;
  /** Serves `GET`/`HEAD`/`PUT /_files/<key>` for signed URLs only. */
  handle(c: Context): Promise<Response>;
}

class TooLarge extends Error {}
class ShortUpload extends Error {}

/**
 * Files on the volume under `<dataDir>/files/`, served by the instance
 * itself. URLs carry an expiry and an HMAC over method, key, expiry and (for
 * uploads) the content type, mirroring what an S3 presigned URL grants.
 */
export function createLocalStorage(db: DatabaseSync, config: Config, authSecret: string): LocalStorage {
  const root = resolve(config.dataDir, "files");
  // Keys never start with ".", so this folder cannot collide with a stored file.
  const tmpDir = join(root, ".tmp");
  const maxBytes = config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  // A key of its own, so a file URL signature is never usable as anything else Better Auth signs.
  const signingKey = createHmac("sha256", authSecret).update("kamubase-files").digest();

  // Content type is kept here because local files have no metadata of their own.
  db.exec(
    `CREATE TABLE IF NOT EXISTS _kamubase_files (
       key TEXT PRIMARY KEY,
       content_type TEXT NOT NULL,
       size INTEGER NOT NULL,
       updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
     )`,
  );
  const typeOf = db.prepare("SELECT content_type FROM _kamubase_files WHERE key = ?");
  const record = db.prepare(
    `INSERT INTO _kamubase_files (key, content_type, size) VALUES (?, ?, ?)
       ON CONFLICT (key) DO UPDATE SET content_type = excluded.content_type, size = excluded.size,
         updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
  );
  const forget = db.prepare("DELETE FROM _kamubase_files WHERE key = ?");

  // A fixed upload size (`len`) is signed too; a URL without one signs what it always did.
  const sign = (method: string, key: string, exp: number, contentType: string, len?: number) =>
    createHmac("sha256", signingKey)
      .update(`${method}\n${key}\n${exp}\n${contentType}${len === undefined ? "" : `\n${len}`}`)
      .digest("base64url");

  const signedUrl = (method: string, key: string, expiresIn: number, contentType = "", len?: number) => {
    const exp = Math.floor(Date.now() / 1000) + expiresIn;
    const url = new URL(`/_files/${key}`, config.baseUrl);
    url.searchParams.set("exp", String(exp));
    if (len !== undefined) url.searchParams.set("len", String(len));
    url.searchParams.set("sig", sign(method, key, exp, contentType, len));
    return url.toString();
  };

  const pathOf = (key: string) => {
    const path = resolve(root, key);
    // isValidKey already rules out traversal; this is the second lock.
    if (!path.startsWith(root + sep)) throw new HTTPException(400, { message: "Bad file key" });
    return path;
  };

  const verify = (c: Context, method: string, key: string, contentType: string, len?: number) => {
    const exp = Number(c.req.query("exp"));
    const given = Buffer.from(c.req.query("sig") ?? "");
    const lenValid = len === undefined || Number.isSafeInteger(len);
    const wanted = Buffer.from(Number.isSafeInteger(exp) && lenValid ? sign(method, key, exp, contentType, len) : "");
    const valid = given.length === wanted.length && wanted.length > 0 && timingSafeEqual(given, wanted);
    if (!valid || exp < Date.now() / 1000) throw new HTTPException(403, { message: "Invalid or expired file link" });
  };

  const download = async (c: Context, key: string) => {
    verify(c, "GET", key, "");
    const path = pathOf(key);
    const info = await stat(path).catch(() => null);
    if (!info?.isFile()) throw new HTTPException(404, { message: "No such file" });
    const size = info.size;
    const served = servedType((typeOf.get(key) as { content_type: string } | undefined)?.content_type ?? "application/octet-stream");
    const headers = new Headers({
      "accept-ranges": "bytes",
      "content-type": served.type,
      "cache-control": "private, max-age=300",
      // Files are served from the instance's own origin, where the session
      // lives. An uploaded HTML or SVG file must never run as a page here.
      "content-security-policy": "default-src 'none'; sandbox",
      "x-content-type-options": "nosniff",
    });
    if (served.attachment) headers.set("content-disposition", `attachment; filename="${key.split("/").pop()}"`);
    let start = 0;
    let end = size - 1;
    let status = 200;
    const range = parseRange(c.req.header("range"), size);
    if (range === "unsatisfiable") {
      headers.set("content-range", `bytes */${size}`);
      return new Response(null, { status: 416, headers });
    }
    if (range) {
      ({ start, end } = range);
      status = 206;
      headers.set("content-range", `bytes ${start}-${end}/${size}`);
    }
    headers.set("content-length", String(end - start + 1));
    if (c.req.method === "HEAD" || end < start) return new Response(null, { status, headers });
    // Streamed from disk: videos are far too big to hold in memory.
    const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
    return new Response(body, { status, headers });
  };

  const upload = async (c: Context, key: string) => {
    const contentType = c.req.header("content-type") ?? "";
    const lenParam = c.req.query("len");
    const len = lenParam === undefined ? undefined : /^\d{1,15}$/.test(lenParam) ? Number(lenParam) : Number.NaN;
    verify(c, "PUT", key, contentType, len);
    const declared = Number(c.req.header("content-length") ?? 0);
    if (declared > maxBytes) throw new HTTPException(413, { message: "File is too large" });
    // A size fixed by the link: the body must be exactly that (as S3 holds a signed content-length).
    if (len !== undefined && (declared > len || len > maxBytes)) throw new HTTPException(413, { message: "File is too large" });
    const cap = len === undefined ? maxBytes : len;
    const path = pathOf(key);
    await mkdir(tmpDir, { recursive: true });
    const tmp = join(tmpDir, randomUUID());
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        size += chunk.length;
        if (size > cap) done(new TooLarge());
        else done(null, chunk);
      },
    });
    const body = c.req.raw.body;
    try {
      const source = body ? Readable.fromWeb(body as NodeReadableStream) : Readable.from([]);
      await pipeline(source, limit, createWriteStream(tmp, { flags: "wx" }));
      if (len !== undefined && size !== len) throw new ShortUpload();
      // Written aside and renamed in, so a reader never sees a half-written file.
      await mkdir(dirname(path), { recursive: true });
      await rename(tmp, path);
    } catch (err) {
      await rm(tmp, { force: true });
      if (err instanceof TooLarge) throw new HTTPException(413, { message: "File is too large" });
      if (err instanceof ShortUpload) throw new HTTPException(400, { message: "The upload is shorter than its link allows" });
      const code = (err as NodeJS.ErrnoException).code;
      // S3 allows both "a" and "a/b" as keys; a filesystem does not.
      if (code === "ENOTDIR" || code === "EISDIR" || code === "EEXIST") {
        throw new HTTPException(409, { message: "Key clashes with an existing file or folder" });
      }
      throw err;
    }
    record.run(key, contentType, size);
    return new Response(null, { status: 200 });
  };

  return {
    storage: {
      async uploadUrl(key, options) {
        checkKey(key);
        checkContentType(options.contentType);
        checkContentLength(options.contentLength);
        return signedUrl("PUT", key, checkExpiresIn(options.expiresIn), options.contentType, options.contentLength);
      },
      async downloadUrl(key, options = {}) {
        checkKey(key);
        return signedUrl("GET", key, checkExpiresIn(options.expiresIn));
      },
      async delete(key) {
        checkKey(key);
        try {
          await unlink(pathOf(key));
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EISDIR" && code !== "EPERM") throw err;
        }
        forget.run(key);
      },
      async list() {
        return (db.prepare(`SELECT key, size, updated_at AS modified FROM _kamubase_files ORDER BY updated_at DESC, key LIMIT ${LIST_MAX}`).all() as unknown as FileEntry[]).map(
          (r) => ({ key: r.key, size: r.size, modified: r.modified }),
        );
      },
    },
    async handle(c) {
      // The raw path, not a decoded one: a valid key has nothing to decode,
      // so anything percent-encoded is refused rather than interpreted.
      const key = new URL(c.req.url).pathname.slice("/_files/".length);
      checkKey(key);
      return c.req.method === "PUT" ? upload(c, key) : download(c, key);
    },
  };
}

/** One `bytes=` range. Several ranges are answered with the whole file, which HTTP allows. */
function parseRange(header: string | undefined, size: number): { start: number; end: number } | "unsatisfiable" | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return null;
  let start: number;
  let end: number;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0) return "unsatisfiable";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  if (start >= size || end < start) return "unsatisfiable";
  return { start, end };
}
