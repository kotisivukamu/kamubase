import { APIError } from "better-auth/api";

// Which of Better Auth's endpoints answer over HTTP, per pool (better-auth
// and @better-auth/oauth-provider 1.7.29). An allow-list: an endpoint not
// listed as open answers 404, so a Better Auth upgrade that adds one adds
// nothing reachable. The library calls what it needs of the rest on the
// server, after its own checks. `test/prepublic.test.ts` lists the
// endpoints of the installed version and fails on one that is in neither
// list, so each new one gets a decision. AGENTS.md has the same table.

/** "METHOD /path" under the pool's base path, and why it is open or closed. */
export type EndpointTable = Readonly<Record<string, string>>;

/** The user pool (/auth): what the front door, the apps' widgets and customer sites call. No OAuth: agents are the superadmin pool's. */
export const USER_AUTH_OPEN: EndpointTable = {
  "POST /sign-in/magic-link": "the front door's link sign-in (limits: sign-in link request by client, sign-in link by address)",
  "GET /magic-link/verify": "the emailed link (a one-time token, 5 minutes)",
  "POST /sign-in/email-otp": "the code in the same email as the link (6 digits, 5 minutes, 3 tries per code; limits: sign-in code by client, sign-in code by address)",
  "POST /sign-in/email": "password sign-in where the app allows passwords (limits: password sign-in by client, failed password by address)",
  "POST /sign-up/email": "password sign-up where the app allows it; never verifies an address (limit: sign-up by client)",
  "POST /sign-out": "sign-out (auth request)",
  "GET /get-session": "the caller's own session, for the customer's sites (CORS to trusted origins)",
  "POST /update-user": "the person's own display name only, at most 80 characters, no control or bidi characters (auth request)",
};

/** The user pool's endpoints that answer 404, and why each is not needed over HTTP. */
export const USER_AUTH_CLOSED: EndpointTable = {
  "POST /get-session": "GET is enough",
  "POST /change-email": "the address is what roles are bound to; no flow changes it",
  "POST /change-password": "no page offers it; a password is set once after a link sign-in (/auth-password/set)",
  "POST /delete-user": "the library's /profile/delete runs the apps' onUserDelete hooks; this one would skip them",
  "GET /delete-user/callback": "no deletion by mail",
  "GET /list-sessions": "returns the caller's session tokens; no page needs them",
  "POST /revoke-session": "no page offers it",
  "POST /revoke-sessions": "no page offers it",
  "POST /revoke-other-sessions": "no page offers it",
  "POST /update-session": "no page needs it",
  "POST /verify-password": "a password oracle no limit covers",
  "POST /request-password-reset": "no reset mail exists; a lost password is a link sign-in",
  "POST /reset-password": "no reset mail exists",
  "GET /reset-password/:token": "no reset mail exists",
  "POST /send-verification-email": "addresses are proven by the sign-in link only",
  "POST /email-otp/send-verification-otp": "the code is made with the link (POST /sign-in/magic-link), in the same email",
  "POST /email-otp/check-verification-otp": "a code oracle that spends no try",
  "POST /email-otp/verify-email": "addresses are proven by signing in with the link or the code",
  "POST /email-otp/request-password-reset": "no reset mail exists; a lost password is a link or code sign-in",
  "POST /forget-password/email-otp": "no reset mail exists",
  "POST /email-otp/reset-password": "no reset mail exists",
  "POST /email-otp/request-email-change": "the address is what roles are bound to; no flow changes it",
  "POST /email-otp/change-email": "the address is what roles are bound to; no flow changes it",
  "GET /verify-email": "addresses are proven by the sign-in link only",
  "POST /sign-in/social": "no social providers",
  "GET /callback/:id": "no social providers",
  "POST /callback/:id": "no social providers",
  "POST /link-social": "no social providers",
  "POST /unlink-account": "no linked accounts; would strip a password",
  "GET /list-accounts": "no page needs it",
  "GET /account-info": "no social providers",
  "POST /get-access-token": "no social providers",
  "POST /refresh-token": "no social providers",
  "GET /ok": "not needed (/healthz)",
  "GET /error": "the door shows its own errors",
};

