// The HTTP server's own limits (listen()): explicit, not Node's defaults;
// and what a request may hold in memory (exports in pieces).
// A client that sends its request head or body too slowly is cut, a head
// over the size limit is refused, and the request timeout is long enough
// for the largest local upload at a weak uplink's speed.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type Config, createApp, csvChunks, serverLimits, toCsv, UPLOAD_FLOOR_BYTES_PER_SECOND } from "../packages/kamubase/dist/index.js";
import { browser, type Mail, superadminSignIn } from "./helpers.ts";

test("the defaults: a short head timeout, a request timeout the largest upload fits in, keep-alive and head size as Node's", () => {
  const d = serverLimits();
  assert.equal(d.headersTimeout, 15_000);
  // 2 GiB at 512 KiB/s: 4096 s.
  assert.equal(d.requestTimeout, 4096_000);
  assert.equal(d.keepAliveTimeout, 5_000);
  assert.equal(d.socketTimeout, 120_000);
  assert.equal(d.maxHeaderSize, 16 * 1024);
  // A small upload cap never takes the request timeout under Node's 5 minutes.
  assert.equal(serverLimits(10 * 1024 * 1024).requestTimeout, 300_000);
  assert.equal(serverLimits(10 * 1024 ** 3).requestTimeout, Math.ceil((10 * 1024 ** 3) / UPLOAD_FLOOR_BYTES_PER_SECOND) * 1000);
  assert.ok(d.headersTimeout < d.requestTimeout);
});

async function live(server: Partial<Config["server"]>) {
  const app = await createApp({
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamubase-limits-")), port: 0, baseUrl: "http://127.0.0.1", authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: [], server },
    env: {},
    sendEmail: async () => {},
  });
  // A route that reads its body (a plain one: no Origin needed).
  app.routes.post("/echo", async (c) => c.text(await c.req.text()));
  const srv = app.listen();
  await new Promise<void>((resolve) => (srv.listening ? resolve() : srv.once("listening", () => resolve())));
  return { app, port: (srv.address() as AddressInfo).port };
}

/** Opens a raw connection, lets `drive` write to it, and answers what the server sent and how long until it closed. */
function raw(port: number, drive: (write: (s: string) => boolean) => void): Promise<{ text: string; ms: number }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = connect(port, "127.0.0.1");
    let text = "";
    socket.on("data", (b) => (text += b.toString("latin1")));
    socket.on("error", () => {});
    socket.on("close", () => resolve({ text, ms: Date.now() - started }));
    // Never left open: a test that fails still ends.
    setTimeout(() => socket.destroy(), 8_000).unref();
    socket.on("connect", () => drive((s) => !socket.destroyed && socket.write(s)));
    setTimeout(() => reject(new Error("the server never closed the connection")), 10_000).unref();
  });
}

test("a request head that arrives too slowly is cut with a 408", async () => {
  const { app, port } = await live({ headersTimeout: 400, requestTimeout: 2_000, connectionsCheckingInterval: 50 });
  const r = await raw(port, (write) => {
    write("GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n");
    // ... and then one header line every 200 ms, never the blank line.
    const timer = setInterval(() => write(`X-Slow: ${Date.now()}\r\n`) || clearInterval(timer), 200);
  });
  assert.match(r.text, /^HTTP\/1\.1 408 /);
  assert.ok(r.ms < 2_000, `cut after ${r.ms} ms`);
  app.close();
});

test("a body that trickles in is cut at the request timeout", async () => {
  const { app, port } = await live({ headersTimeout: 400, requestTimeout: 800, connectionsCheckingInterval: 50 });
  const r = await raw(port, (write) => {
    write("POST /echo HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: text/plain\r\nContent-Length: 1000\r\n\r\n");
    const timer = setInterval(() => write(" ") || clearInterval(timer), 100);
  });
  assert.match(r.text, /^HTTP\/1\.1 408 /);
  assert.ok(r.ms >= 700 && r.ms < 3_000, `cut after ${r.ms} ms`);
  app.close();
});

test("a request head over the size limit is refused with a 431; a normal one is served", async () => {
  const { app, port } = await live({});
  const big = await raw(port, (write) => write(`GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Big: ${"a".repeat(20 * 1024)}\r\n\r\n`));
  assert.match(big.text, /^HTTP\/1\.1 431 /);
  const res = await fetch(`http://127.0.0.1:${port}/healthz`);
  assert.equal(res.status, 200);
  app.close();
});

test("a connection that goes quiet is closed", async () => {
  const { app, port } = await live({ headersTimeout: 5_000, requestTimeout: 10_000, socketTimeout: 300 });
  // Connected, then nothing at all: the idle-socket timeout closes it well before the head timeout.
  const r = await raw(port, () => {});
  assert.equal(r.text, "");
  assert.ok(r.ms < 2_000, `closed after ${r.ms} ms`);
  app.close();
});

// ---------- Memory per request ----------

test("a CSV export is written in pieces to a file and streamed from it, never whole in memory", async () => {
  assert.equal([...csvChunks(["a"], [[1], [2], [3]], 2)].length, 2);
  assert.equal([...csvChunks(["a", "b"], [[1, "=x"], [2, "y"]], 1)].join(""), toCsv(["a", "b"], [[1, "=x"], [2, "y"]]));
  const mail: Mail[] = [];
  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-export-"));
  const app = await createApp({
    config: { dataDir, port: 0, baseUrl: "https://x.example.fi", authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: ["o@example.fi"] },
    env: {},
    sendEmail: async (m) => void mail.push(m),
  });
  app.db.exec("CREATE TABLE things (id INTEGER PRIMARY KEY, name TEXT)");
  app.db.exec("WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000) INSERT INTO things (name) SELECT 'thing ' || i FROM n");
  app.addExport({
    id: "things",
    label: "Things",
    columns: ["id", "name"],
    rows: function* () {
      for (const r of app.db.prepare("SELECT id, name FROM things ORDER BY id").iterate() as Iterable<{ id: number; name: string }>) yield [r.id, r.name];
    },
  });
  const call = browser(app, "https://x.example.fi");
  const sa = await superadminSignIn(call, mail, "o@example.fi");
  const res = await call("/_/export/things.csv", { cookie: sa });
  assert.equal(res.status, 200);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(Number(res.headers.get("content-length")), bytes.length);
  const text = bytes.toString("utf8");
  assert.equal(text.split("\r\n").length, 5002);
  assert.match(text, /\r\n5000,thing 5000\r\n$/);
  assert.deepEqual(readdirSync(dataDir).filter((f) => f.startsWith(".export-")), [], "the file is gone once open");
  app.close();
});
