// The library surface that stands in for Node in app code: env, static files and crypto.
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import {
  createApp,
  loadAssets,
  randomToken,
  readEnv,
  sha256Hex,
  verifyHmacSha256Hex,
} from "../packages/kamubase/dist/index.js";

test("randomToken: base64url by default, hex on request, never repeating", () => {
  const a = randomToken();
  assert.match(a, /^[A-Za-z0-9_-]{32}$/);
  assert.notEqual(a, randomToken());
  assert.match(randomToken(8, "hex"), /^[0-9a-f]{16}$/);
});

test("sha256Hex matches node:crypto for text and bytes", async () => {
  for (const input of ["", "invite-code", "ääkköset ✓"]) {
    assert.equal(await sha256Hex(input), createHash("sha256").update(input).digest("hex"));
  }
  const bytes = new Uint8Array([0, 1, 2, 255]);
  assert.equal(await sha256Hex(bytes), createHash("sha256").update(bytes).digest("hex"));
});

test("verifyHmacSha256Hex accepts exactly the lowercase hex HMAC of the body", async () => {
  const body = new TextEncoder().encode('{"type":"order.paid"}');
  const good = createHmac("sha256", "whsec").update(body).digest("hex");
  assert.equal(await verifyHmacSha256Hex("whsec", body, good), true);
  assert.equal(await verifyHmacSha256Hex("whsec", '{"type":"order.paid"}', good), true);
  assert.equal(await verifyHmacSha256Hex("other", body, good), false);
  assert.equal(await verifyHmacSha256Hex("whsec", new TextEncoder().encode("x"), good), false);
  assert.equal(await verifyHmacSha256Hex("whsec", body, good.toUpperCase()), false);
  assert.equal(await verifyHmacSha256Hex("whsec", body, good.slice(2)), false);
  assert.equal(await verifyHmacSha256Hex("whsec", body, `${good} `), false);
  assert.equal(await verifyHmacSha256Hex("whsec", body, ""), false);
  assert.equal(await verifyHmacSha256Hex("whsec", body, undefined), false);
});

test("loadAssets: text, responses with content type and caching, unknown names miss", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-assets-"));
  writeFileSync(join(dir, "app.js"), "console.log('ä')");
  writeFileSync(join(dir, "page.html"), "<p>{{name}}</p>");
  writeFileSync(join(dir, ".DS_Store"), "junk");
  mkdirSync(join(dir, "nested"));
  const assets = await loadAssets(pathToFileURL(`${dir}/`));
  assert.deepEqual(assets.names, ["app.js", "page.html"]);
  assert.equal(assets.text("page.html"), "<p>{{name}}</p>");
  assert.throws(() => assets.text("nope.html"), /no asset nope\.html/);

  const js = assets.response("app.js")!;
  assert.equal(js.status, 200);
  assert.equal(js.headers.get("content-type"), "text/javascript; charset=utf-8");
  assert.equal(js.headers.get("cache-control"), "public, max-age=300");
  assert.equal(await js.text(), "console.log('ä')");
  const html = assets.response("page.html", { "Cache-Control": "no-store", "x-extra": "1" })!;
  assert.equal(html.headers.get("cache-control"), "no-store");
  assert.equal(html.headers.get("x-extra"), "1");
  assert.equal(html.headers.get("content-type"), "text/html; charset=utf-8");
  // Twice, so the body is not consumed by the first response.
  assert.equal(await assets.response("app.js")!.text(), "console.log('ä')");
  for (const name of ["nope.js", "../app.js", "nested", ".DS_Store"]) assert.equal(assets.response(name), null, name);

  writeFileSync(join(dir, "data.bin"), "x");
  await assert.rejects(loadAssets(dir), /no content type known for data\.bin/);
  await assert.rejects(loadAssets(join(dir, "missing")), /ENOENT/);
});

test("app.env is the given environment, and the config is read from it", async () => {
  assert.equal(readEnv(), process.env);
  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-env-"));
  const env = { KAMUBASE_DATA_DIR: dataDir, KAMUBASE_URL: "https://api.example.fi", MY_SETTING: "on" };
  const app = await createApp({ env, auth: ({ env: seen }) => (assert.equal(seen, env), {}) });
  assert.equal(app.env.MY_SETTING, "on");
  assert.equal(app.config.baseUrl, "https://api.example.fi");
  assert.equal(app.config.dataDir, dataDir);
  app.close();
});
