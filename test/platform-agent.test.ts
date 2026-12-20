// The platform's agent (Kotisivukamu Studio's chat agent) at /mcp: a JWT
// signed with a key from the platform's JWKS (KAMUBASE_PLATFORM_JWKS_URL),
// for a current superadmin, within the app's own setting (per area none,
// read or write; default write everywhere; or off). One test per refusal,
// the setting and its notice in the control plane, key rotation, and the
// feature staying off without the env.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { type App, createApp, HTTPException } from "../packages/kamubase/dist/index.js";
import { browser, callTool, type Mail, rpc, superadminSignIn } from "./helpers.ts";

const BASE = "https://app.example.fi";
const OWNER = "omistaja@example.fi";
const ISSUER = "https://api.kotisivukamu.fi";
const JWKS_URL = "https://api.kotisivukamu.fi/.well-known/jwks.json";
const TYP = "kamubase-platform+jwt";

const b64u = (data: string | ArrayBuffer | Uint8Array) => Buffer.from(typeof data === "string" ? data : new Uint8Array(data as ArrayBuffer)).toString("base64url");

type Signer = { kid: string; alg: "EdDSA" | "ES256" | "RS256"; privateKey: CryptoKey; jwk: Record<string, unknown> };
async function signer(kid: string, alg: Signer["alg"] = "EdDSA"): Promise<Signer> {
  const params =
    alg === "EdDSA" ? { name: "Ed25519" } : alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" };
  const pair = (await crypto.subtle.generateKey(params as never, true, ["sign", "verify"])) as CryptoKeyPair;
  const { key_ops: _o, ext: _e, ...jwk } = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  return { kid, alg, privateKey: pair.privateKey, jwk: { ...jwk, kid, alg, use: "sig" } };
}
async function mint(s: Signer, claims: Record<string, unknown>, header: Record<string, unknown> = {}): Promise<string> {
  const h = b64u(JSON.stringify({ alg: s.alg, typ: TYP, kid: s.kid, ...header }));
  const p = b64u(JSON.stringify(claims));
  const algo = s.alg === "EdDSA" ? { name: "Ed25519" } : s.alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : { name: "RSASSA-PKCS1-v1_5" };
  const sig = await crypto.subtle.sign(algo, s.privateKey, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${b64u(sig)}`;
}
const now = () => Math.floor(Date.now() / 1000);
const claims = (o: Record<string, unknown> = {}) => ({ iss: ISSUER, aud: BASE, sub: OWNER, iat: now(), exp: now() + 600, ...o });

async function setup(o: { platform?: boolean } = {}) {
  const mail: Mail[] = [];
  const keys: Signer[] = [await signer("k1")];
  const fetches: string[] = [];
  const fetchStub: typeof fetch = async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    fetches.push(url);
    if (url !== JWKS_URL) return new Response("not here", { status: 404 });
    return new Response(JSON.stringify({ keys: keys.map((k) => k.jwk) }), { headers: { "content-type": "application/jwk-set+json" } });
  };
  const platform = o.platform ?? true;
  const app = await createApp({
    appType: "notes",
    fetch: fetchStub,
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamubase-platform-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [],
      instanceId: "",
      ownerEmails: [OWNER],
      limits: { "agent unauthorized": { max: 1000 }, "agent request": { max: 1000 }, "agent person": { max: 1000 } },
      ...(platform ? { platformJwksUrl: JWKS_URL, platformIssuer: ISSUER } : {}),
    },
    sendEmail: async (m) => void mail.push(m),
  });
  app.db.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)");
  app.toolArea({ name: "notes", title: { fi: "Muistiinpanot", en: "Notes" } });
  app.tool({
    name: "delete_note",
    area: "notes",
    title: { fi: "Poista muistiinpano", en: "Delete a note" },
    description: "Deletes a note.",
    scope: "write",
    destructive: true,
    input: { properties: { id: { type: "integer", minimum: 1 } }, required: ["id"] },
    handler: ({ id }, { superadmin }) => {
      if (app.db.prepare("DELETE FROM notes WHERE id = ?").run(id as number).changes === 0) throw new HTTPException(404, { message: "No such note" });
      app.audit(superadmin, "note.delete", String(id));
      return { deleted: id };
    },
  });
  const call = browser(app, BASE);
  let cookie = "";
  const superadmin = async () => (cookie ||= await superadminSignIn(call, mail, OWNER));
  const token = (c: Record<string, unknown> = {}, h: Record<string, unknown> = {}, s = keys[0]!) => mint(s, claims(c), h);
  const tools = async (t: string) => ((await rpc(call, t, "tools/list")).body.result.tools as { name: string }[]).map((x) => x.name);
  /** Saves the setting as the settings page's form does. */
  const setAccess = async (form: Record<string, string>) => {
    const res = await call("/_/platform-agent", { form, cookie: await superadmin() });
    assert.equal(res.status, 303, await res.clone().text());
    return res.headers.get("location");
  };
  return { app, mail, call, keys, fetches, superadmin, token, tools, setAccess };
}

test("a valid platform token acts for the superadmin with full access by default, audited through the agent by name", async () => {
  const { app, call, token, tools, fetches } = await setup();
  const t = await token();
  const who = await callTool(call, t, "whoami");
  assert.equal(who.status, 200, JSON.stringify(who.body));
  assert.equal(who.result.superadmin.email, OWNER);
  assert.equal(who.result.agent.name, "Kotisivukamu Studio");
  assert.equal(who.result.access, "full");
  assert.ok(who.result.areas.every((a: any) => a.level !== "none"));
  const list = await tools(t);
  for (const name of ["db_query", "db_insert", "users_find", "logs_recent", "delete_note"]) assert.ok(list.includes(name), name);
  // A change goes through the same operation as an OAuth agent's, audited as the superadmin via the agent's name.
  app.db.exec("INSERT INTO notes (body) VALUES ('x')");
  const named = await token({ agent: "Kotisivukamu Studio (testi)" });
  const del = await callTool(call, named, "delete_note", { id: 1 });
  assert.equal(del.isError, false, JSON.stringify(del.body));
  const row = app.db.prepare("SELECT pool, actor, via FROM _kamubase_audit WHERE action = 'note.delete'").get() as any;
  assert.deepEqual({ ...row }, { pool: "superadmin", actor: OWNER, via: "agent: Kotisivukamu Studio (testi)" });
  const ins = await callTool(call, t, "db_insert", { table: "notes", values: { body: "y" } });
  assert.equal(ins.isError, false, JSON.stringify(ins.body));
  const viaInsert = app.db.prepare("SELECT via FROM _kamubase_audit WHERE action = 'data.insert'").get() as any;
  assert.equal(viaInsert.via, "agent: Kotisivukamu Studio");
  // The key set was fetched once and is cached.
  assert.deepEqual(fetches, [JWKS_URL]);
  // The modern revision too.
  const modern = await callTool(call, t, "whoami", {}, true);
  assert.equal(modern.result.access, "full");
  // Public metadata says the platform's tokens are taken, and by which issuer.
  const meta = (await (await call("/.well-known/oauth-protected-resource/mcp", { origin: null })).json()) as any;
  assert.deepEqual(meta.kamubase.platform_agent, { issuer: ISSUER });
});

test("ES256 and RS256 keys verify too", async () => {
  const { call, keys, token } = await setup();
  const es = await signer("es", "ES256");
  const rs = await signer("rs", "RS256");
  keys.push(es, rs);
  for (const s of [es, rs]) {
    const r = await callTool(call, await token({}, {}, s), "whoami");
    assert.equal(r.status, 200, `${s.alg}: ${JSON.stringify(r.body)}`);
  }
});

test("refused: wrong issuer, audience, expired, too long, not yet valid, bad signature, unknown key, wrong typ or alg", async () => {
  const { call, token } = await setup();
  const stranger = await signer("k1");
  const expectations: [string, Promise<string>, RegExp][] = [
    ["issuer", token({ iss: "https://evil.example" }), /not from this app's platform/],
    ["audience", token({ aud: "https://other.example.fi" }), /not for this server/],
    ["audience with a path", token({ aud: `${BASE}/mcp` }), /not for this server/],
    ["audience of two", token({ aud: [BASE, "https://other.example.fi"] }), /not for this server/],
    ["expired", token({ iat: now() - 3000, exp: now() - 120 }), /expired/],
    ["no exp", token({ exp: undefined }), /needs exp and iat/],
    ["longer than an hour", token({ exp: now() + 7200 }), /lives too long/],
    ["nbf in the future", token({ nbf: now() + 600 }), /not valid yet/],
    ["iat in the future", token({ iat: now() + 600, exp: now() + 900 }), /not valid yet/],
    ["sub not an email", token({ sub: "ksk:123" }), /sub must be/],
    ["signature of another key", mint(stranger, claims()), /signature is not valid/],
    ["unknown kid", token({}, { kid: "nope" }), /key is not the platform's/],
    ["typ of another token", token({}, { typ: "JWT" }), /typ must be/],
    ["alg none", token({}, { alg: "none" }), /algorithm is not accepted/],
    ["alg HS256", token({}, { alg: "HS256" }), /algorithm is not accepted/],
    ["alg not the key's", token({}, { alg: "ES256" }), /not for its algorithm/],
  ];
  for (const [what, t, message] of expectations) {
    const r = await rpc(call, await t, "tools/list");
    assert.equal(r.status, 401, what);
    assert.match(r.body.error.message, message, what);
    assert.match(r.headers.get("www-authenticate") ?? "", /invalid_token/, what);
  }
  // A tampered payload with the original signature.
  const good = await token();
  const [h, , s] = good.split(".");
  const forged = `${h}.${b64u(JSON.stringify(claims({ sub: "other@example.fi" })))}.${s}`;
  assert.equal((await rpc(call, forged, "tools/list")).status, 401);
});

test("refused with 403: an address that is not a superadmin; no account is made from a token", async () => {
  const { app, call, token } = await setup();
  const before = (app.db.prepare("SELECT count(*) AS n FROM _kamubase_superadmin_user").get() as { n: number }).n;
  const r = await rpc(call, await token({ sub: "vieras@example.fi" }), "tools/list");
  assert.equal(r.status, 403);
  assert.match(r.body.error.message, /not a superadmin of this app/);
  const after = (app.db.prepare("SELECT count(*) AS n FROM _kamubase_superadmin_user").get() as { n: number }).n;
  assert.equal(after, before);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM _kamubase_superadmins WHERE email = 'vieras@example.fi'").get() as { n: number }).n, 0);
});

test("the setting: limited access filters the tools as an approval does, off refuses, a new area stays closed, every change audited", async () => {
  const { app, call, token, tools, setAccess, superadmin } = await setup();
  const t = await token();
  // Data read only, notes write, everything else none.
  const location = await setAccess({ mode: "on", area_data: "read", area_notes: "write", area_users: "none", area_files: "none", area_monitoring: "none", area_settings: "none" });
  assert.match(location ?? "", /done=platformSaved/);
  const list = await tools(t);
  assert.deepEqual(list.sort(), ["db_query", "db_schema", "delete_note", "export_list", "export_rows", "whoami"].sort());
  const denied = await rpc(call, t, "tools/call", { name: "db_insert", arguments: { table: "notes", values: { body: "x" } } });
  assert.equal(denied.body.error.code, -32602);
  assert.match(denied.body.error.message, /Not allowed for this connection/);
  const who = await callTool(call, t, "whoami");
  assert.equal(who.result.access, "custom");
  const audit = app.db.prepare("SELECT actor, detail FROM _kamubase_audit WHERE action = 'platform_agent.access' ORDER BY id DESC").get() as any;
  assert.equal(audit.actor, OWNER);
  assert.match(audit.detail, /Data|Tiedot/);
  // An area the app declares after the setting was limited is none: nothing opens by itself.
  app.toolArea({ name: "later", title: { fi: "Myöhempi", en: "Later" } });
  app.tool({ name: "later_do", area: "later", title: "Do", description: "Does.", scope: "write", handler: () => ({ ok: true }) });
  assert.ok(!(await tools(t)).includes("later_do"));
  assert.equal((await callTool(call, t, "whoami")).result.areas.find((a: any) => a.area === "later").level, "none");
  // Off: every token is refused with 403, saying where to turn it on.
  assert.match((await setAccess({ mode: "off" })) ?? "", /done=platformOff/);
  const off = await rpc(call, t, "tools/list");
  assert.equal(off.status, 403);
  assert.match(off.body.error.message, /turned off/);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM _kamubase_audit WHERE action = 'platform_agent.access'").get() as { n: number }).n, 2);
  // Every area at none is off too.
  await setAccess({ mode: "on", area_data: "write" });
  assert.equal((await rpc(call, t, "tools/list")).status, 200);
  await setAccess({ mode: "on", area_data: "none", area_notes: "none", area_users: "none", area_files: "none", area_monitoring: "none", area_settings: "none", area_later: "none" });
  assert.equal((await rpc(call, t, "tools/list")).status, 403);
  // The page shows the form with the levels kept for turning it on again.
  const page = await (await call("/_/platform-agent", { cookie: await superadmin() })).text();
  assert.match(page, /name="area_data"/);
});

test("a new area is write while the setting is the untouched full access, and again after full access is saved", async () => {
  const { app, call, token, tools, setAccess, superadmin } = await setup();
  const t = await token();
  app.toolArea({ name: "later", title: { fi: "Myöhempi", en: "Later" } });
  app.tool({ name: "later_do", area: "later", title: "Do", description: "Does.", scope: "write", handler: () => ({ ok: true }) });
  assert.ok((await tools(t)).includes("later_do"));
  // Saved at full access (every area at its highest): still the default's rule.
  await setAccess({ mode: "on", area_data: "write", area_notes: "write", area_users: "write", area_files: "write", area_monitoring: "read", area_settings: "write", area_later: "write" });
  app.toolArea({ name: "after", title: { fi: "Jälkeen", en: "After" } });
  app.tool({ name: "after_do", area: "after", title: "Do", description: "Does.", scope: "read", handler: () => ({ ok: true }) });
  assert.ok((await tools(t)).includes("after_do"));
  // Turning off and on again keeps a limited setting limited.
  await setAccess({ mode: "on", area_data: "read", area_notes: "none", area_users: "none", area_files: "none", area_monitoring: "none", area_settings: "none", area_later: "none", area_after: "none" });
  await setAccess({ mode: "off" });
  app.toolArea({ name: "third", title: { fi: "Kolmas", en: "Third" } });
  app.tool({ name: "third_do", area: "third", title: "Do", description: "Does.", scope: "read", handler: () => ({ ok: true }) });
  // The page's form, which turning it on posts, offers the new area at none.
  const page = await (await call("/_/platform-agent", { cookie: await superadmin() })).text();
  assert.match(page, /<input[^>]*name="area_third"[^>]*value="none"[^>]*checked|<input[^>]*value="none"[^>]*name="area_third"[^>]*checked/);
  assert.equal((await rpc(call, t, "tools/list")).status, 403);
});

test("JWKS rotation: a token with a new kid fetches the key set again; an unknown kid does not refetch on every request", async () => {
  const { call, keys, token, fetches } = await setup();
  assert.equal((await rpc(call, await token(), "tools/list")).status, 200);
  assert.equal(fetches.length, 1);
  const k2 = await signer("k2");
  keys.splice(0, 1, k2);
  const r = await rpc(call, await token({}, {}, k2), "tools/list");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fetches.length, 2);
  // The same unknown kid again within the minute: refused without another fetch.
  for (let i = 0; i < 3; i++) assert.equal((await rpc(call, await token({}, { kid: "ghost" }, k2), "tools/list")).status, 401);
  assert.equal(fetches.length, 3);
});

test("the notice: a warning on the overview and the account page at full access, a quiet line when limited, nothing when off", async () => {
  const { call, superadmin, setAccess, token } = await setup();
  const cookie = await superadmin();
  const overview = await (await call("/_/", { cookie })).text();
  assert.match(overview, /full access to this app|täysi pääsy tämän sovelluksen/);
  assert.match(overview, /data-variant="warning"/);
  assert.match(overview, /href="\/_\/platform-agent"/);
  const account = await (await call("/_/account", { cookie })).text();
  assert.match(account, /täysi pääsy|full access to this app/);
  // The connected agents list names the platform's agent, with when it was last used.
  await rpc(call, await token(), "tools/list");
  const listed = await (await call("/_/account", { cookie })).text();
  // Settings links the page too, with the access now.
  const settings = await (await call("/_/settings", { cookie })).text();
  assert.match(settings, /data-kb-platform-agent-settings[\s\S]*href="\/_\/platform-agent"/);
  assert.match(listed, /data-kb-platform-agent/);
  assert.match(listed, /Kotisivukamu Studio/);
  assert.match(listed, /<time datetime=/);
  await setAccess({ mode: "on", area_data: "read", area_notes: "none", area_users: "none", area_files: "none", area_monitoring: "none", area_settings: "none" });
  const limited = await (await call("/_/", { cookie })).text();
  assert.doesNotMatch(limited, /täysi pääsy tämän sovelluksen|full access to this app/);
  assert.match(limited, /data-kb-platform-agent-line/);
  await setAccess({ mode: "off" });
  const off = await (await call("/_/", { cookie })).text();
  assert.doesNotMatch(off, /data-kb-platform-agent-line|täysi pääsy tämän sovelluksen/);
});

test("feature off without the env: no notice, no settings page, a JWT is just an invalid token, nothing fetched", async () => {
  const { call, superadmin, token, fetches, app } = await setup({ platform: false });
  const cookie = await superadmin();
  const overview = await (await call("/_/", { cookie })).text();
  assert.doesNotMatch(overview, /platform-agent|Kotisivukamu Studio/);
  assert.equal((await call("/_/platform-agent", { cookie })).status, 404);
  assert.doesNotMatch(await (await call("/_/settings", { cookie })).text(), /platform-agent/);
  const r = await rpc(call, await token(), "tools/list");
  assert.equal(r.status, 401);
  assert.equal(r.body.error.message, "The token is not valid");
  assert.deepEqual(fetches, []);
  const meta = (await (await call("/.well-known/oauth-protected-resource/mcp", { origin: null })).json()) as any;
  assert.equal(meta.kamubase.platform_agent, undefined);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = '_kamubase_platform_agent'").get() as { n: number }).n, 0);
});

test("env: both settings turn it on, one alone stops the start, the key set must be https", async () => {
  const env = (extra: Record<string, string>) => ({ KAMUBASE_DATA_DIR: mkdtempSync(join(tmpdir(), "kamubase-platform-env-")), KAMUBASE_URL: BASE, KAMUBASE_OWNER_EMAILS: OWNER, ...extra });
  await assert.rejects(createApp({ env: env({ KAMUBASE_PLATFORM_JWKS_URL: JWKS_URL }) }), /go together/);
  await assert.rejects(createApp({ env: env({ KAMUBASE_PLATFORM_ISSUER: ISSUER }) }), /go together/);
  await assert.rejects(createApp({ env: env({ KAMUBASE_PLATFORM_JWKS_URL: "http://api.kotisivukamu.fi/jwks.json", KAMUBASE_PLATFORM_ISSUER: ISSUER }) }), /must be https/);
  const app: App = await createApp({ env: env({ KAMUBASE_PLATFORM_JWKS_URL: JWKS_URL, KAMUBASE_PLATFORM_ISSUER: ISSUER }) });
  const meta = (await (await app.fetch(new Request(`${BASE}/.well-known/oauth-protected-resource/mcp`, { headers: { host: "app.example.fi" } }))).json()) as any;
  assert.deepEqual(meta.kamubase.platform_agent, { issuer: ISSUER });
  app.close();
});
