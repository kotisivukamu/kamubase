// Shared by the tests: a browser-like caller and the sign-ins (superadmins
// at /_/, users at /), and a role given the way it must be: a superadmin
// invites an address, the person proves it by link. Not a test file itself.
import assert from "node:assert/strict";

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface CallInit {
  method?: string;
  json?: unknown;
  form?: Record<string, string>;
  cookie?: string;
  /** The Origin header; default the instance's own (a page of its own made the request). null sends none. */
  origin?: string | null;
  headers?: Record<string, string>;
  /**
   * The control plane's form token on a write under /_/ with a superadmin
   * cookie: by default the one the session's pages carry (fetched once per
   * cookie, as a page of the instance has it); `false` sends none; a string
   * sends that one.
   */
  csrf?: false | string;
}

export type Call = (path: string, init?: CallInit) => Promise<Response>;

export const cookiesOf = (res: Response): string =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/** The control plane's form token a session's pages carry (<meta name="kb-csrf">), or undefined when its pages have none. */
export async function pageCsrf(get: (path: string) => Promise<Response>): Promise<string | undefined> {
  for (const path of ["/_/account", "/_/two-factor"]) {
    const res = await get(path);
    const m = /<meta name="kb-csrf" content="([^"]+)">/.exec(await res.text());
    if (m) return m[1];
  }
  return undefined;
}

/** Whether a request is a write under /_/ with a superadmin cookie: one the control plane's form token goes with. */
export const wantsCsrf = (path: string, method: string, cookie: string | undefined) =>
  path.startsWith("/_/") && method !== "GET" && method !== "HEAD" && /kamubase-superadmin\.session_token=/.test(cookie ?? "");

/**
 * For a test's own request helper: the KB-CSRF header a page of the
 * instance would send with this request (a write under /_/ with a
 * superadmin cookie), fetched once per cookie; {} otherwise.
 */
export function csrfHeaders(app: { fetch(r: Request): Response | Promise<Response> }, base: string): (path: string, method: string, cookie: string | undefined) => Promise<Record<string, string>> {
  const host = new URL(base).host;
  const tokens = new Map<string, string | undefined>();
  return async (path, method, cookie) => {
    if (!wantsCsrf(path, method, cookie)) return {};
    if (!tokens.has(cookie!)) {
      tokens.set(cookie!, await pageCsrf((p) => app.fetch(new Request(`${base}${p}`, { headers: { host, cookie: cookie!, accept: "text/html" }, redirect: "manual" })) as Promise<Response>));
    }
    const token = tokens.get(cookie!);
    return token ? { "kb-csrf": token } : {};
  };
}

/** Calls an app the way a browser on the instance's own pages would. */
export function browser(app: { fetch(r: Request): Response | Promise<Response> }, base: string): Call {
  const host = new URL(base).host;
  const tokens = new Map<string, string | undefined>();
  return async (path, init = {}) => {
    // No cookie header at all without cookies, as an agent (or a fresh browser) sends.
    const headers: Record<string, string> = { host, ...(init.cookie ? { cookie: init.cookie } : {}), ...init.headers };
    const method = init.method ?? (init.json !== undefined || init.form ? "POST" : "GET");
    if (init.csrf !== false && !("kb-csrf" in headers) && wantsCsrf(path, method, init.cookie)) {
      let token = typeof init.csrf === "string" ? init.csrf : tokens.get(init.cookie!);
      if (token === undefined && typeof init.csrf !== "string") {
        token = await pageCsrf((p) => app.fetch(new Request(`${base}${p}`, { headers: { host, cookie: init.cookie!, accept: "text/html" }, redirect: "manual" })) as Promise<Response>);
        tokens.set(init.cookie!, token);
      }
      if (token) headers["kb-csrf"] = token;
    }
    if (init.origin !== null) headers.origin = init.origin ?? base;
    let body: string | undefined;
    if (init.json !== undefined) {
      headers["content-type"] = "application/json";
      body = JSON.stringify(init.json);
    } else if (init.form) {
      headers["content-type"] = "application/x-www-form-urlencoded";
      body = new URLSearchParams(init.form).toString();
    }
    return app.fetch(
      new Request(`${base}${path}`, { method: init.method ?? (body === undefined ? "GET" : "POST"), headers, body, redirect: "manual" }),
    );
  };
}

