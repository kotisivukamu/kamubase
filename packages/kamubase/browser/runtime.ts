// The browser runtime of @kamubase/core: runtime.js in the release asset
// kamubase-browser.tar.gz. It is the whole library (the same src/, built
// with this folder's host in place of src/node/), plus `browserRuntime`,
// which a dedicated worker uses to run an app:
//
//   const rt = await import(".../runtime.js");
//   await rt.browserRuntime.boot({ env, files, persist });   // SQLite WASM, the host
//   await import(appBundleUrl);       // the repo's src/server.ts, bundled with
//                                     // "@kamubase/core" pointing at runtime.js;
//                                     // its app.listen() hands over the handler
//   const res = await rt.browserRuntime.handle(wireRequest); // each request
//
// The worker is the editor's (Studio's): it gets the repo's files, bundles
// them, and forwards requests from its service worker. What belongs here is
// what makes the library run in a browser at all: the host, SQLite WASM, the
// server-side Request/Response and the cookie jar (see fetch.ts). The
// worker, service worker, shell page and the editor protocol are Studio's;
// test/browser/ in this repo has a minimal set for the smoke test.

import type { EmailMessage } from "../src/email.ts";
import { installHost } from "../src/host.ts";
import { CookieJar, installServerFetchTypes } from "./fetch.ts";
import { createBrowserHost } from "./host.ts";
import { setSqliteRuntime } from "./sqlite.ts";

export * from "../src/index.ts";

type Handler = (request: Request) => Response | Promise<Response>;

export interface BootOptions {
  /** The app's environment: KAMUBASE_URL (the preview's origin), KAMUBASE_DATA_DIR, KAMUBASE_AUTH_SECRET (keeps sessions across reloads), ... */
  env: Record<string, string | undefined>;
  /**
   * The file tree by absolute path: the library's files (library-files.json,
   * under /node_modules/@kamubase/core/) and the repo's (/src, /migrations,
   * /public, ...). The library finds its own at the URLs its build wrote for
   * `import.meta.url`; the repo's bundle should do the same for its files
   * (file:///src/server.ts and so on).
   */
  files: Record<string, string | Uint8Array>;
  /**
   * A name to keep the database and `app.storage` files under in OPFS, so
   * they survive a reload (one preview per name at a time). Null or left out:
   * memory only.
   */
  persist?: string | null;
  /** The folder with SQLite WASM (index.mjs, sqlite3.wasm). Default: sqlite/ next to runtime.js. */
  sqliteUrl?: string | URL;
  /**
   * The app's pages say `frame-ancestors 'none'`; a preview frames them. When
   * set, that directive becomes `frame-ancestors 'self' <this>` (the
   * editor's origins, or "" for the shell's own origin only).
   */
  frameAncestors?: string;
  /** Each message the app sends (none leaves the browser). */
  onMail?(message: EmailMessage): void;
  /**
   * The cookie jar of an earlier worker (`browserRuntime.cookies()`): the
   * editor restarts the worker on every code change, and the visitor stays
   * signed in across it (with the same KAMUBASE_AUTH_SECRET and database).
   */
  cookies?: [string, string][];
  /** The agent's cookie jar of an earlier worker (`browserRuntime.cookies("agent")`), the same way. */
  agentCookies?: [string, string][];
}

/**
 * Whose cookies a request carries and keeps. `user` (the default): the
 * person looking at the preview, the jar every request from its pages
 * shares. `agent`: a jar of its own for an agent calling the app from the
 * editor (a route, or /mcp), so that signing in as a seed user there never
 * replaces the person's own session, nor signs them out.
 */
export type CookieJarName = "user" | "agent";

/** A request as it crosses postMessage. */
export interface WireRequest {
  url: string;
  method: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
  /** The Origin to give the app (a browser adds it on the network only): the preview's own for a write from its pages. */
  origin?: string | null;
  /** The cookie jar the request uses (see `CookieJarName`). Default `user`. */
  jar?: CookieJarName;
}

export interface WireResponse {
  status: number;
  headers: [string, string][];
  body: ArrayBuffer;
}

let handler: Handler | null = null;
const stops: (() => Promise<void>)[] = [];
const outbox: EmailMessage[] = [];
const jars: Record<CookieJarName, CookieJar> = { user: new CookieJar(), agent: new CookieJar() };
const jarOf = (name: CookieJarName | undefined): CookieJar => {
  if (name !== undefined && name !== "user" && name !== "agent") throw new Error(`kamubase: no cookie jar named ${String(name)} (user or agent)`);
  return jars[name ?? "user"];
};
let frameAncestors: string | undefined;
let queue: Promise<unknown> = Promise.resolve();
let booted = false;

