// What differs between the platforms the library runs on, in one interface.
// Everything else in src/ is plain TypeScript over Web APIs (fetch, Request,
// Response, Web Crypto, streams, URL), so it runs unchanged in Node and in a
// browser worker. Two implementations:
//
//   - src/node/: Node on an instance (node:sqlite, the volume, a child
//     process for the SQL box, SMTP sockets, Litestream's socket). The
//     package's entry (index.ts) installs it first thing.
//   - browser/ (not on npm): a dedicated browser worker, Studio's preview of
//     an app (SQLite WASM, OPFS or memory, @noble/hashes, mail collected for
//     a panel). Built into the release asset kamubase-browser.tar.gz.
//
// Only src/node/ may import node:* or use process/Buffer; test/platform-rule
// fails on anything else (type-only imports are allowed: they are erased).
// Never call host() while a module loads: in the browser the runtime is
// imported first and its host installed after, at boot.

import type { ServerType } from "@hono/node-server";
import type { DatabaseSync } from "node:sqlite";
import type { Env } from "./env.ts";
import type { EmailMessage, SendEmailOverride } from "./email.ts";
import type { SiteLang } from "./site.ts";
import type { SmtpConnection, SmtpOptions, SmtpSettings } from "./smtp.ts";
import type { SqlJob, SqlResult } from "./sqlbox.ts";
import type { ServerLimits } from "./config.ts";

export interface Host {
  /** `node`: an instance. `browser`: a browser worker (the editor's preview). */
  readonly name: "node" | "browser";

  // ---------- the process

  /** The environment (Node: process.env; the browser: what the worker was booted with). */
  env(): Env;
  /** Starts answering `fetch` (Node: an HTTP server on the port; the browser: the worker's request bridge). */
  serve(fetch: (request: Request, env?: unknown) => Response | Promise<Response>, options: ServeOptions): Served;
  /** `stop` runs when the platform stops the app (Node: SIGINT/SIGTERM, then the process exits). */
  onStop(stop: () => Promise<void>): void;
  /**
   * A value kept for the length of one request, across its awaits (the
   * request's language). Node: AsyncLocalStorage. The browser has no async
   * context yet: the value is set for the whole awaited `run`, which is
   * right only because the worker answers one request at a time.
   */
  requestContext<T>(): RequestContext<T>;

  // ---------- SQLite

  /** Opens the database file (or `:memory:`). The object speaks node:sqlite's API (`DatabaseSync`). */
  openDatabase(path: string, options?: { readOnly?: boolean }): DatabaseSync;
  /**
   * Runs one query of the control plane's SQL box on a read-only
   * connection of its own, with `sqlbox.ts`'s authorizer and limits, stopped
   * after `timeoutMs`. Node: a child process (killed at the limit). The
   * browser: a second connection in the same worker (SQLite's progress
   * handler stops it at the limit).
   */
  runReadOnlySql(job: SqlJob, options: { timeoutMs: number; onSpawn?(pid: number): void }): Promise<SqlResult>;
  /**
   * A consistent copy of the database (VACUUM INTO), passed to `scrub` to
   * strip live credentials and then sent as a download. Node: a file on the
   * volume, unlinked as soon as it is open. The browser: in memory.
   */
  snapshot(db: DatabaseSync, dataDir: string, scrub: (copy: DatabaseSync) => void): Promise<Download>;

  // ---------- files

  /** Small files: the data folder, migrations and the library's and app's assets. */
  readonly files: HostFiles;
  /** The bytes of `app.storage` without a bucket (`<data dir>/files/`). */
  localFiles(root: string): LocalFiles;
  /**
   * `chunks` written out in one go and then sent as a download (the control
   * plane's CSV exports). Node: a file on the volume, so only a piece is in
   * memory at a time. The browser: in memory.
   */
  spool(dir: string, prefix: string, chunks: Iterable<string>): Promise<Download>;

  // ---------- outside connections

  /** The customer's own SMTP server (outbound.ts). The browser has no sockets: NotInPreview("own-mail"). */
  readonly smtp: {
    open(settings: SmtpSettings, options: SmtpOptions): Promise<SmtpConnection>;
    resolveMailHost(host: string, port: number, allowPrivate: boolean, resolve?: (host: string) => Promise<string[]>): Promise<string>;
    isPrivateAddress(ip: string): boolean;
  };
  /** When Litestream last reached the replica (its control socket's /list), or null. The browser: NotInPreview("replication"). */
  litestreamLastSync(socketPath: string): Promise<string | null>;
  /**
   * Checks an Amazon SNS message signature (RSA with SHA-1 or SHA-256) with
   * the certificate in `pem`, valid at `now`. The browser: NotInPreview("sns").
   */
  verifyCertificateSignature(pem: string, algorithm: "RSA-SHA1" | "RSA-SHA256", data: Uint8Array, signature: Uint8Array, now: Date): "ok" | "bad-signature" | "not-valid-now";
  /** Where mail goes when the app gives no `sendEmail` (the browser: an outbox the editor shows). Node: none. */
  readonly sendEmail?: SendEmailOverride;

  // ---------- small things Web APIs do not do synchronously

