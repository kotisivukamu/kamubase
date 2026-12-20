import type { DatabaseSync } from "node:sqlite";
import type { OAuthOptions, Scope } from "@better-auth/oauth-provider";

// The agents' authorization server: Better Auth's oauth-provider plugin in
// the SUPERADMIN pool (superadmin.ts, at /_/auth), so only a superadmin can
// approve an agent. Its tables are renamed under the pool's own prefix, so
// every table browser hides them like the rest of the pool. mcp.ts serves
// /mcp and the approval pages; this file holds what both pools need.

/** An agent's access token lives an hour; its refresh token 30 days from its last use (each refresh rotates it). */
export const AGENT_ACCESS_SECONDS = 3600;
export const AGENT_REFRESH_SECONDS = 30 * 86400;

/** A connection lasts at most this long from the superadmin's approval; then they approve again. */
export const AGENT_GRANT_DAYS = 90;

/** The scopes advertised and granted. They exist so MCP clients work; what an agent may do is the approval's access per area (mcp.ts). */
export const AGENT_SCOPES = ["read", "write"] as const;

export const mcpUrlOf = (base: string) => `${base}/mcp`;

/** The plugin's tables, renamed under the superadmin pool's prefix (hidden everywhere), and the library's grants. */
export const AGENT_TABLES = {
  client: "_kamubase_superadmin_oauth_client",
  accessToken: "_kamubase_superadmin_oauth_access_token",
  refreshToken: "_kamubase_superadmin_oauth_refresh_token",
  consent: "_kamubase_superadmin_oauth_consent",
  resource: "_kamubase_superadmin_oauth_resource",
  clientResource: "_kamubase_superadmin_oauth_client_resource",
  clientAssertion: "_kamubase_superadmin_oauth_client_assertion",
  /** One row per superadmin and agent they approved: when (the 90-day cap counts from it), the access per area (JSON), when it was last used. */
  grants: "_kamubase_superadmin_agent_grants",
} as const;

/** The oauth-provider plugin's settings: plain OAuth (no OpenID), public clients by registration, opaque tokens stored hashed. */
export function agentOAuthOptions(base: string): OAuthOptions<Scope[]> {
  const resource = mcpUrlOf(base);
  const scopes = [...AGENT_SCOPES, "offline_access"];
  return {
    scopes,
    loginPage: "/mcp/sign-in",
    consentPage: "/mcp/approve",
    // No id tokens, no signing keys: access tokens are opaque and checked against the database.
    disableJwtPlugin: true,
    storeClientSecret: "encrypted",
    storeTokens: "hashed",
    grantTypes: ["authorization_code", "refresh_token"],
    accessTokenExpiresIn: AGENT_ACCESS_SECONDS,
    refreshTokenExpiresIn: AGENT_REFRESH_SECONDS,
    codeExpiresIn: 300,
    // Claude Code, claude.ai and other MCP clients register themselves (RFC 7591) as public clients.
    allowDynamicClientRegistration: true,
    allowUnauthenticatedClientRegistration: true,
    // A loopback redirect (Claude Code) is a native client: any port matches.
    clientRegistrationDefaultApplicationType: "infer",
    clientRegistrationDefaultScopes: scopes,
    resources: [{ identifier: resource, name: "MCP", allowedScopes: scopes }],
    resourceSeedMode: "overwrite",
    clientRegistrationDefaultResources: [resource],
    schema: {
      oauthClient: { modelName: AGENT_TABLES.client },
      oauthAccessToken: { modelName: AGENT_TABLES.accessToken },
      oauthRefreshToken: { modelName: AGENT_TABLES.refreshToken },
      oauthConsent: { modelName: AGENT_TABLES.consent },
      oauthResource: { modelName: AGENT_TABLES.resource },
      oauthClientResource: { modelName: AGENT_TABLES.clientResource },
      oauthClientAssertion: { modelName: AGENT_TABLES.clientAssertion },
    },
  } as OAuthOptions<Scope[]>;
}

/** The grants table (after the pool's migrations, which make the superadmin user table it refers to). */
export function ensureAgentGrants(db: DatabaseSync, userTable: string): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${AGENT_TABLES.grants} (
       user_id TEXT NOT NULL REFERENCES "${userTable}"(id) ON DELETE CASCADE,
       client_id TEXT NOT NULL,
       approved_at TEXT NOT NULL,
       areas TEXT NOT NULL DEFAULT '{}',
       last_used_at TEXT,
       PRIMARY KEY (user_id, client_id)
     )`,
  );
}

/**
 * The platform's agent (Kotisivukamu Studio, mcp.ts): one row, the
 * superadmins' setting for it. `mode` on or off; `areas` the levels set per
 * area (JSON, area -> level); `limited` whether the last saved setting was less than
 * full access (then an area not in `areas`, one the app declared later, is
 * none; while it was never limited, write); who changed it
 * last; when it was last used, by which superadmin, through which agent.
 */
export const PLATFORM_AGENT_TABLE = "_kamubase_platform_agent";

export function ensurePlatformAgent(db: DatabaseSync): void {
  db.exec(
    `CREATE TABLE IF NOT EXISTS ${PLATFORM_AGENT_TABLE} (
       id INTEGER PRIMARY KEY CHECK (id = 1),
       mode TEXT NOT NULL DEFAULT 'on' CHECK (mode IN ('on', 'off')),
       areas TEXT NOT NULL DEFAULT '{}',
       limited INTEGER NOT NULL DEFAULT 0,
       updated_at TEXT,
       updated_by TEXT,
       last_used_at TEXT,
       last_used_by TEXT,
       last_agent TEXT
     )`,
  );
  db.exec(`INSERT OR IGNORE INTO ${PLATFORM_AGENT_TABLE} (id) VALUES (1)`);
}

/** Ends one connection, or all of a superadmin's (no client): tokens, refresh tokens, approvals and grant rows. Answers whether anything went. */
export function endAgents(db: DatabaseSync, userId: string, clientId?: string): boolean {
  const and = clientId === undefined ? "" : " AND clientId = ?";
  const args = clientId === undefined ? [userId] : [userId, clientId];
  let n = 0;
  for (const table of [AGENT_TABLES.accessToken, AGENT_TABLES.refreshToken, AGENT_TABLES.consent]) {
    n += Number(db.prepare(`DELETE FROM "${table}" WHERE userId = ?${and}`).run(...args).changes);
  }
  n += Number(db.prepare(`DELETE FROM ${AGENT_TABLES.grants} WHERE user_id = ?${clientId === undefined ? "" : " AND client_id = ?"}`).run(...args).changes);
  return n > 0;
}