export const linkIn = (text: string): URL => new URL(/^(https?:\/\/\S+)$/m.exec(text)![1]!);

/** Asks the control plane's door for a link, opens it, and returns the superadmin session cookie. */
export async function superadminSignIn(call: Call, mail: Mail[], email: string, init: { next?: string; headers?: Record<string, string> } = {}): Promise<string> {
  const before = mail.length;
  const ask = await call("/_/auth/sign-in/magic-link", {
    json: { email, callbackURL: init.next ?? "/_/", errorCallbackURL: "/_/" },
    headers: init.headers,
  });
  assert.equal(ask.status, 200, await ask.clone().text());
  const sent = mail.slice(before).filter((m) => m.to === email.toLowerCase() && /\/_\/auth\/magic-link\/verify/.test(m.text));
  assert.equal(sent.length, 1, `one superadmin link for ${email}`);
  const link = linkIn(sent[0]!.text);
  const verify = await call(link.pathname + link.search, { headers: init.headers });
  assert.equal(verify.status, 302, await verify.clone().text());
  const cookie = cookiesOf(verify);
  assert.match(cookie, /kamubase-superadmin\.session_token=/);
  return cookie;
}

/** Asks the front door (the audience's pool) for a link, opens it, returns the session cookie. */
export async function userSignIn(call: Call, mail: Mail[], email: string, accept = true): Promise<string> {
  const before = mail.length;
  const ask = await call("/auth/sign-in/magic-link", { json: { email, callbackURL: "/", errorCallbackURL: "/" } });
  assert.equal(ask.status, 200, await ask.clone().text());
  const sent = mail.slice(before).filter((m) => m.to === email.toLowerCase() && /\/auth\/magic-link\/verify/.test(m.text));
  assert.equal(sent.length, 1, `one sign-in link for ${email}`);
  const link = linkIn(sent[0]!.text);
  const verify = await call(link.pathname + link.search);
  assert.equal(verify.status, 302);
  const cookie = cookiesOf(verify);
  // The door asks for the terms once, after the first sign-in; a person accepts and goes on.
  if (accept) assert.equal((await call("/auth-terms/accept", { cookie, json: { accept: true } })).status, 200);
  return cookie;
}

/** A password sign-up in the audience's pool (never verifies the address), then the sign-in a client makes next (a sign-up signs no one in). */
export async function userSignUp(call: Call, email: string, password = "correct horse battery"): Promise<string> {
  const res = await call("/auth/sign-up/email", { json: { email, password, name: "Someone" } });
  assert.equal(res.status, 200, await res.clone().text());
  assert.equal(res.headers.getSetCookie().length, 0, "a sign-up signs no one in");
  const signIn = await call("/auth/sign-in/email", { json: { email, password } });
  assert.equal(signIn.status, 200, await signIn.clone().text());
  return cookiesOf(signIn);
}

/** A superadmin (fresh session) gives `role` to `email` in the control plane; answers the result key (`invited`, `granted`). */
export async function inviteRole(call: Call, superadminCookie: string, email: string, role: string): Promise<string> {
  const res = await call("/_/users/invite", { cookie: superadminCookie, form: { email, role } });
  assert.equal(res.status, 303);
  const location = res.headers.get("location") ?? "";
  assert.match(location, /^\/_\/users\?done=(invited|granted)$/, location);
  return location.split("=")[1]!;
}

/** The whole path for a role-holder: invited by a superadmin, then a link sign-in on the front door. Returns the user's cookie. */
export async function roleHolder(call: Call, mail: Mail[], superadminCookie: string, email: string, role: string): Promise<string> {
  await inviteRole(call, superadminCookie, email, role);
  return userSignIn(call, mail, email);
}

// ---------- Agents (MCP) ----------