/** The superadmin pool (/_/auth): what the control plane's own pages call, and the agents' authorization server (agentauth.ts). */
export const SUPERADMIN_AUTH_OPEN: EndpointTable = {
  "POST /sign-in/magic-link": "the door's link (limits: control panel link request by client, control panel link by address; members only)",
  "GET /magic-link/verify": "the emailed link (a one-time token, 5 minutes)",
  "POST /sign-in/email-otp": "the code in the same email as the link (6 digits, 5 minutes, 3 tries per code, members only; every refusal answers alike; limits: control panel sign-in code request by client, control panel sign-in code by address)",
  "POST /sign-in/email": "password sign-in once a superadmin set one (limits: control panel password by client, control panel failed password by address)",
  "POST /sign-out": "sign-out (auth request; the control plane's CSRF token)",
  "GET /error": "Better Auth's error redirect target (the agents' authorize errors); shows a sanitised code only",
  "GET /oauth2/authorize": "agents: the authorization request (PKCE); a superadmin signs in and approves at /mcp/approve",
  "POST /oauth2/token": "agents: code and refresh exchange (auth request; the 90-day and still-a-superadmin rules)",
  "POST /oauth2/register": "agents: dynamic registration, RFC 7591 (agent registration by client)",
  "POST /oauth2/revoke": "agents: token revocation, RFC 7009 (auth request)",
  "GET /.well-known/oauth-authorization-server": "agents: authorization server metadata, RFC 8414",
};

/** Everything else of the superadmin pool: 404, the library calls what it needs on the server after its own checks. */
export const SUPERADMIN_AUTH_CLOSED: EndpointTable = {
  "POST /email-otp/send-verification-otp": "the code is made with the link (POST /sign-in/magic-link), in the same email",
  "POST /email-otp/check-verification-otp": "a code oracle that spends no try",
  "POST /email-otp/verify-email": "the link or the code proves the address at sign-in",
  "POST /email-otp/request-password-reset": "no reset mail; a link or a code signs in",
  "POST /forget-password/email-otp": "no reset mail",
  "POST /email-otp/reset-password": "no reset mail",
  "POST /email-otp/request-email-change": "membership is by address",
  "POST /email-otp/change-email": "membership is by address",
  "GET /get-session": "the control plane reads the session on the server",
  "POST /get-session": "the control plane reads the session on the server",
  "POST /sign-up/email": "no sign-up: members are named by the platform or added by a superadmin",
  "POST /change-email": "membership is by address",
  "POST /change-password": "the account page calls it on the server (current password, mailed)",
  "POST /delete-user": "Settings removes a superadmin",
  "GET /delete-user/callback": "no deletion by mail",
  "GET /list-sessions": "no page needs session tokens",
  "POST /revoke-session": "sign out everywhere is the account page's",
  "POST /revoke-sessions": "sign out everywhere is the account page's",
  "POST /revoke-other-sessions": "sign out everywhere is the account page's",
  "POST /update-session": "no page needs it",
  "POST /update-user": "no page changes a superadmin's name",
  "POST /verify-password": "a password oracle",
  "POST /request-password-reset": "no reset mail; a link signs in",
  "POST /reset-password": "no reset mail",
  "GET /reset-password/:token": "no reset mail",
  "POST /send-verification-email": "the link proves the address",
  "GET /verify-email": "the link proves the address",
  "POST /sign-in/social": "no social providers",
  "GET /callback/:id": "no social providers",
  "POST /callback/:id": "no social providers",
  "POST /link-social": "no social providers",
  "POST /unlink-account": "would strip a password",
  "GET /list-accounts": "no page needs it",
  "GET /account-info": "no social providers",
  "POST /get-access-token": "no social providers",
  "POST /refresh-token": "no social providers",
  "GET /ok": "not needed",
  "POST /two-factor/enable": "the account page calls it on the server after a fresh sign-in",
  "POST /two-factor/disable": "the account page calls it on the server after a fresh sign-in",
  "POST /two-factor/generate-backup-codes": "the account page calls it on the server after a fresh sign-in",
  "POST /two-factor/get-totp-uri": "shown once at setup by the account page",
  "POST /two-factor/send-otp": "no codes by mail",
  "POST /two-factor/verify-otp": "no codes by mail",
  "POST /two-factor/verify-totp": "/_/two-factor calls it on the server (limits: control panel code, control panel failed code)",
  "POST /two-factor/verify-backup-code": "/_/two-factor calls it on the server (the same limits)",
  "POST /oauth2/authorize": "GET is enough",
  "POST /oauth2/consent": "the library's approval page calls it on the server (/mcp/approve)",
  "POST /oauth2/continue": "the library's /mcp/continue does this",
  "GET /oauth2/userinfo": "no OpenID; agents call /mcp",
  "POST /oauth2/userinfo": "no OpenID",
  "GET /oauth2/end-session": "no OpenID",
  "POST /oauth2/end-session": "no OpenID",
  "POST /oauth2/end-session/confirm": "no OpenID",
  "POST /oauth2/introspect": "/mcp looks tokens up itself",
  "GET /oauth2/get-client": "client management: the account page (/_/account) lists the superadmin's agents",
  "GET /oauth2/get-clients": "client management",
  "GET /oauth2/public-client": "client management",
  "POST /oauth2/public-client-prelogin": "client management",
  "POST /oauth2/create-client": "client management (agents register through /oauth2/register)",
  "POST /oauth2/update-client": "client management",
  "POST /oauth2/delete-client": "client management",
  "POST /oauth2/client/rotate-secret": "public clients only",
  "POST /oauth2/client/rotate-keys": "public clients only",
  "GET /oauth2/get-consent": "consent management: the account page's Remove access (/_/account)",
  "GET /oauth2/get-consents": "consent management",
  "POST /oauth2/update-consent": "consent management",
  "POST /oauth2/delete-consent": "consent management",
  "GET /.well-known/openid-configuration": "no OpenID",
  "GET /admin/oauth2/resources": "server-only administration",
  "POST /admin/oauth2/resources": "server-only administration",
  "GET /admin/oauth2/resources/:identifier": "server-only administration",
  "PATCH /admin/oauth2/resources/:identifier": "server-only administration",
  "DELETE /admin/oauth2/resources/:identifier": "server-only administration",
  "POST /admin/oauth2/resources/:identifier/clients/:client_id": "server-only administration",
  "DELETE /admin/oauth2/resources/:identifier/clients/:client_id": "server-only administration",
  "POST /admin/oauth2/create-client": "server-only administration",
  "PATCH /admin/oauth2/update-client": "server-only administration",
};

