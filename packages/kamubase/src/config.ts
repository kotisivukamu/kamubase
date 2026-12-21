import { type Env, readEnv } from "./env.ts";
import { host } from "./host.ts";
import type { LimitOverrides } from "./ratelimit.ts";

export interface Config {
  /** Directory on the persistent volume that holds the SQLite file. */
  dataDir: string;
  port: number;
  /** Public base URL of this backend, e.g. https://api.example.fi */
  baseUrl: string;
  /** Secret Better Auth signs sessions with. Empty = generated once and kept next to the database. */
  authSecret: string;
  /** Browser origins (the customer's site) allowed to call this backend. */
  trustedOrigins: string[];
  /** Identifies this instance (the platform's id), shown in the control plane. */
  instanceId: string;
  /** Base URL of the platform's email send API. Missing = emails are logged, not sent. */
  mailUrl?: string;
  /** Emails of the instance's owners, set by the platform: its superadmins (the control plane at /_/). */
  ownerEmails?: string[];
  /** Display name on outgoing mail, e.g. the school's name. The address itself is set by the platform. */
  emailFromName?: string;
  /** S3-compatible bucket (Tigris) for `app.storage`. Missing = files on the volume. */
  s3?: S3Config;
  /** Largest file a local upload may write. Default 2 GiB. */
  maxUploadBytes?: number;
  /**
   * The one request header a trusted proxy puts the client's IP in (rate
   * limits, consent records), lowercase. From env
   * `KAMUBASE_CLIENT_IP_HEADER` (`none` for the TCP peer only); unset,
   * `fly-client-ip` on Fly (FLY_APP_NAME is set there), else none. A
   * request without the header, or with a value that is not one IP
   * address, falls back to the TCP peer.
   */
  clientIpHeader?: string;
  /**
   * Named rate limits made looser or tighter (`{ "sign-in link": { max: 50 } }`),
   * the library's and the app's alike. Code only (tests): never read from env.
   */
  limits?: LimitOverrides;
  /**
   * The development switch of the customer's own mail transports
   * (`app.mailer`): SMTP to private, loopback and link-local addresses and
   * to any port. Off unless `KAMUBASE_MAIL_ALLOW_PRIVATE=1`; never on a
   * customer instance.
   */
  mailAllowPrivate?: boolean;
  /** Node's HTTP server limits made tighter or looser (tests). Code only: never read from env. Default `serverLimits()`. */
  server?: Partial<ServerLimits>;
  /**
   * The backup add-on (continuous replication with Litestream, run by the
   * image's entrypoint; AGENTS.md, "Continuous backup"). Missing = off.
   */
  backup?: BackupConfig;
  /**
   * The platform's key set (env `KAMUBASE_PLATFORM_JWKS_URL`): with
   * `platformIssuer`, /mcp also takes the platform's signed tokens for a
   * superadmin (Kotisivukamu Studio's agent; AGENTS.md, "The platform's
   * agent"). Both unset = off.
   */
  platformJwksUrl?: string;
  /** The `iss` of the platform's tokens (env `KAMUBASE_PLATFORM_ISSUER`), exactly. */
  platformIssuer?: string;
}

export interface BackupConfig {
  /** A replica is set (env KAMUBASE_REPLICA_BUCKET, or KAMUBASE_REPLICA_FILE_DIR in development). */
  replicated: boolean;
  /**
   * Litestream's control socket, from env KAMUBASE_REPLICATION_SOCKET, which
   * the entrypoint sets only when the app runs under Litestream. Missing =
   * replication is configured but not running.
   */
  socket?: string;
  /** The restore the platform asked for last (env KAMUBASE_RESTORE_ID), for /healthz. */
  restoreId?: string;
}

/** The HTTP server's limits (`listen()`), set explicitly rather than left to Node's defaults. */
export interface ServerLimits {
  /** Until the whole request head has arrived (Node's default 60 s). */
  headersTimeout: number;
  /** Until the whole request, head and body, has arrived (Node's default 300 s). */
  requestTimeout: number;
  /** An idle keep-alive connection is closed after this (Node's default 5 s). */
  keepAliveTimeout: number;
  /** A connection with no traffic either way for this long is closed (Node's default: never). */
  socketTimeout: number;
  /** How often the two request timeouts are checked (Node's default 30 s). */
  connectionsCheckingInterval: number;
  /** The largest request head in bytes; past it, 431 (Node's default 16 KiB). */
  maxHeaderSize: number;
}

/** The slowest upload the request timeout still lets finish: 512 KiB/s, a weak 4 Mbit/s uplink. */
export const UPLOAD_FLOOR_BYTES_PER_SECOND = 512 * 1024;

/**
 * The library's server limits. The instance sits behind the host's proxy
 * (Fly's), which reads a request head before it forwards it, so a head
 * arrives at once or not at all: 15 s is plenty. Bodies are at most 1 MiB
 * (64 MiB where an app says so) except local file uploads (`PUT /_files/*`),
 * which stream to disk up to `maxUploadBytes`: the request timeout lets the
 * largest finish at `UPLOAD_FLOOR_BYTES_PER_SECOND` (68 minutes for the
 * default 2 GiB), never less than Node's 5 minutes. A stalled connection is
 * cut after 2 minutes without a byte either way, so the long request
 * timeout only helps a request that keeps moving. Keep-alive stays at
 * Node's 5 s: the proxy reuses connections within that.
 */
export function serverLimits(maxUploadBytes: number = DEFAULT_MAX_UPLOAD_BYTES): ServerLimits {
  return {
    headersTimeout: 15_000,
    requestTimeout: Math.max(300_000, Math.ceil(maxUploadBytes / UPLOAD_FLOOR_BYTES_PER_SECOND) * 1000),
    keepAliveTimeout: 5_000,
    socketTimeout: 120_000,
    connectionsCheckingInterval: 5_000,
    maxHeaderSize: 16 * 1024,
  };
}