async function boot(o: BootOptions): Promise<{ ms: { sqlite: number; total: number } }> {
  if (booted) throw new Error("kamubase: the browser runtime is booted already (one app per worker)");
  booted = true;
  const t0 = performance.now();
  const base = o.sqliteUrl ?? new URL("./sqlite/", import.meta.url);
  const { default: init } = (await import(/* @vite-ignore */ new URL("index.mjs", base).href)) as { default: () => Promise<unknown> };
  // The WASM module's API is wide and untyped here; sqlite.ts adapts it.
  const sqlite3 = (await init()) as { installOpfsSAHPoolVfs(o: { name: string; directory: string }): Promise<unknown> };
  const pool = o.persist ? await sqlite3.installOpfsSAHPoolVfs({ name: `kamubase-${o.persist}`, directory: `/kamubase-${o.persist}` }) : null;
  setSqliteRuntime({ sqlite3, pool });
  const sqliteMs = performance.now() - t0;
  installServerFetchTypes();
  frameAncestors = o.frameAncestors;
  if (o.cookies) jars.user.load(o.cookies);
  if (o.agentCookies) jars.agent.load(o.agentCookies);
  const encoder = new TextEncoder();
  const files = new Map<string, Uint8Array>();
  for (const [path, data] of Object.entries(o.files)) files.set(path, typeof data === "string" ? encoder.encode(data) : data);
  installHost(
    createBrowserHost({
      env: o.env,
      files,
      persist: o.persist ?? null,
      onMail: (m) => {
        outbox.push(m);
        o.onMail?.(m);
      },
      onServe: (h) => (handler = h),
      onStop: (stop) => void stops.push(stop),
    }),
  );
  return { ms: { sqlite: Math.round(sqliteMs), total: Math.round(performance.now() - t0) } };
}

// Firefox gives a Request made from bytes no body stream (body is undefined,
// though text() and json() read it), and Better Auth takes a request without
// one for a request without a body: every sign-in in the preview failed with
// 400 "expected object, received undefined". The getter on the prototype, so
// a request the app or core makes from another (new Request(req, ...)) has it
// too: a stream of a clone's bytes, null without a body as elsewhere.
if (new Request("http://x/", { method: "POST", body: "x" }).body === undefined) {
  Object.defineProperty(Request.prototype, "body", {
    configurable: true,
    get(this: Request): ReadableStream<Uint8Array> | null {
      if (this.method === "GET" || this.method === "HEAD" || this.bodyUsed) return null;
      const copy = this.clone();
      return new ReadableStream({
        async start(ctl) {
          const bytes = new Uint8Array(await copy.arrayBuffer());
          if (bytes.byteLength) ctl.enqueue(bytes);
          ctl.close();
        },
      });
    },
  });
}

async function answer(r: WireRequest): Promise<WireResponse> {
  if (!handler) throw new Error("The app has not started: its entry never called app.listen()");
  const jar = jarOf(r.jar);
  const url = new URL(r.url);
  const headers = new Headers(r.headers);
  headers.set("host", url.host);
  if (r.origin) headers.set("origin", r.origin);
  else headers.delete("origin");
  const cookie = jar.header();
  if (cookie) headers.set("cookie", cookie);
  else headers.delete("cookie");
  const hasBody = r.body !== null && r.method !== "GET" && r.method !== "HEAD";
  const res = await handler(new Request(r.url, { method: r.method, headers, body: hasBody ? r.body : undefined }));
  jar.store(res.headers.getSetCookie());
  const out: [string, string][] = [];
  res.headers.forEach((v, k) => {
    if (k === "set-cookie") return;
    if (k === "content-security-policy" && frameAncestors !== undefined) v = v.replace(/frame-ancestors [^;]*/, `frame-ancestors 'self' ${frameAncestors}`.trim());
    out.push([k, v]);
  });
  return { status: res.status, headers: out, body: await res.arrayBuffer() };
}

/** Answers one request; requests are answered one at a time, in order (the request context relies on it). */
function handle(r: WireRequest): Promise<WireResponse> {
  const next = queue.then(() => answer(r));
  queue = next.catch(() => {});
  return next;
}

export const browserRuntime = {
  boot,
  handle,
  /** Every message the app has sent since boot. */
  mail: (): readonly EmailMessage[] => [...outbox],
  /** Forgets the cookies of a jar (default the user's: a signed-out visitor). */
  clearCookies: (name: CookieJarName = "user") => jarOf(name).clear(),
  /** A cookie jar as name/value pairs (default the user's), for `boot({ cookies })` (or `agentCookies`) of the next worker. */
  cookies: (name: CookieJarName = "user"): [string, string][] => jarOf(name).entries(),
  /** What a stop signal does on a server: scheduled jobs wind down, then the app closes (its database too). */
  async stop(): Promise<void> {
    for (const stop of stops.splice(0)) await stop();
  },
};
