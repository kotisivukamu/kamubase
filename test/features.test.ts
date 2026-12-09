import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { magicLink } from "better-auth/plugins";
import { type Config, type CreateAppOptions, createApp, type EmailMessage } from "../packages/kamubase/dist/index.js";

const ORIGIN = "https://site.example";
const BASE = "http://localhost:8080";

function testConfig(extra: Partial<Config> = {}): Config {
  return {
    dataDir: join(mkdtempSync(join(tmpdir(), "kamubase-")), "data"),
    port: 0,
    baseUrl: BASE,
    authSecret: "",
    trustedOrigins: [ORIGIN],
    instanceId: "",
    ...extra,
  };
}

async function setup(options: Partial<CreateAppOptions> = {}, extra: Partial<Config> = {}) {
  const app = await createApp({ config: testConfig(extra), ...options });
  app.routes.get("/api/me", async (c) => c.json(await app.requireUser(c)));
  const call = (path: string, init: RequestInit = {}) =>
    app.fetch(new Request(`${BASE}${path}`, { ...init, headers: { host: "localhost:8080", ...(init.headers as Record<string, string>) } }));
  const json = (path: string, body: unknown, cookie = "") =>
    call(path, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, cookie },
      body: JSON.stringify(body),
    });
  const signUp = async (email: string) => {
    assert.equal((await json("/auth/sign-up/email", { email, password: "correct horse battery", name: email })).status, 200);
    // A sign-up signs no one in; the client signs in next.
    const res = await json("/auth/sign-in/email", { email, password: "correct horse battery" });
    assert.equal(res.status, 200);
    return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  };
  return { app, call, json, signUp };
}

/** Path and query of an absolute URL the app handed out, for feeding back into app.fetch. */
const local = (url: string) => {
  const u = new URL(url);
  assert.equal(u.origin, BASE);
  return u.pathname + u.search;
};

// ---------- Email ----------

test("magic-link sign-in works end to end through the library", async () => {
  const sent: EmailMessage[] = [];
  const { app, call, json } = await setup({
    sendEmail: async (m) => void sent.push(m),
    auth: ({ sendEmail }) => ({
      emailAndPassword: { enabled: false },
      plugins: [
        magicLink({
          sendMagicLink: ({ email, url }) => sendEmail({ to: email, subject: "Sign in", text: `Open ${url}` }),
        }),
      ],
    }),
  });
  const request = await json("/auth/sign-in/magic-link", { email: "m@example.com", callbackURL: "/" });
  assert.equal(request.status, 200, await request.clone().text());
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "m@example.com");
  const link = /Open (\S+)/.exec(sent[0]!.text)![1]!;
  assert.match(link, /^http:\/\/localhost:8080\/auth\/magic-link\/verify\?token=/);

  const verify = await call(local(link));
  assert.equal(verify.status, 302);
  const cookie = verify.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const me = await call("/api/me", { headers: { cookie } });
  assert.equal(me.status, 200);
  const user = (await me.json()) as { email: string; emailVerified: boolean };
  assert.equal(user.email, "m@example.com");
  assert.equal(user.emailVerified, true);
  // A link works once.
  const again = await call(local(link));
  assert.equal(again.headers.getSetCookie().length, 0);
  // Password sign-up is off as asked.
  assert.equal((await json("/auth/sign-up/email", { email: "x@example.com", password: "correct horse battery", name: "X" })).status, 400);
  app.close();
});

test("without a send API, email is logged instead of sent", async (t) => {
  const { app } = await setup();
  const log = t.mock.method(console, "log", () => {});
  await app.sendEmail({ to: "a@example.com", subject: "Hello", text: "Body line" });
  assert.equal(log.mock.callCount(), 1);
  assert.equal(log.mock.calls[0]!.arguments[0], "kamubase: email to a@example.com: Hello\nBody line");
  app.close();
});

// ---------- Roles ----------

// ---------- Storage, local ----------