/** "METHOD /path" of every endpoint of a Better Auth instance's `api`, one per method. */
export function endpointsOf(api: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const e of Object.values(api)) {
    const ep = e as { path?: string; options?: { method?: string | string[] } } | null;
    if (!ep || typeof ep.path !== "string" || !ep.options?.method) continue;
    for (const m of [ep.options.method].flat()) if (m !== "*") out.add(`${m} ${ep.path}`);
  }
  return [...out].sort();
}

/** Whether "METHOD /concrete/path" matches a listed "METHOD /path/:param". */
export function listed(table: EndpointTable, method: string, path: string): boolean {
  if (`${method} ${path}` in table) return true;
  for (const key of Object.keys(table)) {
    if (!key.includes(":")) continue;
    const [m, p] = key.split(" ") as [string, string];
    if (m !== method) continue;
    const pattern = p.split("/").map((seg) => (seg.startsWith(":") ? "[^/]+" : seg.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&")));
    if (new RegExp(`^${pattern.join("/")}$`).test(path)) return true;
  }
  return false;
}

/** The endpoints of each pool of an app, recorded at creation (for the test that holds the tables to the installed version). */
const surfaces = new WeakMap<object, { users: string[]; superadmins: string[] }>();
export const recordSurface = (app: object, users: string[], superadmins: string[]): void => void surfaces.set(app, { users, superadmins });
export const authSurface = (app: object): { users: string[]; superadmins: string[] } | undefined => surfaces.get(app);

/** A display name: at most this many characters, no control or bidirectional-override characters. */
export const NAME_MAX = 80;
// C0/C1 controls, and the bidi marks, embeddings, overrides and isolates (Trojan Source).
const BAD_NAME = /[\p{Cc}؜‎‏‪-‮⁦-⁩]/u;
/** Why a display name is refused, or null. */
export function nameProblem(name: unknown): string | null {
  if (typeof name !== "string") return "The name must be text";
  if ([...name].length > NAME_MAX) return `The name may be at most ${NAME_MAX} characters`;
  if (BAD_NAME.test(name)) return "The name may not contain control or text-direction characters";
  return null;
}

/** Throws Better Auth's 400 for a display name over NAME_MAX or with control or text-direction characters (both pools' user hooks). */
export function refuseName(name: unknown): void {
  const problem = nameProblem(name);
  if (problem) throw new APIError("BAD_REQUEST", { message: problem, code: "INVALID_NAME" });
}
/** The name an account made by a link gets: the address's local part. */
export const defaultName = (email: string): string => [...(email.split("@")[0] ?? "")].slice(0, NAME_MAX).join("");
