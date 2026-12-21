// The platform's agent tokens (Kotisivukamu Studio's chat agent at /mcp).
// The hosting platform vouches for a person by signing a short JWT with a
// key from its public JWKS; the instance checks it with Web Crypto only (no
// dependency, runs in the browser runtime too). Who the person is here, and
// what the token may do, is decided by mcp.ts: this file only says whether
// a token is the platform's, for this instance, and in time.
//
// The contract (AGENTS.md, "Agents (MCP)", "The platform's agent"):
//   header  { alg: "EdDSA" | "ES256" | "RS256", typ: "kamubase-platform+jwt", kid }
//   claims  iss = KAMUBASE_PLATFORM_ISSUER, aud = this instance's origin,
//           sub = the person's email, iat, exp (at most an hour after iat),
//           nbf (optional), agent (optional display name)

/** The JWT `typ` a platform token carries, so no other token of the same key (a Studio context cookie) passes as one. */
export const PLATFORM_TOKEN_TYP = "kamubase-platform+jwt";
/** The longest a platform token may live (exp - iat). */
export const PLATFORM_TOKEN_MAX_SECONDS = 3600;
/** The agent name when the token names none. */
export const PLATFORM_AGENT_DEFAULT_NAME = "Kotisivukamu Studio";
/** How long the fetched key set is used before it is fetched again. */
export const PLATFORM_JWKS_TTL_SECONDS = 3600;
/** Clock difference tolerated between the platform and the instance (iat, nbf, exp). */
const LEEWAY_SECONDS = 60;
/** An unknown kid refetches the key set, at most once a minute per kid and 6 times a minute in all. */
const UNKNOWN_KID_MS = 60_000;
const REFETCHES_PER_MINUTE = 6;
const JWKS_MAX_BYTES = 64 * 1024;

export interface PlatformClaims {
  /** The person's address, lowercase. */
  email: string;
  /** The agent's display name (the `agent` claim, or "Kotisivukamu Studio"). */
  agent: string;
}

type Alg = "EdDSA" | "ES256" | "RS256";
const ALGS: Record<Alg, { kty: string; import: AlgorithmIdentifier | EcKeyImportParams | RsaHashedImportParams; verify: AlgorithmIdentifier | EcdsaParams }> = {
  EdDSA: { kty: "OKP", import: { name: "Ed25519" }, verify: { name: "Ed25519" } },
  ES256: { kty: "EC", import: { name: "ECDSA", namedCurve: "P-256" } as EcKeyImportParams, verify: { name: "ECDSA", hash: "SHA-256" } as EcdsaParams },
  RS256: { kty: "RSA", import: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as RsaHashedImportParams, verify: { name: "RSASSA-PKCS1-v1_5" } },
};
const isAlg = (v: unknown): v is Alg => v === "EdDSA" || v === "ES256" || v === "RS256";