/** Cookies of `res` merged over `jar` (a later value of the same name wins; an emptied one goes). */
export function mergeCookies(jar: string, res: Response): string {
  const map = new Map(jar ? jar.split("; ").map((kv) => [kv.split("=")[0]!, kv] as const) : []);
  for (const c of res.headers.getSetCookie()) {
    const kv = c.split(";")[0]!;
    const [name, value] = [kv.split("=")[0]!, kv.slice(kv.indexOf("=") + 1)];
    if (value === "" || /max-age=0/i.test(c)) map.delete(name);
    else map.set(name, kv);
  }
  return [...map.values()].join("; ");
}

export interface AgentConnection {
  clientId: string;
  accessToken: string;
  refreshToken: string;
  scope: string;
  /** The superadmin's browser session after the approval. */
  cookie: string;
  /** The approval page as the superadmin saw it. */
  approvePage: string;
}

const pkce = async () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = Buffer.from(bytes).toString("base64url");
  const challenge = Buffer.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)))).toString("base64url");
  return { verifier, challenge };
};

/** What an MCP client does first: registers itself (RFC 7591) at the superadmin pool's authorization server. */
export async function registerAgent(call: Call, clientName = "Claude Code"): Promise<string> {
  const reg = await call("/_/auth/oauth2/register", {
    origin: null,
    json: { client_name: clientName, redirect_uris: ["http://localhost/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] },
  });
  assert.equal(reg.status, 201, await reg.clone().text());
  return ((await reg.json()) as { client_id: string }).client_id;
}

/**
 * What Claude Code does to connect: registers itself with a loopback
 * redirect, sends the browser to authorize with PKCE and the resource; a
 * superadmin signs in at the control plane's door (by link) and approves;
 * then the code is exchanged. `cookie`: a superadmin session already there.
 * `grant`: what the superadmin chooses on the approval page: by default
 * what the page has checked (every area at its highest level); "read" the
 * "view only" quick choice (as a browser without JavaScript posts it: the
 * rows stay as they were); an object sets each named area's row and leaves
 * the rest at none, with no quick choice.
 */
export async function connectAgent(
  call: Call,
  mail: Mail[],
  base: string,
  email: string,
  opts: { scope?: string; cookie?: string; clientName?: string; clientId?: string; prompt?: string; resource?: string; grant?: "read" | Record<string, "none" | "read" | "write"> } = {},
): Promise<AgentConnection> {
  const redirect = "http://localhost:43117/callback";
  const clientId = opts.clientId ?? (await registerAgent(call, opts.clientName));
  const { verifier, challenge } = await pkce();
  const resource = opts.resource ?? `${base}/mcp`;
  const q = new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: redirect, scope: opts.scope ?? "read write offline_access", state: "s1", code_challenge: challenge, code_challenge_method: "S256", resource, ...(opts.prompt ? { prompt: opts.prompt } : {}) });
  let jar = opts.cookie ?? "";
  let res = await call(`/_/auth/oauth2/authorize?${q}`, { origin: null, cookie: jar });
  assert.equal(res.status, 302, await res.clone().text());
  let location = res.headers.get("location")!;
  if (location.startsWith("/mcp/sign-in")) {
    res = await call(location, { origin: null, cookie: jar });
    assert.equal(res.status, 303);
    jar = mergeCookies(jar, res);
    assert.equal(res.headers.get("location"), "/_/?next=%2Fmcp%2Fcontinue");
    // The control plane's door, as its script asks: a link whose callback is the door's next.
    const before = mail.length;
    const ask = await call("/_/auth/sign-in/magic-link", { json: { email, callbackURL: "/mcp/continue", errorCallbackURL: "/_/" }, cookie: jar });
    assert.equal(ask.status, 200, await ask.clone().text());
    const sent = mail.slice(before).find((m) => m.to === email.toLowerCase() && /\/_\/auth\/magic-link\/verify/.test(m.text));
    assert.ok(sent, `a control panel link for ${email}`);
    const link = linkIn(sent.text);
    res = await call(link.pathname + link.search, { origin: null, cookie: jar });
    assert.equal(res.status, 302);
    jar = mergeCookies(jar, res);
    assert.match(res.headers.get("location")!, /\/mcp\/continue$/);
    res = await call("/mcp/continue", { origin: null, cookie: jar });
    assert.equal(res.status, 303, await res.clone().text());
    jar = mergeCookies(jar, res);
    res = await call(res.headers.get("location")!, { origin: null, cookie: jar });
    assert.equal(res.status, 302, await res.clone().text());
    location = res.headers.get("location")!;
  }
  assert.match(location, /^\/mcp\/approve\?/);
  const page = await call(location, { origin: null, cookie: jar });
  assert.equal(page.status, 200, await page.clone().text());
  assert.match(page.headers.get("content-security-policy") ?? "", /form-action 'self' http:\/\/localhost:43117/);
  const approvePage = await page.text();
  res = await call("/mcp/approve", { cookie: jar, form: { oauth_query: location.slice("/mcp/approve?".length), decision: "approve", ...grantForm(approvePage, opts.grant) } });
  assert.equal(res.status, 303, await res.clone().text());
  const back = new URL(res.headers.get("location")!);
  assert.equal(back.origin + back.pathname, redirect);
  assert.equal(back.searchParams.get("state"), "s1");
  assert.equal(back.searchParams.get("iss"), `${base}/_/auth`);
  const exchange = await tokenRequest(call, { grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: redirect, client_id: clientId, code_verifier: verifier, resource });
  assert.equal(exchange.status, 200, JSON.stringify(exchange.body));
  const body = exchange.body as { access_token: string; refresh_token: string; scope: string };
  return { clientId, accessToken: body.access_token, refreshToken: body.refresh_token, scope: body.scope, cookie: jar, approvePage };
}