test("local storage: upload then download, with Range", async () => {
  const { app, call } = await setup();
  const bytes = Buffer.from("0123456789abcdefghij");
  const put = await app.storage.uploadUrl("courses/1/intro.mp4", { contentType: "video/mp4" });
  assert.match(put, /^http:\/\/localhost:8080\/_files\/courses\/1\/intro\.mp4\?exp=\d+&sig=/);
  const uploaded = await call(local(put), { method: "PUT", headers: { "content-type": "video/mp4", origin: BASE }, body: bytes });
  assert.equal(uploaded.status, 200, await uploaded.clone().text());

  const get = await app.storage.downloadUrl("courses/1/intro.mp4");
  const exp = Number(new URL(get).searchParams.get("exp"));
  assert.ok(Math.abs(exp - (Date.now() / 1000 + 3600)) < 5, "default expiry is one hour");
  const whole = await call(local(get));
  assert.equal(whole.status, 200);
  assert.equal(whole.headers.get("content-type"), "video/mp4");
  assert.equal(whole.headers.get("accept-ranges"), "bytes");
  assert.deepEqual(Buffer.from(await whole.arrayBuffer()), bytes);

  const part = await call(local(get), { headers: { range: "bytes=5-9" } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("content-range"), "bytes 5-9/20");
  assert.equal(part.headers.get("content-length"), "5");
  assert.equal(await part.text(), "56789");
  const open = await call(local(get), { headers: { range: "bytes=15-" } });
  assert.equal(await open.text(), "fghij");
  const suffix = await call(local(get), { headers: { range: "bytes=-3" } });
  assert.equal(await suffix.text(), "hij");
  const beyond = await call(local(get), { headers: { range: "bytes=50-60" } });
  assert.equal(beyond.status, 416);
  assert.equal(beyond.headers.get("content-range"), "bytes */20");

  const head = await call(local(get), { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "20");

  await app.storage.delete("courses/1/intro.mp4");
  assert.equal((await call(local(get))).status, 404);
  await app.storage.delete("courses/1/intro.mp4");
  app.close();
});

test("local storage: tampered, swapped, expired and oversized requests are refused", async (t) => {
  const { app, call } = await setup({}, { maxUploadBytes: 10 });
  const put = await app.storage.uploadUrl("a.txt", { contentType: "text/plain" });
  const send = (url: string, body: string, type = "text/plain") =>
    call(local(url), { method: "PUT", headers: { "content-type": type }, body });
  assert.equal((await send(put, "hello")).status, 200);

  const get = await app.storage.downloadUrl("a.txt");
  const tampered = new URL(get);
  const sig = tampered.searchParams.get("sig")!;
  tampered.searchParams.set("sig", (sig[0] === "A" ? "B" : "A") + sig.slice(1));
  assert.equal((await call(local(tampered.toString()))).status, 403);
  // A later expiry with the old signature
  const extended = new URL(get);
  extended.searchParams.set("exp", String(Number(extended.searchParams.get("exp")) + 1000));
  assert.equal((await call(local(extended.toString()))).status, 403);
  // The signature is for one key only
  assert.equal((await call(local(get.replace("/a.txt", "/b.txt")))).status, 403);
  // An upload URL cannot read, a download URL cannot write
  assert.equal((await call(local(put))).status, 403);
  assert.equal((await send(get, "x")).status, 403);
  // The upload must carry the content type it was signed for
  assert.equal((await send(put, "<script>", "text/html")).status, 403);
  // Size cap
  assert.equal((await send(put, "01234567890")).status, 413);
  assert.equal(await (await call(local(get))).text(), "hello", "a refused upload leaves the old file");

  // Expired: the clock moves past the URL's expiry.
  const short = await app.storage.downloadUrl("a.txt", { expiresIn: 60 });
  assert.equal((await call(local(short))).status, 200);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  assert.equal((await call(local(short))).status, 403);
  t.mock.timers.reset();
  app.close();
});

test("local storage: an upload URL with a fixed size takes exactly that many bytes", async () => {
  const { app, call } = await setup();
  const put = await app.storage.uploadUrl("docs/a.txt", { contentType: "text/plain", contentLength: 5 });
  assert.match(put, /[?&]len=5&/);
  const send = (url: string, body: string) => call(local(url), { method: "PUT", headers: { "content-type": "text/plain" }, body });
  assert.equal((await send(put, "too long")).status, 413);
  assert.equal((await send(put, "abc")).status, 400);
  // The size is signed: another len is a forged link.
  assert.equal((await send(put.replace("len=5", "len=8"), "too long")).status, 403);
  assert.equal((await send(put.replace(/len=5&/, ""), "too long")).status, 403);
  assert.equal((await send(put, "hello")).status, 200);
  assert.equal(await (await call(local(await app.storage.downloadUrl("docs/a.txt")))).text(), "hello");
  await assert.rejects(app.storage.uploadUrl("docs/b.txt", { contentType: "text/plain", contentLength: -1 }), /contentLength/);
  app.close();
});

test("local storage: bad keys and traversal are rejected", async () => {
  const { app, call } = await setup();
  for (const key of ["../x", "a/../../x", "/abs", "a//b", "a/", ".hidden", "a/.tmp/x", "a b", "a%2e", "", "x".repeat(502)]) {
    await assert.rejects(app.storage.uploadUrl(key, { contentType: "text/plain" }), /Bad file key/, key);
    await assert.rejects(app.storage.downloadUrl(key), /Bad file key/, key);
  }
  assert.equal((await call("/_files/..%2f..%2fauth-secret?exp=9999999999&sig=x")).status, 400);
  // URL parsing resolves dot segments before routing, so this never reaches /_files at all.
  assert.equal((await call("/_files/%2e%2e/auth-secret?exp=9999999999&sig=x")).status, 404);
  assert.equal((await call("/_files/.tmp/x?exp=9999999999&sig=x")).status, 400);
  await assert.rejects(app.storage.uploadUrl("ok.txt", { contentType: "" }), /contentType/);
  await assert.rejects(app.storage.downloadUrl("ok.txt", { expiresIn: 8 * 24 * 3600 }), /expiresIn/);
  app.close();
});

test("local storage: an uploaded HTML file cannot run as a page on the instance origin", async () => {
  const { app, call } = await setup();
  const put = await app.storage.uploadUrl("evil.html", { contentType: "text/html" });
  await call(local(put), { method: "PUT", headers: { "content-type": "text/html" }, body: "<script>alert(1)</script>" });
  const res = await call(local(await app.storage.downloadUrl("evil.html")));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-security-policy")!, /sandbox/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  app.close();
});

// ---------- Storage, S3 ----------

const S3 = {
  bucket: "kurssit-videos",
  endpoint: "https://fly.storage.tigris.dev",
  region: "auto",
};
const S3_KEYS = { accessKeyId: "tid_TESTKEY", secretAccessKey: "tsec_testsecret" };

/** An independent SigV4 query-signature check, written from the AWS spec. */
function expectedSignature(method: string, url: URL, headers: Record<string, string>): string {
  const rfc3986 = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  const params = [...url.searchParams.entries()].filter(([k]) => k !== "X-Amz-Signature");
  params.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const query = params.map(([k, v]) => `${rfc3986(k)}=${rfc3986(v)}`).join("&");
  const all: Record<string, string> = { host: url.host, ...headers };
  const names = Object.keys(all).sort();
  const canonical = [
    method,
    url.pathname,
    query,
    names.map((n) => `${n}:${all[n]}\n`).join(""),
    names.join(";"),
    "UNSIGNED-PAYLOAD",
  ].join("\n");
  const amzDate = url.searchParams.get("X-Amz-Date")!;
  const scope = `${amzDate.slice(0, 8)}/${S3.region}/s3/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  let key: Buffer = createHmac("sha256", `AWS4${S3_KEYS.secretAccessKey}`).update(amzDate.slice(0, 8)).digest();
  for (const part of [S3.region, "s3", "aws4_request"]) key = createHmac("sha256", key).update(part).digest();
  return createHmac("sha256", key).update(toSign).digest("hex");
}

test("S3 storage: presigned URLs are virtual-hosted SigV4 query URLs", async () => {
  const { app, call } = await setup({ env: { KB_SECRET_AWS_ACCESS_KEY_ID: S3_KEYS.accessKeyId, KB_SECRET_AWS_SECRET_ACCESS_KEY: S3_KEYS.secretAccessKey } }, { s3: S3 });
  const put = new URL(await app.storage.uploadUrl("courses/1/intro.mp4", { contentType: "video/mp4", expiresIn: 900 }));
  assert.equal(put.host, "kurssit-videos.fly.storage.tigris.dev");
  assert.equal(put.protocol, "https:");
  assert.equal(put.pathname, "/courses/1/intro.mp4");
  const p = put.searchParams;
  assert.equal(p.get("X-Amz-Algorithm"), "AWS4-HMAC-SHA256");
  assert.match(p.get("X-Amz-Credential")!, /^tid_TESTKEY\/\d{8}\/auto\/s3\/aws4_request$/);
  assert.match(p.get("X-Amz-Date")!, /^\d{8}T\d{6}Z$/);
  assert.equal(p.get("X-Amz-Expires"), "900");
  assert.equal(p.get("X-Amz-SignedHeaders"), "content-type;host");
  assert.equal(p.get("X-Amz-Signature"), expectedSignature("PUT", put, { "content-type": "video/mp4" }));
  // A fixed size is a signed content-length header.
  const sized = new URL(await app.storage.uploadUrl("docs/a.pdf", { contentType: "application/pdf", contentLength: 1234 }));
  assert.equal(sized.searchParams.get("X-Amz-SignedHeaders"), "content-length;content-type;host");
  assert.equal(sized.searchParams.get("X-Amz-Signature"), expectedSignature("PUT", sized, { "content-length": "1234", "content-type": "application/pdf" }));

  const get = new URL(await app.storage.downloadUrl("courses/1/intro.mp4"));
  assert.equal(get.host, "kurssit-videos.fly.storage.tigris.dev");
  assert.equal(get.searchParams.get("X-Amz-Expires"), "3600");
  assert.equal(get.searchParams.get("X-Amz-SignedHeaders"), "host");
  assert.equal(get.searchParams.get("X-Amz-Signature"), expectedSignature("GET", get, {}));

  await assert.rejects(app.storage.downloadUrl("../x"), /Bad file key/);
  // No local file routes when a bucket is configured.
  assert.equal((await call("/_files/x?exp=1&sig=x")).status, 404);
  app.close();
});

test("with a send API, email is posted there with the instance token", async () => {
  const { createMailer } = await import("../packages/kamubase/dist/email.js");
  const calls: { url: string; auth: string | null; body: any }[] = [];
  let status = 202;
  let answer: unknown = { id: "m1", status: "queued" };
  const fakeFetch = (async (url: URL, init: RequestInit = {}) => {
    calls.push({ url: String(url), auth: new Headers(init.headers).get("authorization"), body: init.body ? JSON.parse(String(init.body)) : null });
    return new Response(JSON.stringify(answer), { status });
  }) as unknown as typeof fetch;
  const { send, sendBatch, events } = createMailer(
    {
      dataDir: "", port: 0, baseUrl: "https://x.example", authSecret: "", trustedOrigins: [], instanceId: "i",
      mailUrl: "https://mail.example", emailFromName: "Leipomokoulu",
    },
    fakeFetch,
    () => "tok",
  );
  const result = await send({ to: "a@example.fi", subject: "Hei", text: "Linkki", idempotencyKey: "k1" });
  assert.deepEqual(result, { id: "m1", status: "queued", accepted: true, suppressed: false });
  assert.equal(calls[0]!.url, "https://mail.example/v1/send");
  assert.equal(calls[0]!.auth, "Bearer tok");
  // Optional fields are left out when unset: the service refuses unknown or empty ones.
  assert.deepEqual(calls[0]!.body, {
    to: "a@example.fi", subject: "Hei", text: "Linkki", from_name: "Leipomokoulu", lane: "transactional", idempotency_key: "k1",
  });

  // A per-recipient unsubscribe address goes on the wire as unsubscribe_url (and _mailto).
  answer = { id: "m2", status: "suppressed" };
  const suppressed = await send({
    to: "b@example.fi", subject: "Uutiskirje", text: "x", lane: "bulk",
    unsubscribeUrl: "https://x.example/u/tok123", unsubscribeMailto: "mailto:unsub@x.example",
  });
  assert.deepEqual(suppressed, { id: "m2", status: "suppressed", accepted: false, suppressed: true });
  assert.equal(calls[1]!.body.unsubscribe_url, "https://x.example/u/tok123");
  assert.equal(calls[1]!.body.unsubscribe_mailto, "mailto:unsub@x.example");
  await assert.rejects(send({ to: "b@example.fi", subject: "x", text: "x", unsubscribeUrl: "javascript:alert(1)" }), /unsubscribeUrl/);

  // A batch: one call, bulk lane, results in the caller's order by key.
  answer = { messages: [{ id: "b2", status: "queued", idempotency_key: "k3" }, { id: "b1", status: "suppressed", idempotency_key: "k2" }] };
  const batch = await sendBatch([
    { to: "c@example.fi", subject: "S", text: "t", idempotencyKey: "k2", unsubscribeUrl: "https://x.example/u/c" },
    { to: "d@example.fi", subject: "S", text: "t", idempotencyKey: "k3", unsubscribeUrl: "https://x.example/u/d" },
  ]);
  assert.equal(calls[2]!.url, "https://mail.example/v1/send-batch");
  assert.equal(calls[2]!.body.messages.length, 2);
  assert.ok(calls[2]!.body.messages.every((m: any) => m.lane === "bulk" && m.unsubscribe_url));
  assert.deepEqual(batch.map((r) => [r.id, r.suppressed]), [["b1", true], ["b2", false]]);
  await assert.rejects(sendBatch([{ to: "c@example.fi", subject: "S", text: "t" }]), /idempotencyKey/);

  // The events reader.
  answer = { events: [{ cursor: "7", type: "bounce", bounce_type: "permanent", address: "c@example.fi", message_id: "b1", created_at: "2026-12-01T10:00:00Z" }], next_cursor: "7" };
  const feed = await events("3");
  assert.equal(calls[3]!.url, "https://mail.example/v1/events?since=3");
  assert.deepEqual(feed, { events: [{ cursor: "7", type: "bounce", bounceType: "permanent", address: "c@example.fi", messageId: "b1", createdAt: "2026-12-01T10:00:00Z" }], nextCursor: "7" });

  status = 429;
  await assert.rejects(send({ to: "a@example.fi", subject: "Hei", text: "x" }), /not accepted \(429\)/);
});

test("roles: granted by address only once the address is proven; an unverified account holds nothing", async () => {
  const { createRoleStore, ensureRoleTables } = await import("../packages/kamubase/dist/roles.js");
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(":memory:");
  db.exec('CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT, name TEXT, emailVerified INTEGER)');
  ensureRoleTables(db);
  const roles = createRoleStore(db, [{ name: "teacher", label: "Teacher" }]);
  const u1 = { pool: "users" as const, id: "u1" };
  db.prepare("INSERT INTO user VALUES ('u1', 'anna@example.fi', 'Anna', 0)").run();
  // Invited by address: nothing until the address is proven.
  assert.equal(roles.invite("Anna@Example.fi", "teacher", "sa@example.fi"), "invited");
  assert.deepEqual(roles.claim("u1"), []);
  assert.equal(roles.has(u1, "teacher"), false);
  // A grant row on an unverified account does not count either.
  db.prepare("INSERT INTO _kamubase_roles (user_id, role) VALUES ('u1', 'teacher')").run();
  assert.equal(roles.has(u1, "teacher"), false);
  db.prepare("DELETE FROM _kamubase_roles").run();
  db.prepare("UPDATE user SET emailVerified = 1").run();
  assert.deepEqual(roles.claim("u1"), ["teacher"]);
  assert.equal(roles.has(u1, "teacher"), true);
  assert.deepEqual(roles.claim("u1"), [], "an invite works once");
  // Only declared roles; never one that means more than the app says.
  assert.equal(roles.invite("anna@example.fi", "owner", "sa@example.fi"), "badRole");
  assert.equal(roles.has(u1, "owner"), false);
  assert.equal(roles.invite("not an address", "teacher", "sa@example.fi"), "badEmail");
  // A verified account is granted at once.
  db.prepare("INSERT INTO user VALUES ('u2', 'bert@example.fi', 'Bert', 1)").run();
  assert.equal(roles.invite("bert@example.fi", "teacher", "sa@example.fi"), "granted");
  assert.deepEqual(roles.holders("teacher").map((h) => h.email), ["anna@example.fi", "bert@example.fi"]);
  assert.equal(roles.revoke("u2", "teacher"), true);
  assert.equal(roles.has({ pool: "users", id: "u2" }, "teacher"), false);
});