  /** SHA-256 and HMAC-SHA256, synchronous (Web Crypto is async only). */
  readonly crypto: {
    sha256(data: string | Uint8Array): Uint8Array;
    hmacSha256(key: string | Uint8Array, data: string | Uint8Array): Uint8Array;
  };
  /** gzip at level 9, or null where it is not available synchronously (the browser: assets go uncompressed). */
  gzip(data: Uint8Array): Uint8Array | null;
  /** A zlib stream (PNG image data). */
  deflate(data: Uint8Array): Uint8Array;
  /** 4 or 6 for an IP address, else 0 (Node's net.isIP). */
  isIP(value: string): 0 | 4 | 6;
  /** The path of a `file:` URL (or a path as is): `new URL("../public", import.meta.url)`. */
  path(location: string | URL): string;
}

export interface ServeOptions {
  port: number;
  hostname: string;
  limits: ServerLimits;
  /** Called once it answers (Node: the port it listens on). */
  onListening(port: number): void;
}

export interface Served {
  /** What `app.listen()` gives back: Node's http.Server (the browser: a stand-in with `close()`). */
  server: ServerType;
  /** Stops answering; Node also drops kept-alive connections. */
  close(): void;
}

export interface RequestContext<T> {
  run<R>(value: T, fn: () => R): R;
  get(): T | undefined;
}

/** A body to send as a download, and when it is done with (its file gone). */
export interface Download {
  size: number;
  body: ReadableStream<Uint8Array>;
  /** Settles once the body has been read or abandoned. */
  done: Promise<void>;
}

export interface HostFiles {
  /** Names of the regular files directly in `dir` (dotfiles included), sorted, or null when there is no such folder. */
  list(dir: string): string[] | null;
  /** The file's bytes, or null when there is none. */
  read(path: string): Uint8Array | null;
  /** Writes a new file readable by the owner only; throws if it exists. Makes the folders. */
  create(path: string, data: string): void;
  /** The file's size, or 0 when there is none. */
  size(path: string): number;
}

/** The bytes of local files (`app.storage` without a bucket). */
export interface LocalFiles {
  /** The stored file's size, or null when there is none. */
  size(key: string): Promise<number | null>;
  /** Bytes `start` to `end` (inclusive) of a stored file. */
  read(key: string, start: number, end: number): ReadableStream<Uint8Array>;
  /**
   * Stores `body` under `key`, written aside and moved in, so a reader never
   * sees half a file. Throws `FileTooLarge` past `maxBytes`, `FileTooShort`
   * when `exactBytes` is given and fewer arrived (nothing is stored then), and
   * `FileKeyClash` when the key is a folder or lies under a file. Gives the
   * size written.
   */
  write(key: string, body: ReadableStream<Uint8Array> | null, maxBytes: number, exactBytes?: number): Promise<number>;
  /** Removes the file; a missing one is not an error. */
  remove(key: string): Promise<void>;
}

/** Thrown by `LocalFiles.write` past the size limit. */
export class FileTooLarge extends Error {}
/** Thrown by `LocalFiles.write` when fewer bytes arrived than the exact size asked for. */
export class FileTooShort extends Error {}
/** Thrown by `LocalFiles.write` when the key is a folder or lies under a file (S3 allows both "a" and "a/b"; a filesystem does not). */
export class FileKeyClash extends Error {}

let installed: Host | undefined;

/** The platform the library runs on. */
export function host(): Host {
  if (!installed) throw new Error("kamubase: no host installed (import @kamubase/core, or boot the browser runtime first)");
  return installed;
}

/** Sets the platform: the Node entry does at load, the browser runtime at boot. */
export function installHost(h: Host): void {
  installed = h;
}

// ---------- what the preview cannot do

/** The features a browser host refuses, each named once for the page and the JSON. */
export type PreviewFeature = "own-mail" | "sns" | "replication";

const FEATURES: Record<SiteLang, Record<PreviewFeature, string>> = {
  en: {
    "own-mail": "Sending through your own SMTP server",
    sns: "Amazon SNS bounce and complaint feedback",
    replication: "Continuous backup (Litestream)",
  },
  fi: {
    "own-mail": "Lähetys omalla SMTP-palvelimella",
    sns: "Amazon SNS:n palautukset ja valitukset",
    replication: "Jatkuva varmuuskopiointi (Litestream)",
  },
  sv: {
    "own-mail": "Utskick via en egen SMTP-server",
    sns: "Studsar och klagomål från Amazon SNS",
    replication: "Kontinuerlig säkerhetskopiering (Litestream)",
  },
};

const PREVIEW_TEXTS: Record<SiteLang, { title: string; text: (what: string) => string }> = {
  en: { title: "Not available in the preview", text: (what) => `${what} works on the published backend, not in the editor's preview.` },
  fi: { title: "Ei käytettävissä esikatselussa", text: (what) => `${what} toimii julkaistussa taustapalvelussa, ei editorin esikatselussa.` },
  sv: { title: "Inte tillgängligt i förhandsvisningen", text: (what) => `${what} fungerar i den publicerade tjänsten, inte i redigerarens förhandsvisning.` },
};

/**
 * Thrown by a browser host for what needs a server (sockets, Litestream).
 * The app's error handler answers it with a 501: a page for a browser, JSON
 * otherwise. A Node host never throws it.
 */
export class NotInPreview extends Error {
  readonly feature: PreviewFeature;
  constructor(feature: PreviewFeature) {
    super(PREVIEW_TEXTS.en.text(FEATURES.en[feature]));
    this.name = "NotInPreview";
    this.feature = feature;
  }
}

export function notInPreviewTexts(lang: SiteLang, feature: PreviewFeature): { title: string; text: string } {
  const t = PREVIEW_TEXTS[lang];
  return { title: t.title, text: t.text(FEATURES[lang][feature]) };
}