/** The approval form's access fields: the page's checked radios, the "view only" quick choice over them, or the given rows. */
export function grantForm(approvePage: string, grant?: "read" | Record<string, "none" | "read" | "write">): Record<string, string> {
  if (grant && grant !== "read") return Object.fromEntries(Object.entries(grant).map(([area, level]) => [`area_${area}`, level]));
  const checked = Object.fromEntries([...approvePage.matchAll(/name="(area_[a-z0-9_]+|preset)" value="([a-z]+)" checked/g)].map((m) => [m[1]!, m[2]!]));
  return grant === "read" ? { ...checked, preset: "read" } : checked;
}

/** A form-encoded request to the token endpoint, as agents send it. */
export async function tokenRequest(call: Call, form: Record<string, string>): Promise<{ status: number; body: Record<string, unknown> }> {
  const res = await call("/_/auth/oauth2/token", { origin: null, form });
  return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, unknown> };
}

/** One JSON-RPC request to /mcp. `modern` sends the stateless revision's _meta and headers. */
export async function rpc(
  call: Call,
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  opts: { modern?: boolean; headers?: Record<string, string>; origin?: string | null } = {},
): Promise<{ status: number; headers: Headers; body: any }> {
  const headers: Record<string, string> = { accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) };
  let p = params;
  if (opts.modern) {
    headers["mcp-protocol-version"] = "2026-07-28";
    headers["mcp-method"] = method;
    if (method === "tools/call") headers["mcp-name"] = String(params.name);
    p = { ...params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "test", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } };
  } else headers["mcp-protocol-version"] = "2025-06-18";
  const res = await call("/mcp", { origin: opts.origin === undefined ? null : opts.origin, json: { jsonrpc: "2.0", id: 1, method, params: p }, headers: { ...headers, ...opts.headers } });
  const text = await res.text();
  return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
}

/** `tools/call` and the tool's structured result. */
export async function callTool(call: Call, token: string, name: string, args: Record<string, unknown> = {}, modern = false) {
  const r = await rpc(call, token, "tools/call", { name, arguments: args }, { modern });
  return { ...r, result: r.body?.result?.structuredContent as any, isError: r.body?.result?.isError as boolean | undefined };
}