const B64URL = /^[A-Za-z0-9_-]+$/;
function fromBase64Url(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
}
const jsonPart = (s: string): Record<string, unknown> | null => {
  try {
    const v = JSON.parse(new TextDecoder().decode(fromBase64Url(s))) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/** Whether a bearer value has the shape of a JWT (three base64url parts); OAuth access tokens here are opaque. */
export const looksLikeJwt = (token: string): boolean => {
  const parts = token.split(".");
  return parts.length === 3 && parts.every((p) => B64URL.test(p));
};

export interface PlatformVerifierOptions {
  jwksUrl: string;
  issuer: string;
  /** This instance's origin: the only `aud` accepted. */
  audience: string;
  fetch: typeof fetch;
}

export interface PlatformVerifier {
  /** The claims of a valid token, or why it is not one (English, for the agent). */
  verify(token: string): Promise<{ ok: true; claims: PlatformClaims } | { ok: false; reason: string }>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createPlatformVerifier(o: PlatformVerifierOptions): PlatformVerifier {
  const get = o.fetch;
  let keys = new Map<string, { alg: Alg | null; kty: string; jwk: JsonWebKey; imported: Map<Alg, Promise<CryptoKey>> }>();
  let fetchedAt = 0;
  let inflight: Promise<void> | null = null;
  const missedKid = new Map<string, number>();
  let refetches: number[] = [];

  const load = (): Promise<void> =>
    (inflight ??= (async () => {
      try {
        // Called unbound: a browser's fetch refuses any other `this` than the global ("Illegal invocation").
        const res = await get(o.jwksUrl, { headers: { accept: "application/jwk-set+json, application/json" }, signal: AbortSignal.timeout(5000) });
        if (!res.ok) throw new Error(`the platform's key set answered ${res.status}`);
        const text = await res.text();
        if (text.length > JWKS_MAX_BYTES) throw new Error("the platform's key set is too large");
        const doc = JSON.parse(text) as { keys?: unknown };
        if (!Array.isArray(doc.keys)) throw new Error("the platform's key set has no keys");
        const next = new Map<string, { alg: Alg | null; kty: string; jwk: JsonWebKey; imported: Map<Alg, Promise<CryptoKey>> }>();
        for (const k of doc.keys as Record<string, unknown>[]) {
          if (!k || typeof k !== "object" || typeof k.kid !== "string" || typeof k.kty !== "string") continue;
          if (k.use !== undefined && k.use !== "sig") continue;
          if (k.alg !== undefined && !isAlg(k.alg)) continue;
          const { kid, use: _use, alg: _alg, key_ops: _ops, ...jwk } = k;
          next.set(kid, { alg: isAlg(k.alg) ? k.alg : null, kty: k.kty, jwk: jwk as JsonWebKey, imported: keys.get(kid)?.imported ?? new Map() });
        }
        keys = next;
        fetchedAt = Date.now();
      } finally {
        inflight = null;
      }
    })());

  /** The key for a kid: from the cached set while it is fresh, else fetched again; an unknown kid refetches, within limits. */
  const keyFor = async (kid: string) => {
    if (!fetchedAt || Date.now() - fetchedAt > PLATFORM_JWKS_TTL_SECONDS * 1000) await load().catch((err) => console.error(`kamubase: platform JWKS: ${(err as Error).message}`));
    let key = keys.get(kid);
    if (key) return key;
    const now = Date.now();
    refetches = refetches.filter((t) => t > now - 60_000);
    if ((missedKid.get(kid) ?? 0) > now - UNKNOWN_KID_MS || refetches.length >= REFETCHES_PER_MINUTE) return undefined;
    if (missedKid.size > 1000) missedKid.clear();
    missedKid.set(kid, now);
    refetches.push(now);
    await load().catch((err) => console.error(`kamubase: platform JWKS: ${(err as Error).message}`));
    key = keys.get(kid);
    if (key) missedKid.delete(kid);
    return key;
  };

  return {
    async verify(token) {
      if (!looksLikeJwt(token)) return { ok: false, reason: "The token is not valid" };
      const [h, p, s] = token.split(".") as [string, string, string];
      const header = jsonPart(h);
      if (!header || !isAlg(header.alg)) return { ok: false, reason: "The token's algorithm is not accepted (EdDSA, ES256 or RS256)" };
      if (header.typ !== PLATFORM_TOKEN_TYP) return { ok: false, reason: `The token's typ must be ${PLATFORM_TOKEN_TYP}` };
      if (typeof header.kid !== "string" || !header.kid) return { ok: false, reason: "The token names no key (kid)" };
      if (header.crit !== undefined) return { ok: false, reason: "The token is not valid" };
      const alg = header.alg;
      const key = await keyFor(header.kid);
      if (!key) return { ok: false, reason: "The token's key is not the platform's" };
      // The key decides its algorithm: a key of another type, or one marked for another alg, never verifies this one.
      if (key.kty !== ALGS[alg].kty || (key.alg !== null && key.alg !== alg)) return { ok: false, reason: "The token's key is not for its algorithm" };
      if (alg === "EdDSA" && key.jwk.crv !== "Ed25519") return { ok: false, reason: "The token's key is not for its algorithm" };
      if (alg === "RS256" && (typeof key.jwk.n !== "string" || fromBase64Url(key.jwk.n).length < 256)) return { ok: false, reason: "The platform's RSA key is too short" };
      let valid = false;
      try {
        let imported = key.imported.get(alg);
        if (!imported) {
          imported = crypto.subtle.importKey("jwk", key.jwk, ALGS[alg].import, false, ["verify"]);
          key.imported.set(alg, imported);
          imported.catch(() => key.imported.delete(alg));
        }
        valid = await crypto.subtle.verify(ALGS[alg].verify, await imported, fromBase64Url(s), new TextEncoder().encode(`${h}.${p}`));
      } catch {
        valid = false;
      }
      if (!valid) return { ok: false, reason: "The token's signature is not valid" };
      const claims = jsonPart(p);
      if (!claims) return { ok: false, reason: "The token is not valid" };
      if (claims.iss !== o.issuer) return { ok: false, reason: "The token is not from this app's platform" };
      const aud = claims.aud;
      if (!(aud === o.audience || (Array.isArray(aud) && aud.length === 1 && aud[0] === o.audience))) return { ok: false, reason: `The token is not for this server (aud must be ${o.audience})` };
      const now = Math.floor(Date.now() / 1000);
      const { exp, iat, nbf } = claims;
      if (typeof exp !== "number" || typeof iat !== "number") return { ok: false, reason: "The token needs exp and iat" };
      if (exp <= now - LEEWAY_SECONDS) return { ok: false, reason: "The token has expired" };
      if (iat > now + LEEWAY_SECONDS) return { ok: false, reason: "The token is not valid yet" };
      if (exp - iat > PLATFORM_TOKEN_MAX_SECONDS) return { ok: false, reason: `The token lives too long (at most ${PLATFORM_TOKEN_MAX_SECONDS} seconds)` };
      if (nbf !== undefined && (typeof nbf !== "number" || nbf > now + LEEWAY_SECONDS)) return { ok: false, reason: "The token is not valid yet" };
      const email = typeof claims.sub === "string" ? claims.sub.trim().toLowerCase() : "";
      if (!EMAIL.test(email) || email.length > 254) return { ok: false, reason: "The token's sub must be the person's email address" };
      const named = typeof claims.agent === "string" ? claims.agent.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) : "";
      return { ok: true, claims: { email, agent: named || PLATFORM_AGENT_DEFAULT_NAME } };
    },
  };
}