export interface S3Config {
  bucket: string;
  /** e.g. https://fly.storage.tigris.dev */
  endpoint: string;
  region: string;
}

export const DEFAULT_MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

/**
 * The variable names are the ones `fly storage create` sets on the app. The
 * bucket name alone decides S3 over the volume: it is not secret, so it is
 * known at boot, while a missing key fails each storage call, not the boot.
 */
function loadS3(env: Env): S3Config | undefined {
  const bucket = env.BUCKET_NAME ?? "";
  if (!bucket) return undefined;
  const endpoint = env.AWS_ENDPOINT_URL_S3 ?? "";
  if (!endpoint) throw new Error("BUCKET_NAME is set but AWS_ENDPOINT_URL_S3 is not");
  return {
    bucket,
    endpoint,
    region: env.AWS_REGION || "auto",
  };
}

/**
 * Which header holds the client's address. Chains a client can add to
 * (X-Forwarded-For, Forwarded) are refused: one value set by the proxy only.
 */
function clientIpHeaderOf(env: Env): string | undefined {
  const set = env.KAMUBASE_CLIENT_IP_HEADER?.trim().toLowerCase();
  if (set === undefined || set === "") return env.FLY_APP_NAME ? "fly-client-ip" : undefined;
  if (set === "none") return undefined;
  if (!/^[a-z0-9-]{1,64}$/.test(set)) throw new Error("KAMUBASE_CLIENT_IP_HEADER must be a header name, or none");
  if (set === "x-forwarded-for" || set === "forwarded") {
    throw new Error(`KAMUBASE_CLIENT_IP_HEADER cannot be ${set}: a client can add to that chain. Name the one header the proxy sets (Fly-Client-IP on Fly), or none.`);
  }
  return set;
}

export function loadConfig(env: Env = readEnv()): Config {
  const port = Number(env.PORT ?? 8080);
  const authSecret = env.KAMUBASE_AUTH_SECRET ?? "";
  if (authSecret !== "" && authSecret.length < 32) {
    throw new Error("KAMUBASE_AUTH_SECRET must be at least 32 characters");
  }
  const maxUploadBytes = Number(env.KAMUBASE_MAX_UPLOAD_BYTES || DEFAULT_MAX_UPLOAD_BYTES);
  if (!Number.isSafeInteger(maxUploadBytes) || maxUploadBytes <= 0) {
    throw new Error("KAMUBASE_MAX_UPLOAD_BYTES must be a positive whole number of bytes");
  }
  return {
    dataDir: env.KAMUBASE_DATA_DIR ?? "./data",
    port,
    baseUrl: env.KAMUBASE_URL ?? `http://localhost:${port}`,
    authSecret,
    trustedOrigins: (env.KAMUBASE_TRUSTED_ORIGINS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    instanceId: env.KAMUBASE_INSTANCE_ID ?? "",
    ownerEmails: (env.KAMUBASE_OWNER_EMAILS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
    mailUrl: env.KAMUBASE_MAIL_URL ?? "",
    emailFromName: env.KAMUBASE_EMAIL_FROM_NAME ?? "",
    s3: loadS3(env),
    maxUploadBytes,
    clientIpHeader: clientIpHeaderOf(env),
    mailAllowPrivate: env.KAMUBASE_MAIL_ALLOW_PRIVATE === "1",
    backup: loadBackup(env),
    ...loadPlatform(env, env.KAMUBASE_URL ?? `http://localhost:${port}`),
  };
}

/**
 * The platform's agent tokens: both settings or neither; the key set over
 * https (http only to this machine, for development). In the browser host
 * (the editor's preview) also the preview's own origin over http, such as
 * http://d-<id>.localhost:5190 in development: the preview's service worker
 * answers it, so the request never leaves the browser.
 */
function loadPlatform(env: Env, baseUrl: string): Pick<Config, "platformJwksUrl" | "platformIssuer"> {
  const jwks = env.KAMUBASE_PLATFORM_JWKS_URL?.trim() ?? "";
  const issuer = env.KAMUBASE_PLATFORM_ISSUER?.trim() ?? "";
  if (!jwks && !issuer) return {};
  if (!jwks || !issuer) throw new Error("KAMUBASE_PLATFORM_JWKS_URL and KAMUBASE_PLATFORM_ISSUER go together: set both, or neither");
  let url: URL;
  try {
    url = new URL(jwks);
  } catch {
    throw new Error("KAMUBASE_PLATFORM_JWKS_URL must be a URL");
  }
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  const ownOrigin = () => host().name === "browser" && url.origin === originOf(baseUrl);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && (local || ownOrigin()))) throw new Error("KAMUBASE_PLATFORM_JWKS_URL must be https:");
  return { platformJwksUrl: jwks, platformIssuer: issuer };
}

const originOf = (u: string): string | null => {
  try {
    return new URL(u).origin;
  } catch {
    return null;
  }
};

/** On when the platform set a replica (the bucket), or a folder for one in development. */
function loadBackup(env: Env): BackupConfig | undefined {
  const restoreId = env.KAMUBASE_RESTORE_ID?.trim() || undefined;
  const replicated = Boolean(env.KAMUBASE_REPLICA_BUCKET || env.KAMUBASE_REPLICA_FILE_DIR);
  if (!replicated && !restoreId) return undefined;
  return { replicated, socket: (replicated && env.KAMUBASE_REPLICATION_SOCKET) || undefined, restoreId };
}
