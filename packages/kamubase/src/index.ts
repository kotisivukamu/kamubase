// First: the platform. On Node this installs the Node host (src/node/); the
// browser runtime's build leaves the module out and installs its own at boot.
import "./node/install.ts";
import type { DatabaseSync } from "node:sqlite";
import type { ServerType } from "@hono/node-server";
import { betterAuth, type BetterAuthOptions } from "better-auth";
import { APIError, isAPIError } from "better-auth/api";
import { getSchema } from "better-auth/db";
import { getMigrations } from "better-auth/db/migration";
import { emailOTP, magicLink } from "better-auth/plugins";
import { type Context, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { type AreaPlace, areaTexts, mountAppArea } from "./apparea.ts";
import { loadAssets } from "./assets.ts";
import { defaultName, endpointsOf, listed, recordSurface, refuseName, SUPERADMIN_AUTH_OPEN, USER_AUTH_OPEN } from "./authsurface.ts";
import { createAudit } from "./audit.ts";
import { type CronClock, type CronDefinition, type CronRun, createCron, CRON_SHUTDOWN_GRACE_MS, CRON_TICK_PATH } from "./cron.ts";
import { type Config, DEFAULT_MAX_UPLOAD_BYTES, loadConfig, serverLimits } from "./config.ts";
import { CP, cpNav, mountControlPlane, safeNext, type SettingSource, type UsageSeries } from "./controlplane.ts";
import { cpTexts } from "./cptext.ts";
import { type DataExport, deleteUser, mountDataPages, type SetupStep, type UserDeleteHook } from "./datapages.ts";
import { backupHealth } from "./backup.ts";
import { BLUEPRINT_NAME, type Blueprint } from "./blueprint.ts";
import { type MigrationFolder, openDatabase, runMigrations, schemaSources, tableClashes, volumeAuthSecret } from "./db.ts";
import { createMailServers } from "./mailservers.ts";
import { CSRF_FIELD, CSRF_HEADER, csrfTokens, withCsrf } from "./csrf.ts";
import { createOwnMailer, type OwnMailer, type TransportSettings } from "./outbound.ts";
import type { Sender } from "./mime.ts";
import { createMailer, type MailEvents, type SendEmail, type SendEmailBatch, type SendEmailOverride } from "./email.ts";
import { type Env, readEnv } from "./env.ts";
import { frontDoorPage, frontDoorTexts, type Place } from "./frontdoor.ts";
import { legalPage } from "./legal.ts";
import { iconIco, iconPng, iconSvg } from "./icons.ts";
import { type AppPageOptions, type NavItem, type PageOptions, pageHeaders, type PublicShell, renderAppShell, renderShell, setNoPrefetch, type ShellPageOptions, type ShellUser, type Viewer } from "./layout.ts";
import { LIBRARY_NO_PREFETCH, pageResponse, partialRedirects, partialTargets, refuseSpeculative } from "./partial.ts";
import { clientKey, createLimitStore, LIBRARY_LIMITS, type LimitResult, type LimitRule, networkKey, normalizeKey } from "./ratelimit.ts";
import type { User } from "./pools.ts";
import { createRoleStore, ensureRoleTables, type RoleDefinition, type Roles, type RoleStore, validateRoles } from "./roles.ts";
import { type Secrets, secretsFromEnv } from "./secrets.ts";
import { loadSite, type Site, type SiteLang, themeCss } from "./site.ts";
import { createLocalStorage, createS3Storage, type Storage } from "./storage.ts";
import { styleGuide, styleGuideEnabled } from "./styleguide.ts";
import { createSuperadminPool, SUPERADMIN_BASE_PATH, type SuperadminIdentity } from "./superadmin.ts";
import { createUi, type MenuItem, type Ui } from "./ui.ts";
import type { Html } from "./html.ts";
import { cookieOf, inRequestLang, isLang, LANG_NAMES, type Localized, textOf, LANG_COOKIE, LANG_HEADER, LANG_PATH, requestLang, resolveLang, runInLang } from "./lang.ts";
import { addLibraryTools } from "./agenttools.ts";
import { agentOf, MCP_BODY_LIMIT, mountAgents, type ToolArea, type ToolDefinition, type ToolSuperadmin } from "./mcp.ts";
import { createUsage } from "./usage.ts";
import { toHex } from "./bytes.ts";
import { host, NotInPreview, notInPreviewTexts, type Served } from "./host.ts";
import { baseName } from "./paths.ts";

export { HTTPException } from "hono/http-exception";
// The user pool's link sign-in with an app's own mail (`createApp({ auth })`), from the library's one copy of Better Auth.
export { magicLink } from "better-auth/plugins";
export { BLUEPRINT_NAME, type Blueprint, defineBlueprint } from "./blueprint.ts";
export type { MigrationFolder } from "./db.ts";
export type { Context } from "hono";
export type { DatabaseSync } from "node:sqlite";
export type { BackupConfig, Config, S3Config, ServerLimits } from "./config.ts";
export type { BackupHealth } from "./backup.ts";
export { serverLimits, UPLOAD_FLOOR_BYTES_PER_SECOND } from "./config.ts";
export type { EmailMessage, MailEvent, MailEvents, SendEmail, SendEmailBatch, SendEmailOverride, SendResult } from "./email.ts";
export { buildMessage, isMailAddress, type OutgoingMail, type Sender } from "./mime.ts";
export { type DeliveryResult, dotStuff, isPrivateAddress, MailTransportError, openSmtp, resolveMailHost, type SendHooks, SMTP_PORTS, type SmtpConnection, type SmtpOptions, type SmtpSettings } from "./smtp.ts";
export { MAIL_SECRETS, MailServerNotConfirmedError, type MailSession, type OwnMailer, signAwsRequest, type TransportSettings, transportProblem } from "./outbound.ts";
export {
  checkSenderDomain,
  COMMON_DKIM_SELECTORS,
  confirmSnsSubscription,
  type SenderDomainCheck,
  sesFeedbackEvents,
  SNS_CERT_FETCHES_PER_HOUR,
  SNS_MAX_AGE_SECONDS,
  type SnsMessage,
  snsStringToSign,
  verifySnsMessage,
} from "./feedback.ts";
export { csvChunks, type DataExport, type SetupStep, toCsv, type UserDeleteHook } from "./datapages.ts";
export type { UsageSeries } from "./controlplane.ts";
export { AGENT_GRANT_DAYS, AGENT_LEVELS, AGENT_SCOPES, type AgentGrant, type AgentLevel, type AgentScope, agentOf, CORE_AREAS, checkToolInput, LEGACY_VERSIONS, type Localized, MCP_BODY_LIMIT, MODERN_VERSIONS, type ToolArea, type ToolContext, type ToolDefinition, type ToolField, type ToolInput, type ToolSuperadmin } from "./mcp.ts";
export { iconLinks } from "./icons.ts";
export {
  CRON_DEFAULT_TIMEOUT_SECONDS,
  CRON_HISTORY,
  CRON_MAX_TIMEOUT_SECONDS,
  CRON_SHUTDOWN_GRACE_MS,
  CRON_TICK_PATH,
  type CronClock,
  type CronLog,
  type CronRun,
  type CronRunRow,
  type CronStatus,
  type CronTrigger,
} from "./cron.ts";
export { CRON_MAX_INTERVAL_MINUTES, CRON_MIN_INTERVAL_MINUTES, type CronSchedule, describeSchedule, nextDue, parseSchedule, type Schedule, type Weekday } from "./schedule.ts";
export type { RoleDefinition, RoleHolder, Roles } from "./roles.ts";
export type { Superadmin, User } from "./pools.ts";
export { SUPERADMIN_FRESH_SECONDS, SUPERADMIN_SESSION_SECONDS } from "./superadmin.ts";
export type { Secrets } from "./secrets.ts";
export type { DownloadUrlOptions, FileEntry, Storage, UploadUrlOptions } from "./storage.ts";
export { type Assets, loadAssets } from "./assets.ts";
export { randomToken, sha256Hex, verifyHmacSha256Hex } from "./crypto.ts";
export { NotInPreview, type PreviewFeature } from "./host.ts";
export { type Env, readEnv } from "./env.ts";
export type { Place } from "./frontdoor.ts";
export { safeNext } from "./controlplane.ts";
export { type Attrs, attrs, type Content, cx, Html, html, ICON_NAMES, icon, type IconName, raw, render } from "./html.ts";
export type { AppPageOptions, CspAllow, NavItem, PageOptions, PublicShell, PublicShellPage } from "./layout.ts";
export {
  type ButtonOptions,
  type ButtonVariant,
  type CardOptions,
  type Column,
  type Crumb,
  createUi,
  type FormOptions,
  type MenuItem,
  type Tab,
  type TableOptions,
  type Target,
  type Tone,
  type Ui,
} from "./ui.ts";
export { DEFAULT_LANGS, escapeHtml, loadSite, type Site, type SiteLang, SITE_LANGS, siteImageOrigins, themeCss } from "./site.ts";
export { acceptLanguage, type Dictionary, isLang, localized, localizedRecord, textOf, LANG_COOKIE, LANG_HEADER, LANG_LOCALES, LANG_NAMES, LANG_PATH, type LangInputs, type LangSource, resolveLang } from "./lang.ts";
export { isSpeculative, PARTIAL_HEADER, partialTargets } from "./partial.ts";
export { clientKey, LIBRARY_LIMITS, networkKey, type LimitBy, type LimitOverrides, type LimitResult, type LimitRule } from "./ratelimit.ts";

/**
 * A named rate limit of the app (`app.rateLimit(rule)`). Methods take the
 * request and, for limits by `account` or `recipient`, the key (a user id
 * or an address; addresses are compared lowercased); limits by `client`
 * count the caller's address (`clientKey`: IPv4, or the IPv6 /64), by
 * `network` its wider network (`networkKey`: the IPv4 /24, the IPv6 /48).
 */
export interface RateLimit {
  readonly rule: Readonly<Required<LimitRule>>;
  /** Counts one hit if within the limit, and says whether it was. A refused hit is not counted. */
  check(c: Context, key?: string): LimitResult;
  /** `check`, and over the limit throws: the library answers 429 with Retry-After (a page, a partial's toast, or JSON). */
  enforce(c: Context, key?: string): void;
  /** Whether a hit would be allowed now, without counting one. */
  peek(c: Context, key?: string): LimitResult;
  /** Counts one hit whatever the count (a failure noticed after the fact, e.g. a wrong signature). */
  hit(c: Context, key?: string): void;
  /** Forgets the key's hits. */
  reset(c: Context, key?: string): void;
}

export type AuthOptions = Omit<BetterAuthOptions, "database" | "secret" | "baseURL" | "basePath" | "databaseHooks">;

/** What Better Auth callbacks (magic links, verification mails) need before the app exists. */
export interface AuthHelpers {
  sendEmail: SendEmail;
  config: Config;
  env: Env;
  /** The site settings, its languages included. */
  site: Site;
  /** The language of the request being served (a callback runs inside one): an app's own sign-in mail goes in it. */
  lang: () => SiteLang;
}

/** Role powers count only for a sign-in at most this old (a sliding session renewal does not extend them). */
export const ROLE_SESSION_SECONDS = 7 * 24 * 3600;

/** The largest request body any route takes unless the app raises it for that route (`app.bodyLimit`). */
export const DEFAULT_BODY_LIMIT = 1024 * 1024;
/** The most `app.bodyLimit` may allow. File uploads go to storage (`app.storage.uploadUrl`), not through a route. */
export const MAX_BODY_LIMIT = 64 * 1024 * 1024;

export interface CreateAppOptions {
  /**
   * The app's own folder of `*.sql` migration files, usually
   * `new URL("../migrations/app", import.meta.url)`, or several folders,
   * applied in the order given after the blueprints'. The ledger records a
   * file as `<folder name>/<file>` (`app/001_notes.sql`), so folder names
   * must differ from each other and from the blueprints' names.
   */
  migrations?: string | URL | (string | URL)[];
  /**
   * The blueprints mounted on this app (`blueprints: [comments(), courses()]`),
   * in this order: their migrations first (each folder recorded under the
   * blueprint's name), then the app's own, then each blueprint's `install`.
   * See AGENTS.md, "Blueprints".
   */
  blueprints?: readonly Blueprint<any>[];
  /**
   * The user pool, at `/auth`: the audience and the role-holders. `true`
   * (default): anyone may sign up. `"invite-only"`: no sign-up surface at
   * all; only an address a superadmin invited to a role may make an account,
   * by emailed link (the newsletter's editors). `false`: no user accounts.
   */
  users?: boolean | "invite-only";
  /** Extra Better Auth options for the user pool, e.g. a magic-link plugin with the app's own wording. */
  auth?: AuthOptions | ((helpers: AuthHelpers) => AuthOptions);
  /** The app's roles (moderator, teacher, editor). Superadmins grant only these, in the control plane. */
  roles?: RoleDefinition[];
  /** Replaces the send-API/log mailer; tests use it to capture messages. Returning nothing counts as logged. */
  sendEmail?: SendEmailOverride;
  /** Reaches the platform's mail API (sends, events) and its agent key set (KAMUBASE_PLATFORM_JWKS_URL). Default the global fetch; tests stub it. */
  fetch?: typeof fetch;
  /** Extra CA certificates (PEM) the SMTP client of `app.mailer` trusts besides the system's; for tests with a local server. */
  smtpCa?: string;
  /** The app's defaults for the site settings (e.g. its name); `KAMUBASE_SITE_*` in env win. */
  site?: Partial<Site>;
  /** What the front door says when `KAMUBASE_SITE_INTRO` is unset, per language. */
  defaultIntro?: Partial<Record<SiteLang, string>>;
  /**
   * The body of every public page (`renderPage`'s layouts, the blueprints'
   * public pages, the error pages): the repo's own header, footer and
   * background (src/site/shell.ts in a new repo). The control plane, the
   * agents' pages and the style guide keep the library's.
   */
  publicShell?: PublicShell;
  /** The app's kind, for agents and the platform's dashboard (`talk`, `lms`, `news`). Default `base`. */
  appType?: string;
  /** More for the agents' instructions (the MCP server's `instructions`, for superadmins' agents), after the library's. English. */
  agentInstructions?: string;
  /** Time and timers of the scheduled jobs (`app.cron`); tests pass a fake clock. */
  clock?: CronClock;
  /** Overrides the environment; meant for tests. */
  config?: Config;
  /** Where `app.env` and (without `config`) the config are read from. Default the process environment. */
  env?: Env;
}

export interface App {
  config: Config;
  /** The environment the app was started with. App code reads its own variables here, never from `process.env`. */
  env: Env;
  /** The SQLite database on the volume. Synchronous API (`node:sqlite`). */
  db: DatabaseSync;
  /** Add the app's own routes here. They win over `pages` and the library's front door. */
  routes: Hono;
  /**
   * An app's default pages: they answer only where no route in `routes` does.
   * Of two blueprints' default front pages (`GET /`), the first mounted answers.
   */
  pages: Hono;
  /** Name, intro, logo, languages and accent, from `KAMUBASE_SITE_*`. `site.lang` is the default language, `site.langs` every language the app speaks. */
  site: Site;
  /**
   * The language of this request, one of `site.langs` (see AGENTS.md,
   * "Languages"): a client script's `KB-Lang` header, the visitor's choice
   * (the language switch's cookie), the signed-in person's saved language,
   * the browser's Accept-Language, else `site.lang`. Pick texts with it:
   * `TEXTS[app.lang(c)]`. Agents' tools (`/mcp`) are always `en`.
   */
  lang(c: Context): SiteLang;
  /**
   * The language of mail to a user (a `User`, or an address): their saved
   * language (set when the account was made and when they switch), else
   * `site.lang`. Mail asked for on a page (a sign-in link) goes in `app.lang(c)` instead.
   */
  userLang(user: User | string): SiteLang;
  /** The language switch for a page of the app's own (`renderPage` shells have it already): empty with one language. */
  langSwitch(c: Context, next?: string): Html;
  /** Whether the app has user accounts (`createApp({ users })`). */
  hasUserPool: boolean;
  /** Adds a place to the admin home at /admin and, with an `href`, to the admin shell's sidebar. */
  addPlace(place: Place): void;
  /**
   * The design system's HTML helpers (buttons, fields, tables, ...). Their
   * own few words follow the language of the request being served (in a
   * scheduled job, the default); `ui.lang` says which. `createUi(lang)`
   * makes a set for one language.
   */
  ui: Ui;
  /**
   * Path prefixes of the app's GET routes that do something (a download
   * that is audited, a link that uses up a token): ui.js never prefetches
   * them and a speculative request for them is refused. Better: keep GET
   * routes free of side effects (show a page with a POST button).
   */
  noPrefetch(...prefixes: string[]): void;
  /** For a partial update (`ui.partial`): the region names the request asks for, or null for an ordinary request. */
  partialTargets(c: Context): string[] | null;
  /** A page in the `page` (default) or `focus` layout, with the strict CSP. */
  renderPage(c: Context, page: PageOptions): Response;
  /**
   * A view of the app's admin area in the `app` shell, for role-holders:
   * the signed-in user must hold one of the app's roles (`requireRole`'s
   * rules). Otherwise a browser is sent to sign in, or gets a 403 page.
   * Checks of a particular role stay the route's own.
   */
  renderAppPage(c: Context, page: AppPageOptions): Promise<Response>;
  /** The signed-in user, or a 401. */
  requireUser(c: Context): Promise<User>;
  /** The signed-in user, or null. */
  getUser(c: Context): Promise<User | null>;
  /**
   * Whether the signed-in person still has to accept the terms (their first
   * sign-in, or new terms): the sign-in page asks before anything else and
   * posts `POST /auth-terms/accept`. Until then `?next=` should not be followed.
   */
  termsPending(user: User): boolean;
  /**
   * How the audience signs in, for the app's own sign-in page: `codes`, the
   * sign-in email carries a 6-digit code besides the link
   * (`POST /auth/sign-in/email-otp`); `inviteOnly`, only invited addresses
   * may sign in, and nobody signs up.
   */
  signInOptions: { codes: boolean; inviteOnly: boolean };
  /** The front page's intro in a language: `KAMUBASE_SITE_INTRO` as written (content is not translated), else the app's `defaultIntro` in that language. */
  intro(lang: SiteLang): string;
  /** What deleting an account also removes, one line each, from the apps' delete hooks: for the account page (`/profile`). */
  accountDeleteNotes(lang: SiteLang): string[];
  /**
   * The signed-in user holding `role` (or any of the roles), or a 401/403
   * (a page is sent to the sign-in, `/?next=`). Counts only: a verified
   * address, a sign-in at most `ROLE_SESSION_SECONDS` old, an account not
   * disabled, and a request from this instance's own pages, or from the
   * customer's trusted sites for a role declared `crossSite`.
   */
  requireRole(c: Context, role: string | readonly string[]): Promise<User>;
  /** `requireRole`'s nullable form. */
  getUserWithRole(c: Context, role: string | readonly string[]): Promise<User | null>;
  /**
   * Records what a role-holder did in the audit trail (the control plane's
   * Audit), or what a superadmin did through an agent (a tool's
   * `ctx.superadmin`: written as the superadmin, `via` the agent). Never a secret.
   */
  audit(actor: User | ToolSuperadmin, action: string, target?: string, detail?: string): void;
  sendEmail: SendEmail;
  sendEmailBatch: SendEmailBatch;
  mailEvents: MailEvents;
  /**
   * The customer's own sending account (SMTP or Amazon SES) for an app's
   * mass mail, From `from`. Credentials are the secrets `MAIL_SECRETS`
   * names, read at each use; nothing is cached. See AGENTS.md, "The
   * customer's own mail".
   */
  mailer(settings: TransportSettings, from: Sender): OwnMailer;
  /** The caller's IP as the library trusts it (the proxy's one header, `config.clientIpHeader`, else the TCP peer). */
  clientIp(c: Context): string | undefined;
  /**
   * A rate limit of the app's own, named by the app ("subscribe", 5 per
   * hour by client). Define each once, when the app is made; the name is
   * unique among the app's and the library's limits. Limits by recipient
   * are kept in SQLite across restarts; see AGENTS.md, "Rate limits".
   */
  rateLimit(rule: LimitRule): RateLimit;
  /** The answer the library gives a request over a limit: 429 with Retry-After, as a page, a partial's message or JSON. */
  tooMany(c: Context, retryAfter: number): Response;
  /**
   * The largest request body `path` takes, in bytes, instead of
   * `DEFAULT_BODY_LIMIT` (1 MiB): higher for an import, lower for a webhook.
   * `path` is exact (`/admin/subscribers/import`) or a prefix ending in
   * `/*` (`/hooks/*`); the longest match wins. At most `MAX_BODY_LIMIT`.
   * The library's own paths (`/auth/*`, `/_/*`, ...) keep theirs. A bigger
   * body gets a 413 before the route runs.
   */
  bodyLimit(path: string, maxBytes: number): void;
  /**
   * A first-run step on /admin and the control plane's overview, shown until every step is done.
   * Labels an app gives the library (steps, places, exports, usage, audit words, the deletion note)
   * are one text or one per language (`{ fi, en }`), shown in the request's language.
   */
  addSetupStep(step: SetupStep): void;
  /** One of the app's data sets, downloadable as CSV in the control plane (audited). */
  addExport(dataset: DataExport): void;
  /** One of the app's daily figures on the control plane's usage page (comments per day). */
  addUsage(series: UsageSeries): void;
  /** Runs, in the deletion's transaction, when an account is deleted (by its owner or a superadmin). */
  onUserDelete(hook: UserDeleteHook["run"], note?: Localized): void;
  /** Words for the app's own audit actions, one text or one per language (`{ "comment.approve": { fi: "hyväksyi kommentin", en: "approved a comment" } }`). */
  addAuditLabels(labels: Record<string, Localized>): void;
  /**
   * An area of the app's tools for agents (`{ name: "comments", title: { fi: "Kommentit", en: "Comments" } }`):
   * the approval page grants each area none, read or write. Declare it
   * before the tools that name it. The library's areas: data, users,
   * files, cron, monitoring, settings.
   */
  toolArea(def: ToolArea): void;
  /**
   * A tool for agents at `/mcp` (see AGENTS.md, "Agents (MCP)"). Agents are
   * superadmins' only, within the access per area the superadmin approved:
   * the tool names its `area`; a read grant gives the area's read tools,
   * write all of them. The handler gets the superadmin (`ctx.superadmin`)
   * and calls the same shared operation the app's route calls, with that
   * superadmin as the actor (audited "via agent").
   */
  tool<I = Record<string, unknown>>(def: ToolDefinition<I>): void;
  /**
   * A scheduled job (see AGENTS.md, "Scheduled jobs"): `{ every: "15m" }` or
   * `{ at: "03:00", days?, timeZone }`. Runs on its due times while the
   * machine is up, and when the platform wakes it through `POST /_cron/tick`.
   * Declared when the app is made, next to its routes and tools.
   */
  cron(job: CronJob): void;
  /** Roles of user accounts. Granted by superadmins in the control plane only. */
  roles: Roles;
  /** What a mounted blueprint's `install` returned (its API), by the blueprint itself. Throws for one not mounted. */
  blueprint<API>(blueprint: Blueprint<API>): API;
  /** Runs at the start of `close()`, before the database closes (a blueprint's timers, a flag its loops check). */
  onClose(hook: () => void): void;
  /** Runs once `listen()` has started the server (work a blueprint does at start, such as a first sync). */
  onListen(hook: () => void): void;
  storage: Storage;
  /** The instance's secrets, from env `KB_SECRET_<NAME>` as it was at start (`app.secrets.get("NAME")`). Read-only. */
  secrets: Secrets;
  fetch(request: Request): Response | Promise<Response>;
  listen(): ServerType;
  close(): void;
  /**
   * What a stop signal does: stops the scheduler, gives running jobs
   * `graceMs` (default `CRON_SHUTDOWN_GRACE_MS`) with their signals aborted,
   * then `close()`.
   */
  shutdown(graceMs?: number): Promise<void>;
}

/** The app's things a scheduled job's handler gets, besides its run (`CronRun`): no request. */
export interface CronAppContext {
  app: App;
  db: DatabaseSync;
  storage: Storage;
  secrets: Secrets;
  sendEmail: SendEmail;
  sendEmailBatch: SendEmailBatch;
}
/** A scheduled job's handler context: the app's things and the run's own (name, signal, dueAt, log, audit). */
export type CronContext = CronAppContext & CronRun;
/** A scheduled job, as `app.cron` takes it. */
export type CronJob = CronDefinition<CronAppContext>;

/** The library's version, from its package.json (read once, at the first createApp: the browser host is installed after load). */
let libraryVersion: string | undefined;
const versionOf = (): string => {
  if (libraryVersion === undefined) {
    const bytes = host().files.read(host().path(new URL("../package.json", import.meta.url)));
    libraryVersion = bytes ? (JSON.parse(new TextDecoder().decode(bytes)) as { version: string }).version : "unknown";
  }
  return libraryVersion;
};

/** The one header Better Auth reads the client IP from (sessions' ipAddress), set by the library alone. */
const CLIENT_IP_HEADER = "x-kamubase-client-ip";
/** Strict-Transport-Security of an https instance: a year, this host only, no preload. */
const HSTS = "max-age=31536000";

/**
 * Who is calling, for rate limits and consent records. The one header the
 * proxy sets (`config.clientIpHeader`: Fly-Client-IP on Fly) when it holds
 * exactly one IP address; otherwise, and off a proxy, the TCP peer. Never a
 * chain such as X-Forwarded-For, to which a client can add.
 */
export function clientIp(headers: Headers, peer: string | undefined, trustedHeader?: string): string | undefined {
  if (trustedHeader) {
    const value = headers.get(trustedHeader)?.trim();
    if (value && host().isIP(value)) return value;
  }
  return peer || undefined;
}

// Thrown by a rate limit; the error handler turns it into the 429 answer.
const RATE_LIMITED = Symbol("kamubase.rate-limited");
const rateLimited = (retryAfter: number) => Object.assign(new HTTPException(429, { message: "Too many requests", cause: RATE_LIMITED }), { retryAfter });

/**
 * Instances of different customers are sibling subdomains of one domain; a
 * sibling can set a cookie for the whole domain but not a `__Host-` one.
 * The prefix needs Secure, so it applies on https only.
 */
function hostLockedCookies(baseUrl: string): BetterAuthOptions["advanced"] {
  if (new URL(baseUrl).protocol !== "https:") return {};
  const named = (name: string) => ({ name: `__Host-kamubase.${name}` });
  return {
    useSecureCookies: false,
    defaultCookieAttributes: { secure: true },
    cookies: { session_token: named("session_token"), session_data: named("session_data"), account_data: named("account_data"), dont_remember: named("dont_remember") },
  };
}

// Thrown by the access checks; the error handler turns them into a sign-in redirect or a 403 page.
const AREA_SIGN_IN = Symbol("kamubase.area-sign-in");
const AREA_FORBIDDEN = Symbol("kamubase.area-forbidden");
const CP_SIGN_IN = Symbol("kamubase.cp-sign-in");
const CP_FORBIDDEN = Symbol("kamubase.cp-forbidden");

const isAreaPath = (p: string) => p === "/admin" || p.startsWith("/admin/");
const isCpPath = (p: string) => p === CP || p.startsWith(`${CP}/`);
/**
 * The agents' authorization server (the superadmin pool's OAuth endpoints):
 * agents call registration, token and revocation from their own process,
 * with no Origin. A browser's Origin other than this instance's is refused.
 */
const isAgentAuthPath = (p: string) => p.startsWith(`${SUPERADMIN_BASE_PATH}/oauth2/`);
/** Paths that answer this instance's own pages only: no CORS, writes need the exact Origin. */
const isOwnOnlyPath = (p: string) => isAreaPath(p) || isCpPath(p) || p === "/mcp/approve" || p === LANG_PATH;
/** Agents' paths: no CORS at all (agents are not browsers; the dashboard reads the metadata server-side). */
const isAgentPath = (p: string) => p === "/mcp" || p.startsWith("/.well-known/");
/** Superadmin-pool endpoints that take a form body (OAuth's token and revocation requests); every other POST under /auth and /_/auth takes JSON only. */
const FORM_OAUTH = new Set(["/oauth2/token", "/oauth2/revoke"]);
const isJson = (type: string | undefined) => (type ?? "").split(";")[0]!.trim().toLowerCase() === "application/json";

const SITE_SETTINGS: [keyof Site, string][] = [
  ["name", "KAMUBASE_SITE_NAME"],
  ["intro", "KAMUBASE_SITE_INTRO"],
  ["logoUrl", "KAMUBASE_SITE_LOGO_URL"],
  ["iconUrl", "KAMUBASE_SITE_ICON_URL"],
  ["lang", "KAMUBASE_SITE_LANG"],
  ["langs", "KAMUBASE_SITE_LANGS"],
  ["accent", "KAMUBASE_SITE_ACCENT"],
];

export async function createApp(options: CreateAppOptions = {}): Promise<App> {
  const userPool = options.users !== false;
  const inviteOnly = options.users === "invite-only";
  if (!userPool && options.auth) throw new Error("createApp: `auth` configures the user pool, and `users: false` turns it off. Pass one of them.");
  const blueprints = options.blueprints ?? [];
  const blueprintNames = new Set<string>();
  for (const b of blueprints) {
    if (typeof b?.name !== "string" || !BLUEPRINT_NAME.test(b.name) || typeof b.install !== "function") {
      throw new Error(`createApp: blueprints must be made with defineBlueprint (a name of lowercase letters, digits and -, and install), not ${JSON.stringify(b?.name)}`);
    }
    if (blueprintNames.has(b.name)) throw new Error(`createApp: the blueprint ${b.name} is mounted twice`);
    blueprintNames.add(b.name);
  }
  // Who registered what, for an error that names both sides of a clash.
  const ownerName = (owner: string) => (owner === "" ? "the app itself" : `the blueprint ${owner}`);
  const roleOwner = new Map<string, string>();
  const roleDefs: RoleDefinition[] = [];
  for (const [owner, defs] of [["", options.roles ?? []] as const, ...blueprints.map((b) => [b.name, b.roles ?? []] as const)]) {
    for (const d of defs) {
      const other = roleOwner.get(d.name);
      if (other !== undefined) throw new Error(`createApp: the role ${d.name} is declared by both ${ownerName(other)} and ${ownerName(owner)}. Rename one of them (a blueprint's code is in src/<name>/).`);
      roleOwner.set(d.name, owner);
      roleDefs.push(d);
    }
  }
  if (!userPool && roleDefs.length) throw new Error("createApp: roles belong to user accounts; `users: false` has none.");
  validateRoles(roleDefs);
  const env = options.env ?? readEnv();
  const config = options.config ?? loadConfig(env);
  const loaded = loadSite(env, config.baseUrl, options.site);
  const site: Site = loaded.intro ? loaded : { ...loaded, intro: options.defaultIntro?.[loaded.lang] ?? "" };
  // A blueprint speaks only the languages it has texts in: an instance set to speak another stops at the start.
  for (const b of blueprints) {
    const missing = b.langs ? site.langs.filter((l) => !b.langs!.includes(l)) : [];
    if (missing.length) {
      throw new Error(
        `createApp: the blueprint ${b.name} has no texts in ${missing.join(", ")} (it has ${b.langs!.join(", ")}). Set KAMUBASE_SITE_LANGS to languages it has, or add the texts to src/${b.name}/ and the language to its langs.`,
      );
    }
  }
  /** The front door's intro in a language: KAMUBASE_SITE_INTRO as written (content is not translated), else the app's default sentence in that language. */
  const introIn = (lang: SiteLang): string => (loaded.intro ? site.intro : (options.defaultIntro?.[lang] ?? options.defaultIntro?.[site.lang] ?? ""));
  // Only when Litestream really runs (its socket is set by the entrypoint): with nobody else checkpointing, the WAL would grow forever.
  const db = openDatabase(config.dataDir, { replicated: Boolean(config.backup?.socket) });
  const secrets = secretsFromEnv(env);
  const mailer = createMailer(
    { ...config, emailFromName: config.emailFromName || site.name },
    options.fetch ?? fetch,
    () => secrets.find("KAMUBASE_MAIL_TOKEN"),
    // The browser host's outbox when the app gives none (Node has none: the send API or the log).
    options.sendEmail ?? host().sendEmail,
  );
  const sendEmail = mailer.send;
  const secret = config.authSecret || volumeAuthSecret(config.dataDir);
  const ownOrigin = new URL(config.baseUrl).origin;
  // Where a signed-out role-holder is sent (with ?next=): the library's
  // sign-in, unless the app has its own page there (the LMS's).
  const signInPath = "/sign-in";
  const base = config.baseUrl.replace(/\/+$/, "");
  // The library's words in the request's language (lang.ts); mail picks the recipient's.
  const at = inRequestLang(areaTexts, () => site.lang);
  const send = (to: string, mail: { subject: string; text: string }) =>
    void sendEmail({ to, ...mail }).catch((err) => console.error(`kamubase: mail to ${to} failed:`, err));

  // ---------- The user pool: the audience and the role-holders ----------

  const extraAuth = typeof options.auth === "function" ? options.auth({ sendEmail, config, env, site, lang: () => requestLang(site.lang) }) : options.auth;
  if (extraAuth && "databaseHooks" in extraAuth) throw new Error("createApp: the user pool's databaseHooks are the library's (roles, sign-in records).");
  const ownMagicLink = (extraAuth?.plugins ?? []).some((p) => p.id === "magic-link");
  if (inviteOnly && ownMagicLink) throw new Error("createApp: an invite-only user pool uses the library's own sign-in link.");
  // Filled once the role tables exist (below); the hooks run only on requests.
  let roleStore: RoleStore | null = null;
  const userExists = (email: string) => db.prepare(`SELECT 1 FROM "user" WHERE lower(email) = ?`).get(email.toLowerCase()) !== undefined;
  const linkPlugin = magicLink({
    // Stored hashed: a read of the table (a backup, the control plane) yields no usable link.
    storeToken: "hashed",
    sendMagicLink: async ({ email, url }) => {
      // Invite-only: a link only for an account or an invited address. The form answers the same either way.
      if (inviteOnly && !userExists(email) && !roleStore?.invitedAddress(email)) return;
      // The same email carries a code for the device the person asked on
      // (the link may open in another browser, or a scanner may spend it).
      // Made here, not by the plugin's own send endpoint (closed), so one
      // request is one email and one set of limits.
      const code = codePlugin ? await createCode(email) : null;
      // In the language of the page the link was asked on.
      await sendEmail({ to: email, ...frontDoorTexts(requestLang(site.lang)).mail(site.name, url, code) });
    },
  });
  // The code: 6 digits, hashed at rest, 5 minutes, 3 tries per code. Only
  // POST /sign-in/email-otp is open over HTTP (authsurface.ts). Not with an
  // app's own magic-link plugin: that app sends its own mail.
  const codePlugin = ownMagicLink
    ? null
    : emailOTP({
        storeOTP: "hashed",
        expiresIn: 300,
        allowedAttempts: 3,
        disableSignUp: inviteOnly,
        // Never called: the plugin's send endpoint is closed, the code goes out with the link.
        sendVerificationOTP: async () => {},
      });
  let createCode: (email: string) => Promise<string | null> = async () => null;
  const authOptions: BetterAuthOptions = {
    // The library's own rate limits apply in front of the pool (LIBRARY_LIMITS, ratelimit.ts).
    rateLimit: { enabled: false },
    ...extraAuth,
    // A sign-up never signs in: Better Auth then answers a taken address
    // the same as a new one (no USER_ALREADY_EXISTS), so the form does not
    // tell anyone which addresses have accounts. The client signs in with
    // the password next (kamutalk's widget does).
    emailAndPassword: { ...(inviteOnly ? { enabled: false } : { enabled: true }), ...extraAuth?.emailAndPassword, autoSignIn: false },
    plugins: [...(extraAuth?.plugins ?? []), ...(ownMagicLink ? [] : [linkPlugin]), ...(codePlugin ? [codePlugin] : [])],
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (inviteOnly && !roleStore?.invitedAddress(user.email)) return false;
            if (user.name) refuseName(user.name);
            // A link sign-up has no name; the address's local part stands in.
            return { data: { ...user, name: user.name || defaultName(user.email) } };
          },
          after: async (user) => {
            usage.count("sign_ups");
            // The account's language: the page's it was made on, until the person switches.
            db.prepare(`INSERT INTO _kamubase_user_state (user_id, lang) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET lang = coalesce(lang, excluded.lang)`).run(user.id, requestLang(site.lang));
          },
        },
        update: {
          // /update-user changes the person's display name and nothing else
          // (no picture URL, no other field); a name is checked wherever it is set.
          before: async (data, ctx) => {
            if (ctx?.path === "/update-user") {
              const other = Object.entries(data).filter(([k, v]) => v !== undefined && k !== "name" && k !== "updatedAt");
              if (other.length) throw new APIError("BAD_REQUEST", { message: "Only the name can be changed here" });
            }
            if ("name" in data) refuseName(data.name);
            return { data };
          },
        },
      },
      session: {
        create: {
          before: async (session) => !isDisabled(session.userId),
          after: async (session, ctx) => {
            const how = ctx?.path === "/sign-in/email" ? "password" : ctx?.path === "/magic-link/verify" ? "link" : ctx?.path === "/sign-in/email-otp" ? "code" : ctx?.path?.startsWith("/sign-up") ? "sign-up" : null;
            if (!how) return;
            usage.count("sign_ins");
            db.prepare(
              `INSERT INTO _kamubase_user_state (user_id, last_sign_in_at) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET last_sign_in_at = excluded.last_sign_in_at`,
            ).run(session.userId, new Date().toISOString());
            const email = (db.prepare(`SELECT email FROM "user" WHERE id = ?`).get(session.userId) as { email: string } | undefined)?.email ?? "";
            // A proven address takes up the roles a superadmin invited it to.
            for (const role of roleStore?.claim(session.userId) ?? []) audit.record("system", "system", "role.grant", email, role);
            const held = roleStore?.grantsOf(session.userId) ?? [];
            if (held.length === 0) return;
            audit.record("users", email, "user.sign_in", null, [how, session.ipAddress].filter(Boolean).join(" "));
            // A role-holder's password could be anyone's who has it: the mailbox hears of it.
            if (how === "password") send(email, areaTexts(userLang(email)).mailPasswordSignIn(site.name, new Date().toISOString().replace("T", " ").slice(0, 16) + " UTC", `${base}/`));
          },
        },
      },
    },
    advanced: { ...hostLockedCookies(config.baseUrl), ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] }, ...extraAuth?.advanced },
    database: db,
    secret,
    baseURL: config.baseUrl,
    basePath: "/auth",
    trustedOrigins: [...config.trustedOrigins, ...((extraAuth?.trustedOrigins as string[] | undefined) ?? [])],
  };
  const auth = userPool ? betterAuth(authOptions) : null;
  if (auth && codePlugin) {
    const api = auth.api as unknown as { createVerificationOTP(o: { body: { email: string; type: "sign-in" } }): Promise<string> };
    createCode = (email) =>
      api.createVerificationOTP({ body: { email, type: "sign-in" } }).catch((err: unknown) => {
        console.error("kamubase: sign-in code not made:", err);
        return null;
      });
  }

  // Auth tables first, so app migrations can reference user(id).
  if (auth) {
    await (await getMigrations(authOptions)).runMigrations();
    ensureRoleTables(db);
    db.exec(
      `CREATE TABLE IF NOT EXISTS _kamubase_user_state (
         user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
         last_sign_in_at TEXT,
         disabled_at TEXT,
         -- When the person accepted the terms, and which (the site's terms URL, or the library's default).
         terms_accepted_at TEXT,
         terms_version TEXT,
         -- The person's language (lang.ts): the page's when the account was made, then their choice.
         lang TEXT
       )`,
    );
    const stateColumns = db.prepare("PRAGMA table_info(_kamubase_user_state)").all() as { name: string }[];
    if (!stateColumns.some((c) => c.name === "lang")) db.exec("ALTER TABLE _kamubase_user_state ADD COLUMN lang TEXT");
  }
  // The terms a person accepts on the door after their first sign-in; new terms (another URL) ask again.
  const termsVersion = site.termsUrl ?? "kamubase-default-1";
  const termsAccepted = (userId: string): boolean =>
    userPool && db.prepare("SELECT 1 FROM _kamubase_user_state WHERE user_id = ? AND terms_accepted_at IS NOT NULL AND terms_version = ?").get(userId, termsVersion) !== undefined;
  /** A user's saved language (one of the site's), by id, or null. */
  const savedUserLang = (userId: string): SiteLang | null => {
    if (!userPool) return null;
    const row = db.prepare("SELECT lang FROM _kamubase_user_state WHERE user_id = ?").get(userId) as { lang: string | null } | undefined;
    return isLang(row?.lang, site.langs) ? row.lang : null;
  };
  /** The language of mail to a user: saved, else the default. */
  const userLang = (who: User | string): SiteLang => {
    if (!userPool) return site.lang;
    const id = typeof who === "string" ? (db.prepare(`SELECT id FROM "user" WHERE lower(email) = ?`).get(who.trim().toLowerCase()) as { id: string } | undefined)?.id : who.id;
    return (id && savedUserLang(id)) || site.lang;
  };
  const isDisabled = (userId: string) =>
    userPool && db.prepare("SELECT 1 FROM _kamubase_user_state WHERE user_id = ? AND disabled_at IS NOT NULL").get(userId) !== undefined;
  if (auth) roleStore = createRoleStore(db, roleDefs);
  const usage = createUsage(db, userPool);
  const roles: Roles = roleStore ?? { has: () => noUserPool(), of: () => noUserPool(), holders: () => noUserPool(), definitions: () => [] };

  const local = config.s3 ? null : createLocalStorage(db, config, secret);
  const s3 = config.s3;
  const storage = s3
    ? createS3Storage(s3, () => ({
        accessKeyId: secrets.find("AWS_ACCESS_KEY_ID"),
        secretAccessKey: secrets.find("AWS_SECRET_ACCESS_KEY"),
      }))
    : local!.storage;
  // The blueprints' folders first (labelled with their names), then the app's own (labelled with the folder's name).
  const pathOf = (d: string | URL) => host().path(d).replace(/[\\/]+$/, "");
  const migrationFolders: MigrationFolder[] = [
    ...blueprints.flatMap((b) => (b.migrations === undefined ? [] : [{ label: b.name, dir: pathOf(b.migrations) }])),
    ...(options.migrations === undefined ? [] : Array.isArray(options.migrations) ? options.migrations : [options.migrations]).map((d) => ({ label: baseName(pathOf(d)), dir: pathOf(d) })),
  ];
  const tableProblems = tableClashes(migrationFolders);
  if (tableProblems.length) {
    db.close();
    throw new Error(`createApp: ${tableProblems.join(" ")} Rename the table in one of them (a blueprint's migrations are in migrations/<name>/).`);
  }
  if (migrationFolders.length) {
    let applied: string[];
    try {
      applied = runMigrations(db, migrationFolders);
    } catch (err) {
      db.close();
      throw err;
    }
    if (applied.length > 0) console.log(`kamubase: applied migrations ${applied.join(", ")}`);
  }
  const schema = schemaSources(migrationFolders);

  // ---------- Superadmins: the control plane ----------

  const audit = createAudit(db);
  const mailServers = createMailServers(db);
  const superadmins = await createSuperadminPool({ db, baseUrl: config.baseUrl, secret, site, sendEmail, audit, ipHeader: CLIENT_IP_HEADER });
  superadmins.syncPlatform(config.ownerEmails ?? []);
  // The pools' tables (the agents' OAuth tables are the superadmin pool's).
  const hiddenTables = new Set([...(userPool ? Object.keys(getSchema(authOptions)) : []), ...Object.keys(getSchema(superadmins.options))]);

  // ---------- Rate limits ----------

  const limitStore = createLimitStore(db, config.limits);
  const keyOf = (rule: Required<LimitRule>, c: Context, key: string | undefined): string => {
    if (rule.by === "client") return clientKey(callerIp(c));
    if (rule.by === "network") return networkKey(callerIp(c));
    if (typeof key !== "string" || key.trim() === "") {
      throw new Error(`rate limit "${rule.name}" counts by ${rule.by}: pass the ${rule.by === "account" ? "account (a user id or address)" : "recipient's address"}`);
    }
    return normalizeKey(key);
  };
  const rateLimit = (given: LimitRule): RateLimit => {
    const l = limitStore.limiter(given);
    return {
      rule: l.rule,
      check: (c, key) => l.take(keyOf(l.rule, c, key)),
      enforce: (c, key) => {
        const r = l.take(keyOf(l.rule, c, key));
        if (!r.ok) throw rateLimited(r.retryAfter);
      },
      peek: (c, key) => l.peek(keyOf(l.rule, c, key)),
      hit: (c, key) => l.hit(keyOf(l.rule, c, key)),
      reset: (c, key) => l.reset(keyOf(l.rule, c, key)),
    };
  };
  const limits = Object.fromEntries(Object.entries(LIBRARY_LIMITS).map(([k, rule]) => [k, rateLimit(rule)])) as Record<keyof typeof LIBRARY_LIMITS, RateLimit>;

  // ---------- Scheduled jobs (app.cron) ----------

  // The app object, once made: a job's handler gets it (and its parts) in its context.
  let self: App | undefined;
  const cron = createCron<CronAppContext>({
    db,
    clock: options.clock,
    context: () => ({ app: self!, db, storage, secrets, sendEmail, sendEmailBatch: mailer.sendBatch }),
    audit: (job, action, target, detail) => audit.record("system", `cron: ${job}`, action, target ?? null, detail ?? null),
    redact: (text) => {
      let out = text;
      for (const name of secrets.names()) {
        const value = secrets.find(name);
        if (value && value.length >= 4) out = out.split(value).join("[secret]");
      }
      return out;
    },
  });

  const root = new Hono();
  // One set of helpers per language; `ui` is the request's (lang.ts).
  const uis = new Map(site.langs.map((l) => [l, createUi(l)] as const));
  const uiNow = (): Ui => uis.get(requestLang(site.lang)) ?? uis.get(site.lang)!;
  const ui = new Proxy({} as Ui, {
    get: (_, key) => Reflect.get(uiNow(), key),
    has: (_, key) => Reflect.has(uiNow(), key),
    ownKeys: () => Reflect.ownKeys(uiNow()),
    getOwnPropertyDescriptor: (_, key) => ({ ...Reflect.getOwnPropertyDescriptor(uiNow(), key), configurable: true }),
  });
  const noPrefetch: string[] = [...LIBRARY_NO_PREFETCH];
  setNoPrefetch(ui, noPrefetch);
  const ct = inRequestLang(cpTexts, () => site.lang);
  /** Where the language switch brings the visitor back to: this page (a GET), else the front page. */
  const hereOf = (c: Context): string => {
    if (c.req.method !== "GET") return "/";
    const url = new URL(c.req.url);
    // A sign-in's own next= is passed on only as safe as the door would take it.
    const inner = url.searchParams.get("next");
    if (inner !== null) url.searchParams.set("next", safeNext(inner, "/"));
    // The outcome of an earlier action (?error=, ?done=, a message) is not
    // carried over: it would be stale in the other language, and text from
    // the address is never put on a page, not even in a hidden field.
    for (const key of ["error", "done", "message", "notice"]) url.searchParams.delete(key);
    return safeNext(url.pathname + url.search, "/");
  };
  const langSwitch = (c: Context, next?: string): Html => ui.langSwitch({ langs: site.langs, next: next ?? hereOf(c) });
  // The app's public shell draws every page but the operators' own: the
  // control plane, the agents' sign-in and approval, the style guide. A
  // broken shell in the repo must not lock a superadmin out.
  const coreOwned = (path: string) => isCpPath(path) || path === "/mcp" || path.startsWith("/mcp/") || path.startsWith("/_kamubase/");
  const renderPage = (c: Context, page: PageOptions): Response => {
    const own = coreOwned(c.req.path);
    const viewer: Viewer = (!own && viewers.get(c.req.raw)) || { user: null, admin: false, signIn: !own && userPool };
    return pageResponse(c, renderShell(site, ui, page, langSwitch(c), own ? undefined : options.publicShell, viewer), page.status ?? 200, pageHeaders(site, page.allow));
  };
  const tooMany = (c: Context, retryAfter: number): Response => {
    const seconds = Math.max(1, Math.ceil(retryAfter));
    const headers = { "retry-after": String(seconds), "cache-control": "no-store" };
    const text = ui.texts.tooManyText(seconds);
    // A partial update shows the message as its toast; the page stays as it was.
    if (partialTargets(c)) return c.json({ error: text }, 429, headers);
    if ((c.req.header("accept") ?? "").includes("text/html")) {
      const res = renderPage(c, {
        layout: "focus",
        status: 429,
        noindex: true,
        title: `${ui.texts.tooManyTitle} · ${site.name}`,
        main: ui.result({ tone: "warning", icon: "clock", title: ui.texts.tooManyTitle, text, actions: isCpPath(c.req.path) ? ui.button({ label: ct.nav.overview, href: "/_/" }) : ui.button({ label: at.frontPage, href: "/" }) }),
      });
      for (const [k, v] of Object.entries(headers)) res.headers.set(k, v);
      return res;
    }
    // message: the same text in the request's language, which the sign-in pages show.
    return c.json({ error: "Too many requests", code: "RATE_LIMITED", retryAfter: seconds, message: text }, 429, headers);
  };
  root.onError((err, c) => {
    if (err instanceof HTTPException && err.cause === RATE_LIMITED) return tooMany(c, (err as HTTPException & { retryAfter: number }).retryAfter);
    if (err instanceof NotInPreview) {
      // A browser host (the editor's preview) refuses what needs a server.
      const t = notInPreviewTexts(requestLang(site.lang), err.feature);
      if (c.req.method === "GET" && (c.req.header("accept") ?? "").includes("text/html")) {
        return renderPage(c, { layout: "focus", status: 501, noindex: true, main: ui.result({ tone: "warning", icon: "info", title: t.title, text: t.text }) });
      }
      return c.json({ error: t.text, code: "not_available_in_preview", feature: err.feature }, 501);
    }
    if (err instanceof HTTPException) {
      const page = c.req.method === "GET" && (c.req.header("accept") ?? "").includes("text/html");
      const next = () => {
        const url = new URL(c.req.url);
        return encodeURIComponent(safeNext(url.pathname + url.search, "/"));
      };
      if (page && err.cause === AREA_SIGN_IN) return c.redirect(`${signInPath}?next=${next()}`, 303);
      if (page && err.cause === CP_SIGN_IN) return c.redirect(`/_/?next=${next()}`, 303);
      if (page && (err.cause === AREA_FORBIDDEN || err.cause === CP_FORBIDDEN)) {
        const home = err.cause === CP_FORBIDDEN ? "/_/" : "/";
        return renderPage(c, { layout: "focus", status: 403, noindex: true, main: ui.result({ tone: "danger", icon: "lock", title: err.message, actions: ui.button({ label: at.frontPage, href: home }) }) });
      }
      return c.json({ error: err.message }, err.status);
    }
    console.error(err);
    return c.json({ error: "Internal error" }, 500);
  });

  // An https instance tells browsers to come back over https only, for a
  // year: every answer, pages, JSON, assets and errors alike. Not for its
  // subdomains (they are other customers' instances, or the customer's own
  // site's) and no preload. Plain http (local development) gets none.
  if (new URL(config.baseUrl).protocol === "https:") {
    root.use("*", async (c, next) => {
      await next();
      try {
        c.res.headers.set("strict-transport-security", HSTS);
      } catch {
        // A response with immutable headers (a fetch's): copied with the header added.
        const res = new Response(c.res.body, c.res);
        res.headers.set("strict-transport-security", HSTS);
        c.res = res;
      }
    });
  }
  // Usage: every request but static assets counted (daily, no person); failed and slow ones logged without query or caller.
  const notCounted = /^\/(healthz|_kamubase\/.*|favicon\.ico|icon\.svg|apple-touch-icon\.png|site\.css)$/;
  // A prefetch of a GET that does something is refused before it counts or runs (see partial.ts).
  root.use("*", refuseSpeculative(() => noPrefetch));
  root.use("*", async (c, next) => {
    if (notCounted.test(c.req.path)) return next();
    const started = performance.now();
    await next();
    const status = c.res.status;
    // A flood of 4xx from one client must not push everyone else's rows out of the kept log (R12).
    const log = !(status >= 400 && status < 500 && status !== 404) || limits.loggedClientError.check(c).ok;
    usage.request(c.req.method, c.req.path, status, performance.now() - started, status >= 500 ? c.error?.message : undefined, log);
  });
  // The backup add-on adds its state (times and the platform's restore id only); without it, just ok.
  const backup = backupHealth(config.backup, config.dataDir);
  // With scheduled jobs, the next due time (nothing else about them).
  root.get("/healthz", async (c) => {
    const next = cron.count > 0 ? cron.next() : undefined;
    return c.json({ ok: true, ...(await backup()), ...(next !== undefined ? { cron: { next: next === null ? null : new Date(next).toISOString() } } : {}) });
  });

  // Everything but /healthz answers on the instance's own hostname only.
  const ownHost = new URL(config.baseUrl).host;
  root.use("*", async (c, next) => {
    if (c.req.header("host") !== ownHost) throw new HTTPException(404, { message: "Not found" });
    await next();
  });

  // ---------- The request's language (lang.ts) ----------
  //
  // Chosen once per request and kept for its length: the library's pages,
  // `app.ui` and `app.lang(c)` read it. A signed-in person's saved language
  // costs a session lookup only when no header or cookie decides first; the
  // user pool's lookup is handed on to the request's first `getUser`.
  const https = new URL(config.baseUrl).protocol === "https:";
  const langCookie = https ? `__Host-${LANG_COOKIE}` : LANG_COOKIE;
  const langOfRequest = new WeakMap<Request, SiteLang>();
  const sessionLookups = new WeakMap<Request, ReturnType<NonNullable<typeof auth>["api"]["getSession"]>>();
  const accountLang = async (c: Context): Promise<SiteLang | null> => {
    const cookie = c.req.header("cookie") ?? "";
    if (!cookie.includes("session_token")) return null;
    const path = c.req.path;
    if (isCpPath(path) || path === "/mcp/approve") {
      const s = await superadmins.session(c.req.raw.headers);
      return s ? superadmins.savedLang(s.email) : null;
    }
    if (!auth || path.startsWith("/auth/")) return null;
    const lookup = auth.api.getSession({ headers: c.req.raw.headers });
    sessionLookups.set(c.req.raw, lookup);
    const found = await lookup.catch(() => null);
    return found ? savedUserLang(found.user.id) : null;
  };
  const cacheableText = (res: Response) => /^(text\/html|application\/json)/.test(res.headers.get("content-type") ?? "") && !/no-store/.test(res.headers.get("cache-control") ?? "");
  root.use("*", async (c, next) => {
    let lang: SiteLang;
    // Agents read English; their tools answer in it whatever the instance's languages.
    if (c.req.path === "/mcp") lang = "en";
    else {
      const first = resolveLang({ header: c.req.header(LANG_HEADER), cookie: cookieOf(c.req.header("cookie"), langCookie), langs: site.langs, fallback: site.lang });
      if (first.source !== "default" || site.langs.length < 2) lang = first.lang;
      else {
        const account = await accountLang(c);
        lang = resolveLang({ account, acceptLanguage: c.req.header("accept-language"), langs: site.langs, fallback: site.lang }).lang;
      }
    }
    langOfRequest.set(c.req.raw, lang);
    await runInLang(lang, next);
    // A cached page or JSON answer in one language must not be served for another.
    if (site.langs.length > 1 && cacheableText(c.res)) {
      try {
        c.res.headers.append("vary", "Cookie, Accept-Language, KB-Lang");
      } catch {
        const res = new Response(c.res.body, c.res);
        res.headers.append("vary", "Cookie, Accept-Language, KB-Lang");
        c.res = res;
      }
    }
  });
  // The public shell's account area (PublicShellPage.user, .admin): who is
  // signed in is looked up before the route runs, since renderPage draws
  // synchronously. Only for what may be a page (GET or HEAD of a path with
  // no file extension, not the operators' pages nor /auth/*), and only with
  // a session cookie; the route's own first getUser reuses the lookup.
  const viewers = new WeakMap<Request, Viewer>();
  const pageLike = (path: string) => !coreOwned(path) && !path.startsWith("/auth/") && !/\.[A-Za-z0-9]+$/.test(path);
  if (auth) {
    const pool = auth;
    root.use("*", async (c, next) => {
      if ((c.req.method === "GET" || c.req.method === "HEAD") && (c.req.header("cookie") ?? "").includes("session_token") && pageLike(c.req.path)) {
        const lookup = sessionLookups.get(c.req.raw) ?? pool.api.getSession({ headers: c.req.raw.headers });
        sessionLookups.set(c.req.raw, lookup);
        const found = await lookup.catch(() => null);
        if (found && !isDisabled(found.user.id)) {
          const { id, email, name, emailVerified } = found.user;
          const user = { pool: "users", id, email, name, emailVerified } as User;
          viewers.set(c.req.raw, { user, admin: (roleStore?.of(user).length ?? 0) > 0, signIn: true });
        }
      }
      await next();
    });
  }
  // No request body over its route's limit is read (L1): 1 MiB unless the
  // app set another for the path. Local file uploads stream to disk with
  // their own cap (KAMUBASE_MAX_UPLOAD_BYTES).
  // Agents' JSON-RPC messages are small.
  // The platform's wake-up call takes no body at all.
  const bodyLimits: { path: string; prefix: boolean; max: number }[] = [
    { path: "/mcp", prefix: false, max: MCP_BODY_LIMIT },
    { path: CRON_TICK_PATH, prefix: false, max: 0 },
  ];
  const bodyLimitFor = (path: string): number => {
    let best: { path: string; max: number } | undefined;
    for (const l of bodyLimits) {
      const hit = l.prefix ? path === l.path || path.startsWith(`${l.path}/`) : path === l.path;
      if (hit && (!best || l.path.length > best.path.length || !l.prefix)) best = l;
    }
    return best?.max ?? DEFAULT_BODY_LIMIT;
  };
  root.use("*", async (c, next) => {
    if (c.req.method === "PUT" && c.req.path.startsWith("/_files/")) return next();
    return bodyLimit({
      maxSize: bodyLimitFor(c.req.path),
      onError: () => {
        throw new HTTPException(413, { message: "Request body too large" });
      },
    })(c, next);
  });
  // Partial updates: a redirect back to the same page is followed here, in one round trip.
  root.use("*", partialRedirects((request, env) => root.fetch(request, env as never)));

  // The customer's sites may call the user pool's API with credentials. The
  // admin area and the control plane answer no other origin at all.
  const siteCors = cors({ origin: config.trustedOrigins, credentials: true, allowHeaders: ["content-type", "authorization", LANG_HEADER] });
  root.use("*", async (c, next) => (isOwnOnlyPath(c.req.path) || isAgentPath(c.req.path) || c.req.path === CRON_TICK_PATH ? next() : siteCors(c, next)));
  // Writes from anywhere but the customer's own sites are refused; under
  // /admin and /_/ from anywhere but this instance (a missing Origin too).
  root.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    const safe = c.req.method === "GET" || c.req.method === "HEAD" || c.req.method === "OPTIONS";
    if (!safe) {
      if (isAgentAuthPath(c.req.path) ? origin !== undefined && origin !== ownOrigin : isOwnOnlyPath(c.req.path) ? origin !== ownOrigin : origin && origin !== ownOrigin && !config.trustedOrigins.includes(origin)) {
        throw new HTTPException(403, { message: "Origin not allowed" });
      }
    }
    await next();
  });
  // The control plane's form token (csrf.ts): every state-changing request
  // under /_/ made with a superadmin session (one that still owes its second
  // factor too) carries the token of that session, as a form field or the
  // KB-CSRF header; the Origin check above stays. Requests without a
  // session (the sign-in itself) act as nobody and need none. Every HTML
  // page under /_/ gets the token in its POST forms and a meta tag.
  const csrf = csrfTokens(secret);
  root.use(`${CP}/*`, async (c, next) => {
    const session = await superadmins.session(c.req.raw.headers);
    if (!session) return next();
    const method = c.req.method;
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      let sent = c.req.header(CSRF_HEADER);
      const type = (c.req.header("content-type") ?? "").toLowerCase();
      if (!sent && (type.startsWith("application/x-www-form-urlencoded") || type.startsWith("multipart/form-data"))) {
        const field = (await c.req.raw.clone().formData().catch(() => null))?.get(CSRF_FIELD);
        sent = typeof field === "string" ? field : undefined;
      }
      if (!csrf.matches(sent, session.sessionId)) {
        const text = ct.csrf.text;
        if (partialTargets(c)) return c.json({ error: text }, 403, { "cache-control": "no-store" });
        if ((c.req.header("accept") ?? "").includes("text/html")) {
          return renderPage(c, { layout: "focus", status: 403, noindex: true, title: `${ct.csrf.title} · ${site.name}`, main: ui.result({ tone: "danger", icon: "lock", title: ct.csrf.title, text, actions: ui.button({ label: ct.nav.overview, href: "/_/" }) }) });
        }
        return c.json({ error: text, code: "CSRF" }, 403, { "cache-control": "no-store" });
      }
    }
    await next();
    if (!(c.res.headers.get("content-type") ?? "").includes("text/html") || c.res.body === null) return;
    const headers = new Headers(c.res.headers);
    headers.delete("content-length");
    c.res = new Response(withCsrf(await c.res.text(), csrf.token(session.sessionId)), { status: c.res.status, statusText: c.res.statusText, headers });
  });
  const callerIp = (c: Context): string | undefined => {
    const peer = (c.env as { incoming?: { socket?: { remoteAddress?: string } } } | undefined)?.incoming?.socket?.remoteAddress;
    return clientIp(c.req.raw.headers, peer, config.clientIpHeader);
  };
  const withClientIp = (c: Context): Request => {
    const headers = new Headers(c.req.raw.headers);
    headers.delete(CLIENT_IP_HEADER);
    const ip = callerIp(c);
    if (ip) headers.set(CLIENT_IP_HEADER, ip);
    return new Request(c.req.raw, { headers, duplex: "half" } as RequestInit);
  };
  // Rate limits in front of both pools (LIBRARY_LIMITS).
  const emailIn = async (c: Context): Promise<string> => {
    const body = (await c.req.raw.clone().json().catch(() => null)) as { email?: unknown } | null;
    return typeof body?.email === "string" ? normalizeKey(body.email) : "";
  };
  const poolLimits = (cp: boolean): MiddlewareHandler => async (c, next) => {
    const sub = c.req.path.slice(cp ? SUPERADMIN_BASE_PATH.length : "/auth".length);
    // Better Auth's endpoints answer over HTTP only where authsurface.ts lists
    // them as open; every other one (and any a Better Auth upgrade adds) is a
    // 404 here, before any limit counts it. The library calls what it needs
    // of the rest on the server, after its own checks.
    if (!listed(cp ? SUPERADMIN_AUTH_OPEN : USER_AUTH_OPEN, c.req.method, sub)) throw new HTTPException(404, { message: "Not found" });
    if (c.req.method !== "POST") return next();
    // The limits below read the address from a JSON body, and Better Auth
    // also takes form-encoded ones: a body of another type would be a guess
    // nobody counts. So JSON only, but for the agents' token and revocation
    // endpoints, which OAuth says take forms (and which no limit keys on a field).
    if (!(cp && FORM_OAUTH.has(sub)) && !isJson(c.req.header("content-type"))) {
      return c.json({ error: "Send JSON (content-type: application/json)", code: "UNSUPPORTED_MEDIA_TYPE" }, 415);
    }
    if (sub === "/sign-in/magic-link") {
      (cp ? limits.cpLinkRequest : limits.linkRequest).enforce(c);
      const to = await emailIn(c);
      const link = cp ? limits.cpLink : limits.link;
      if (to) {
        const r = link.peek(c, to);
        if (!r.ok) throw rateLimited(r.retryAfter);
      }
      await next();
      // Only a request that went through counts: one refused before any
      // mail (a malformed body's 400) leaves the address its links. An
      // address without an account (or not invited, or no member of the
      // control panel) is answered 200 as well and counts alike, so the
      // limit tells nothing about which addresses have accounts.
      if (to && c.res.status === 200) link.hit(c, to);
      return;
    }
    if (!cp && sub === "/sign-in/email-otp") {
      limits.codeRequest.enforce(c);
      const to = await emailIn(c);
      if (to) {
        const r = limits.code.check(c, to);
        if (!r.ok) throw rateLimited(r.retryAfter);
      }
      return next();
    }
    if (cp && sub === "/sign-in/email-otp") {
      limits.cpSignInCodeRequest.enforce(c);
      const to = await emailIn(c);
      if (to) {
        const r = limits.cpSignInCode.check(c, to);
        if (!r.ok) throw rateLimited(r.retryAfter);
      }
      await next();
      // Every refusal answers alike (a wrong, expired, used up or never
      // sent code, an address that is no superadmin's), so the answers
      // tell nothing about which addresses are members.
      if (c.res.status !== 200) c.res = c.json({ code: "INVALID_OTP", message: "Invalid code" }, 400, { "cache-control": "no-store" });
      return;
    }
    if (sub === "/sign-in/email") {
      (cp ? limits.cpPassword : limits.password).enforce(c);
      const account = await emailIn(c);
      const failures = cp ? limits.cpFailedPassword : limits.failedPassword;
      if (account) {
        const r = failures.peek(c, account);
        if (!r.ok) throw rateLimited(r.retryAfter);
      }
      await next();
      if (account && c.res.status === 401) failures.hit(c, account);
      return;
    }
    if (!cp && sub.startsWith("/sign-up/")) limits.signUp.enforce(c);
    else limits.authRequest.enforce(c);
    return next();
  };
  if (auth) {
    root.use("/auth/*", poolLimits(false));
    root.on(["GET", "POST"], "/auth/*", (c) => auth.handler(withClientIp(c)));
  }
  // The superadmin pool answers over HTTP only what the control plane's own
  // pages call (SUPERADMIN_AUTH_OPEN, checked in poolLimits). The rest of
  // Better Auth's endpoints (the two-factor plugin's enable, disable and
  // backup codes, account and session changes) the library calls on the
  // server after its own checks (fresh sign-in, rate limits, audit), so a
  // session that still owes its second factor, or a stolen one, cannot
  // reach them directly.
  // It is also the agents' authorization server: it answers what an agent
  // calls (authorize, token, registration, revocation, metadata), never
  // client or consent management (the approval is /mcp/approve's).
  root.use(`${SUPERADMIN_BASE_PATH}/*`, poolLimits(true));
  root.on(["GET", "POST"], `${SUPERADMIN_BASE_PATH}/*`, async (c) => {
    // A connection past its 90 days, or of someone no longer a superadmin, refreshes no more.
    if (c.req.path === `${SUPERADMIN_BASE_PATH}/oauth2/token`) {
      const form = await c.req.raw
        .clone()
        .formData()
        .catch(() => null);
      const refresh = form?.get("grant_type") === "refresh_token" ? form.get("refresh_token") : null;
      if (typeof refresh === "string" && !(await agents.refreshAllowed(refresh))) {
        return c.json({ error: "invalid_grant", error_description: "The approval has expired; approve the agent again" }, 400, { "cache-control": "no-store" });
      }
    }
    if (c.req.path === `${SUPERADMIN_BASE_PATH}/oauth2/register`) {
      limits.agentRegistration.enforce(c);
      const res = await superadmins.auth.handler(withClientIp(c));
      agents.pruneClients();
      return res;
    }
    return superadmins.auth.handler(withClientIp(c));
  });
  if (local) root.on(["GET", "PUT"], "/_files/*", (c) => local.handle(c));

  // The platform's wake-up call (AGENTS.md, "Scheduled jobs"): runs what is
  // due without waiting for it and says when to call next. Nothing goes in
  // (no body, no parameters read), nothing about the jobs comes out.
  root.post(CRON_TICK_PATH, (c) => {
    // Called server-side by the platform: a browser (any Origin) has no business here.
    if (c.req.header("origin") !== undefined) throw new HTTPException(403, { message: "Origin not allowed" });
    limits.cronTick.enforce(c);
    const next = cron.tick("tick");
    return c.json({ next: next === null ? null : new Date(next).toISOString() }, 200, { "cache-control": "no-store" });
  });
  // The instance's public description for the platform: what app this is,
  // where agents connect, and the scheduled jobs with their next due times.
  // No run results, no error texts, nothing about people. Reading it runs nothing.
  root.get("/.well-known/kamubase", (c) =>
    c.json(
      {
        version: 1,
        app: { type: options.appType ?? "base", name: site.name, lang: site.lang, langs: site.langs },
        mcp: { url: `${base}/mcp`, metadata: `${base}/.well-known/oauth-protected-resource/mcp` },
        cron: {
          tick: `${base}${CRON_TICK_PATH}`,
          next: ((n) => (n === null ? null : new Date(n).toISOString()))(cron.next()),
          jobs: cron.jobs().map((j) => ({
            name: j.name,
            title: j.title === undefined ? null : typeof j.title === "string" ? { en: j.title } : j.title,
            schedule: j.schedule,
            next: j.nextDue === null ? null : new Date(j.nextDue).toISOString(),
          })),
        },
      },
      200,
      { "cache-control": "no-store" },
    ),
  );

  // ---------- Who is asking ----------

  /**
   * A request this instance's own pages made: no other Origin (a customer's
   * site may share the cookie's site, so SameSite alone does not cover it),
   * no cross-site fetch. A top-level navigation from elsewhere (a link in a
   * mail) may still show a page.
   */
  const fromOwnPages = (c: Context): boolean => {
    const origin = c.req.header("origin");
    if (origin !== undefined && origin !== ownOrigin) return false;
    const fetchSite = c.req.header("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return c.req.method === "GET" && c.req.header("sec-fetch-mode") === "navigate";
    return true;
  };
  const fromTrustedSite = (c: Context): boolean => {
    const origin = c.req.header("origin");
    return origin !== undefined && config.trustedOrigins.includes(origin);
  };

  type Session = { user: User; createdAt: Date; sessionId: string };
  const sessionOf = async (c: Context): Promise<Session | null> => {
    if (!auth) return noUserPool();
    // The language's lookup of this request, once (later calls look again: the session may have changed).
    const early = sessionLookups.get(c.req.raw);
    sessionLookups.delete(c.req.raw);
    const found = await (early ?? auth.api.getSession({ headers: c.req.raw.headers }));
    if (!found || isDisabled(found.user.id)) return null;
    const { id, email, name, emailVerified } = found.user;
    usage.active(id);
    return { user: { pool: "users", id, email, name, emailVerified } as User, createdAt: new Date(found.session.createdAt), sessionId: found.session.id };
  };
  const getUser = async (c: Context): Promise<User | null> => (await sessionOf(c))?.user ?? null;
  const requireUser = async (c: Context): Promise<User> => {
    const user = await getUser(c);
    if (!user) throw new HTTPException(401, { message: "Sign in required" });
    return user;
  };

  type RoleCheck = { user: User } | { error: HTTPException; stale?: string };
  const checkRole = async (c: Context, wanted: string | readonly string[]): Promise<RoleCheck> => {
    const names = typeof wanted === "string" ? [wanted] : [...wanted];
    for (const n of names) if (!roleDefs.some((r) => r.name === n)) throw new Error(`requireRole: ${n} is not one of the app's roles (createApp({ roles }))`);
    const session = await sessionOf(c);
    if (!session) return { error: new HTTPException(401, { message: "Sign in required", cause: AREA_SIGN_IN }) };
    // Which of the wanted roles may act from where this request came. The
    // admin area (/admin) is this instance's own pages only, whatever the role.
    const own = fromOwnPages(c);
    const crossSite = fromTrustedSite(c) && !isOwnOnlyPath(c.req.path);
    const allowed = own ? names : crossSite ? names.filter((n) => roleDefs.find((r) => r.name === n)?.crossSite) : [];
    if (allowed.length === 0) return { error: new HTTPException(403, { message: "Not allowed from this site", cause: AREA_FORBIDDEN }) };
    const store = roleStore!;
    const holds = () => allowed.some((n) => store.has(session.user, n));
    if (!holds() && session.user.emailVerified) for (const r of store.claim(session.user.id)) audit.record("system", "system", "role.grant", session.user.email, r);
    if (!holds()) return { error: new HTTPException(403, { message: at.noAccessTitle, cause: AREA_FORBIDDEN }) };
    if (Date.now() - session.createdAt.getTime() > ROLE_SESSION_SECONDS * 1000) {
      return { error: new HTTPException(401, { message: at.staleTitle, cause: AREA_SIGN_IN }), stale: session.sessionId };
    }
    return { user: session.user };
  };
  const requireRole = async (c: Context, role: string | readonly string[]): Promise<User> => {
    const r = await checkRole(c, role);
    if ("error" in r) {
      // A role-holder's sign-in too old for the role: that session ends, so
      // the sign-in page it is sent to asks for a fresh link (no loop back).
      if (r.stale) db.prepare(`DELETE FROM "session" WHERE id = ?`).run(r.stale);
      throw r.error;
    }
    return r.user;
  };
  const getUserWithRole = async (c: Context, role: string | readonly string[]): Promise<User | null> => {
    if (!userPool) return null;
    const r = await checkRole(c, role);
    return "user" in r ? r.user : null;
  };
  const allRoles = roleDefs.map((r) => r.name);

  const getSuperadmin = async (c: Context): Promise<SuperadminIdentity | null> => (fromOwnPages(c) ? superadmins.identify(c.req.raw.headers) : null);
  const requireSuperadmin = async (c: Context): Promise<SuperadminIdentity> => {
    const s = await getSuperadmin(c);
    if (!s) throw new HTTPException(401, { message: "Superadmin sign-in required", cause: CP_SIGN_IN });
    return s;
  };

  // ---------- The language switch ----------

  // POST /_kamubase/lang, `lang` and `next` (a form, or JSON from ui.js):
  // sets the choice's cookie (a year), saves it to the signed-in user's and
  // superadmin's accounts, and sends the browser back to `next` (this
  // instance's own path only). Own pages only: the Origin must be this
  // instance's (checked above, as for /admin), so no other site can switch it.
  root.post(LANG_PATH, async (c) => {
    const json = isJson(c.req.header("content-type"));
    const input: Record<string, unknown> = json ? ((await c.req.json().catch(() => null)) ?? {}) : await c.req.parseBody().catch(() => ({}));
    const lang = typeof input.lang === "string" ? input.lang.trim().toLowerCase() : "";
    if (!isLang(lang, site.langs)) return c.json({ error: `lang must be one of ${site.langs.join(", ")}` }, 400, { "cache-control": "no-store" });
    const user = auth ? await getUser(c) : null;
    if (user) {
      db.prepare(`INSERT INTO _kamubase_user_state (user_id, lang) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET lang = excluded.lang`).run(user.id, lang);
    }
    const superadmin = await superadmins.identify(c.req.raw.headers);
    if (superadmin) superadmins.setLang(superadmin.email, lang);
    const headers = new Headers({ "cache-control": "no-store" });
    headers.append("set-cookie", `${langCookie}=${lang}; Path=/; Max-Age=${365 * 24 * 3600}; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`);
    if (json) {
      headers.set("content-type", "application/json");
      return new Response(JSON.stringify({ ok: true, lang }), { status: 200, headers });
    }
    headers.set("location", safeNext(typeof input.next === "string" ? input.next : undefined, "/"));
    return new Response(null, { status: 303, headers });
  });

  // ---------- Agents (MCP at /mcp, superadmins only) ----------

  /** What an agent did is written as the superadmin, "via agent: <name>" (mcp.ts marks a tool's superadmin). */
  const viaOf = (actor: unknown): string | null => {
    const agent = agentOf(actor);
    return agent ? `agent: ${agent.name}` : null;
  };
  const agents = mountAgents({
    root,
    db,
    site,
    ui,
    base,
    version: versionOf(),
    appType: options.appType ?? "base",
    instructions: [...blueprints.map((b) => b.agentInstructions), options.agentInstructions].filter((t): t is string => Boolean(t?.trim())).join("\n\n") || undefined,
    pool: superadmins,
    getSuperadmin,
    record: (email, action, target, detail, via) => audit.record("superadmin", email, action, target ?? null, detail ?? null, via ?? null),
    limits: {
      request: (c, key) => limits.agentRequest.check(c, key),
      person: (c, key) => limits.agentPerson.check(c, key),
      unauthorized: (c) => limits.agentUnauthorized.check(c),
      write: (c, key) => limits.agentWrite.check(c, key),
    },
    renderPage,
    fetch: options.fetch ?? fetch,
    platform: config.platformJwksUrl && config.platformIssuer ? { jwksUrl: config.platformJwksUrl, issuer: config.platformIssuer } : undefined,
  });

  // After a link sign-in the front door offers a password; Better Auth's setPassword is server-only.
  const passwords = userPool && authOptions.emailAndPassword?.enabled === true;
  const passwordOf = userPool ? db.prepare("SELECT 1 FROM account WHERE userId = ? AND providerId = 'credential' AND password IS NOT NULL") : null;
  if (auth && passwords) {
    root.post("/auth-password/set", async (c) => {
      await requireUser(c);
      const input = await c.req.json().catch(() => null);
      const newPassword = typeof input?.password === "string" ? input.password : "";
      try {
        await auth.api.setPassword({ body: { newPassword }, headers: c.req.raw.headers });
      } catch (err) {
        if (isAPIError(err)) return c.json({ error: err.message }, err.statusCode as 400);
        throw err;
      }
      return c.json({ ok: true });
    });
  }

  if (auth) {
    root.post("/auth-terms/accept", async (c) => {
      const user = await requireUser(c);
      const input = await c.req.json().catch(() => null);
      if (input?.accept !== true) return c.json({ error: "accept must be true" }, 400);
      db.prepare(
        `INSERT INTO _kamubase_user_state (user_id, terms_accepted_at, terms_version) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET terms_accepted_at = excluded.terms_accepted_at, terms_version = excluded.terms_version`,
      ).run(user.id, new Date().toISOString(), termsVersion);
      audit.record("users", user.email, "user.terms_accept", null, termsVersion);
      return c.json({ ok: true });
    });
  }

  const assets = await loadAssets(new URL("../public", import.meta.url));
  const theme = themeCss(site);
  root.get("/_kamubase/theme.css", (c) => c.body(theme, 200, { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" }));

  // ---------- Pages ----------

  const routes = root;
  const pages = new Hono();
  const places: Place[] = [];
  const setupSteps: SetupStep[] = [];
  const exports: DataExport[] = [];
  const usageSeries: UsageSeries[] = [];
  const userDeleteHooks: UserDeleteHook[] = [];
  const auditLabels: Record<string, Localized> = {};
  const visiblePlaces = async (user: User): Promise<AreaPlace[]> => {
    const mine = roleStore?.of(user) ?? [];
    const out: AreaPlace[] = [];
    for (const p of places) {
      if (p.roles && !p.roles.some((r) => mine.includes(r))) continue;
      if (p.show && !(await p.show(user))) continue;
      out.push({ ...p, label: textOf(p.label, ui.lang), text: p.text === undefined ? undefined : textOf(p.text, ui.lang) });
    }
    return out;
  };
  /** The admin area's shell for a role-holder, with no check: the callers check. */
  const renderAreaShell = async (c: Context, user: User, page: AppPageOptions): Promise<Response> => {
    const nav: NavItem[] = page.nav ?? [
      { label: at.home, href: "/admin", icon: "home" },
      ...(await visiblePlaces(user)).flatMap((p) => (p.href ? [{ label: p.label, href: p.href, icon: p.icon }] : [])),
    ];
    const shellUser: ShellUser = {
      email: user.email,
      name: user.name,
      menu: [
        { label: at.account, href: "/profile", icon: "user" },
        { label: at.publicSite, href: "/", icon: "globe" },
        "separator",
        { label: ui.texts.signOut, icon: "logout", attrs: { "data-kb": "sign-out", "data-kb-auth": "/auth", "data-kb-home": "/" } },
      ],
    };
    const path = new URL(c.req.url).pathname;
    return pageResponse(c, renderAppShell(site, ui, shellUser, path, { ...page, nav }, "/admin", undefined, langSwitch(c)), page.status ?? 200, pageHeaders(site, page.allow));
  };
  const renderAppPage = async (c: Context, page: AppPageOptions): Promise<Response> => {
    if (allRoles.length === 0) throw new HTTPException(403, { message: at.noAccessTitle, cause: AREA_FORBIDDEN });
    return renderAreaShell(c, await requireRole(c, allRoles), page);
  };
  const renderCpShell = (c: Context, sa: SuperadminIdentity, page: ShellPageOptions): Response => {
    const shellUser: ShellUser = {
      email: sa.email,
      name: sa.name,
      menu: [
        { label: ct.menu.account, href: "/_/account", icon: "key" },
        ...(allRoles.length ? [{ label: ct.menu.appArea, href: "/admin", icon: "settings" as const }] : []),
        { label: ct.menu.publicSite, href: "/", icon: "globe" },
        "separator",
        { label: ui.texts.signOut, icon: "logout", attrs: { "data-kb": "sign-out", "data-kb-auth": SUPERADMIN_BASE_PATH, "data-kb-home": "/_/" } },
      ],
    };
    const path = new URL(c.req.url).pathname;
    return pageResponse(c, renderAppShell(site, ui, shellUser, path, { ...page, nav: cpNav(ct), styles: [...(page.styles ?? [])] }, "/_/", ct.badge, langSwitch(c)), page.status ?? 200, pageHeaders(site, page.allow));
  };

  if (roleStore) {
    mountAppArea(root, {
      site,
      ui,
      roles: roleStore,
      signInPath,
      renderPage,
      renderAppPage: (c, page) => renderAppPage(c, page),
      getUser,
      requireAnyRole: (c) => requireRole(c, allRoles),
      places: visiblePlaces,
      setupSteps: async (user) => {
        const out: { label: string; text?: string; href?: string; done: boolean }[] = [];
        for (const step of setupSteps) {
          if (step.show && !(await step.show(user))) continue;
          out.push({ label: textOf(step.label, ui.lang), text: step.text === undefined ? undefined : textOf(step.text, ui.lang), href: step.href, done: await step.done() });
        }
        return out;
      },
    });
  }
  const mountProfilePage = mountDataPages(root, {
    db,
    site,
    ui,
    audit,
    userDeleteHooks,
    userPool,
    renderPage,
    getUser,
    https: new URL(config.baseUrl).protocol === "https:",
  });

  const settings = (): SettingSource[] => {
    const from = (name: string, fallback: "app" | "library"): SettingSource["source"] => (env[name] !== undefined ? "env" : fallback);
    const out: SettingSource[] = [{ name: "KAMUBASE_URL", value: config.baseUrl, source: from("KAMUBASE_URL", "library") }];
    for (const [key, name] of SITE_SETTINGS) {
      const value = key === "langs" ? site.langs.join(",") : String(site[key] ?? "");
      const appDefault = options.site?.[key] !== undefined || (key === "intro" && !loaded.intro && options.defaultIntro?.[site.lang]);
      out.push({ name, value, source: from(name, appDefault ? "app" : "library") });
    }
    const listed: [string, string][] = [
      ["KAMUBASE_TRUSTED_ORIGINS", config.trustedOrigins.join(", ")],
      ["KAMUBASE_OWNER_EMAILS", (config.ownerEmails ?? []).join(", ")],
      ["KAMUBASE_MAIL_URL", config.mailUrl ?? ""],
      ["KAMUBASE_EMAIL_FROM_NAME", config.emailFromName || ""],
      ["BUCKET_NAME", config.s3?.bucket ?? ""],
      ["AWS_ENDPOINT_URL_S3", config.s3?.endpoint ?? ""],
      ["KAMUBASE_INSTANCE_ID", config.instanceId],
      ["KAMUBASE_MAIL_ALLOW_PRIVATE", config.mailAllowPrivate ? "1" : ""],
      ["KAMUBASE_CLIENT_IP_HEADER", config.clientIpHeader ?? ""],
      ["KAMUBASE_PLATFORM_JWKS_URL", config.platformJwksUrl ?? ""],
      ["KAMUBASE_PLATFORM_ISSUER", config.platformIssuer ?? ""],
    ];
    for (const [name, value] of listed) out.push({ name, value, source: from(name, "library"), ...(name === "KAMUBASE_CLIENT_IP_HEADER" && !value ? { unset: "tcpPeer" as const } : {}) });
    return out;
  };
  const cpOps = mountControlPlane(root, {
    db,
    config,
    site,
    ui,
    version: versionOf(),
    pool: superadmins,
    roles: roleStore,
    audit,
    usage,
    hiddenTables,
    schema,
    exports,
    usageSeries,
    auditLabels,
    settings,
    secretNames: () => secrets.names(),
    places: () => places.map((p) => ({ label: textOf(p.label, ui.lang), href: p.href, roles: p.roles })),
    routes: () => {
      const seen = new Set<string>();
      return root.routes
        .filter((r) => r.method !== "ALL" && !r.path.includes("*"))
        .map((r) => ({ method: r.method, path: r.path }))
        .filter((r) => !seen.has(`${r.method} ${r.path}`) && seen.add(`${r.method} ${r.path}`) !== undefined);
    },
    setupSteps: async () => {
      const out: { label: string; text?: string; href?: string; done: boolean }[] = [];
      for (const step of setupSteps) out.push({ label: textOf(step.label, ui.lang), text: step.text === undefined ? undefined : textOf(step.text, ui.lang), href: step.href, done: await step.done() });
      return out;
    },
    cron,
    files: {
      list: () => storage.list(),
      delete: (key) => storage.delete(key),
      uploadUrl: (key, o) => storage.uploadUrl(key, o),
      maxBytes: config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
      bucket: s3 ? s3.bucket : null,
    },
    appType: options.appType ?? "base",
    backupStatus: backup,
    deleteUser: (id) => {
      const u = db.prepare(`SELECT id, email, name, emailVerified FROM "user" WHERE id = ?`).get(id) as { id: string; email: string; name: string; emailVerified: number } | undefined;
      if (u) deleteUser(db, { pool: "users", id: u.id, email: u.email, name: u.name, emailVerified: u.emailVerified === 1 } as User, userDeleteHooks);
    },
    sendEmail,
    userLang,
    mailServers,
    limits: {
      mail: (c, account) => limits.cpMail.enforce(c, account),
      link: (c, address) => limits.cpLink.enforce(c, address),
      code: limits.cpCode,
      failedCode: limits.cpFailedCode,
      refuse: (retryAfter) => {
        throw rateLimited(retryAfter);
      },
    },
    renderPage,
    renderShell: renderCpShell,
    getSuperadmin,
    requireSuperadmin,
    pendingSuperadmin: async (c) => (fromOwnPages(c) ? superadmins.twoFactor.pending(c.req.raw.headers) : null),
    agents,
  });
  // The library's tools (the control plane's own operations), before the app's.
  addLibraryTools(agents, { db, ops: cpOps, audit, roles: allRoles });

  // A living style guide of every component and blueprint, for whoever
  // builds an app: on for a local base URL or with KAMUBASE_STYLEGUIDE=1.
  if (styleGuideEnabled(env, config.baseUrl)) {
    const sample = { pool: "users", id: "styleguide", email: "aino.virtanen@example.fi", name: "Aino Virtanen", emailVerified: true } as unknown as User;
    const guide = styleGuide({ site, ui, renderPage, renderAppPage: (c, page) => renderAreaShell(c, sample, page) });
    root.get("/_kamubase/styleguide", (c) => guide.page(c, ""));
    root.get("/_kamubase/styleguide/:page", (c) => guide.page(c, c.req.param("page")));
    root.post("/_kamubase/styleguide/partial", (c) => guide.post(c));
  }

  // ui.css is some 400 KB (Tailwind and every Basecoat component): sent gzipped (about 45 KB) where accepted.
  root.get("/_kamubase/:file", (c) => assets.response(c.req.param("file"), { "x-content-type-options": "nosniff" }, c.req.raw) ?? c.json({ error: "Not found" }, 404));

  // The defaults go in last, at the first request: a customer's route for the same path wins.
  let sealed = false;
  const seal = () => {
    if (sealed) return;
    sealed = true;
    root.route("/", pages);
    cron.seal();
    const door = async (c: Context) => {
      const user = auth ? await getUser(c) : null;
      const next = c.req.query("next") !== undefined ? safeNext(c.req.query("next"), "/") : undefined;
      // The first sign-in (or new terms) stops at the door for the terms; then on to next.
      const termsPending = user ? !termsAccepted(user.id) : false;
      if (user && next && next !== "/" && !termsPending) return c.redirect(next, 303);
      const page = frontDoorPage({ ...site, intro: introIn(ui.lang) }, ui, {
        userPool,
        termsPending,
        codes: codePlugin !== null,
        user,
        passwords,
        inviteOnly,
        next,
        hasRole: user ? (roleStore?.of(user).length ?? 0) > 0 : false,
        hasPassword: user && passwordOf ? passwordOf.get(user.id) !== undefined : false,
        linkError: c.req.query("error") !== undefined,
        deleted: c.req.query("deleted") !== undefined,
      });
      return renderPage(c, page);
    };
    root.get("/", door);
    root.get("/sign-in", door);
    mountProfilePage();
    // The default privacy policy and terms, or a redirect to the site's own (KAMUBASE_PRIVACY_URL, KAMUBASE_TERMS_URL).
    root.get("/privacy", (c) => (site.privacyUrl ? c.redirect(site.privacyUrl, 302) : renderPage(c, legalPage(site, "privacy", ui.lang))));
    root.get("/terms", (c) => (site.termsUrl ? c.redirect(site.termsUrl, 302) : renderPage(c, legalPage(site, "terms", ui.lang))));
    const iconHeaders = { "cache-control": "public, max-age=3600", "x-content-type-options": "nosniff" };
    const icons = site.iconUrl ? null : { svg: iconSvg(site), ico: iconIco(site), touch: iconPng(site, 180) };
    const icon = (body: string | Uint8Array, type: string) => (c: Context) =>
      icons ? c.body(body as never, 200, { ...iconHeaders, "content-type": type }) : c.redirect(site.iconUrl!, 302);
    root.get("/icon.svg", icon(icons?.svg ?? "", "image/svg+xml"));
    root.get("/favicon.ico", icon(icons?.ico ?? "", "image/x-icon"));
    root.get("/apple-touch-icon.png", icon(icons?.touch ?? "", "image/png"));
    root.get("/site.css", (c) => c.body("", 200, { "content-type": "text/css; charset=utf-8", "cache-control": "public, max-age=300" }));
  };

  // The blueprint installing now ("" outside an install: the app's own code), and who registered each name.
  let installing = "";
  const owners = new Map<string, string>();
  const claim = (kind: string, name: string) => {
    const key = `${kind} ${name}`;
    const other = owners.get(key);
    if (other !== undefined && other !== installing) {
      throw new Error(`${ownerName(installing)} adds the ${kind} ${name}, which ${ownerName(other)} already has. Rename one of them (a blueprint's code is in src/<name>/).`);
    }
    owners.set(key, installing);
  };
  const installed = new Map<Blueprint<unknown>, unknown>();
  const closeHooks: (() => void)[] = [];
  const listenHooks: (() => void)[] = [];

  let served: Served | undefined;
  const close = () => {
    for (const hook of closeHooks.splice(0)) {
      try {
        hook();
      } catch (err) {
        console.error("kamubase: a close hook failed:", err);
      }
    }
    // Stops answering (on Node, kept-alive connections are dropped too).
    served?.close();
    if (db.isOpen) {
      // A job still running is recorded interrupted while the database is open.
      cron.stop();
      usage.close();
      limitStore.close();
      db.close();
    }
  };

  self = {
    config,
    env,
    db,
    routes,
    pages,
    site,
    lang: (c) => langOfRequest.get(c.req.raw) ?? requestLang(site.lang),
    userLang,
    langSwitch,
    hasUserPool: userPool,
    addPlace: (place) => {
      for (const r of place.roles ?? []) if (!allRoles.includes(r)) throw new Error(`addPlace: ${r} is not one of the app's roles`);
      places.push(place);
    },
    ui,
    noPrefetch: (...prefixes) => {
      for (const p of prefixes) if (!p.startsWith("/")) throw new Error(`noPrefetch: ${p} is not a path prefix`);
      noPrefetch.push(...prefixes);
    },
    partialTargets,
    renderPage,
    renderAppPage,
    fetch: (request) => {
      seal();
      return root.fetch(request);
    },
    getUser,
    termsPending: (user) => !termsAccepted(user.id),
    signInOptions: { codes: codePlugin !== null, inviteOnly },
    intro: introIn,
    accountDeleteNotes: (lang) => userDeleteHooks.map((h) => textOf(h.note, lang)).filter(Boolean),
    requireUser,
    requireRole,
    getUserWithRole,
    audit: (actor, action, target, detail) => {
      if (actor.pool === "users") return audit.record("users", actor.email, action, target ?? null, detail ?? null);
      // A superadmin only as a tool's ctx.superadmin: the library made it, for one agent's call.
      const via = viaOf(actor);
      if (actor.pool !== "superadmin" || !via) throw new Error("app.audit: records what a user (a role-holder) did, or a tool's ctx.superadmin");
      audit.record("superadmin", actor.email, action, target ?? null, detail ?? null, via);
    },
    toolArea: (def) => {
      claim("tool area", def.name);
      agents.area(def);
    },
    tool: (def) => {
      claim("tool", def.name);
      agents.tool(def);
    },
    cron: (job) => {
      claim("scheduled job", job.name);
      cron.define(job);
    },
    sendEmail,
    sendEmailBatch: mailer.sendBatch,
    mailEvents: mailer.events,
    mailer: (settings, from) =>
      createOwnMailer(settings, from, {
        find: (name) => secrets.find(name),
        secretVersion: (name) => {
          const value = secrets.find(name);
          // Tells a changed value from the same one without keeping it: keyed
          // with the instance secret and cut short, so the stored fingerprint
          // cannot be used to check guesses of a password.
          return value === undefined ? undefined : toHex(host().crypto.hmacSha256(secret, `kamubase-secret-version:${name}:${value}`)).slice(0, 12);
        },
        fetch: options.fetch ?? fetch,
        serverConfirmed: (secret, server) => mailServers.confirmed(secret, server),
        requestServer: (secret, server) => mailServers.request(secret, server),
        smtp: { clientName: new URL(config.baseUrl).hostname, allowPrivate: config.mailAllowPrivate ?? false, ca: options.smtpCa },
      }),
    clientIp: callerIp,
    rateLimit: (rule) => {
      claim("rate limit", rule.name);
      return rateLimit(rule);
    },
    tooMany,
    bodyLimit: (path, maxBytes) => {
      const prefix = path.endsWith("/*");
      const bare = prefix ? path.slice(0, -2) : path;
      if (!/^\/[^*?#]*$/.test(bare) || bare.length < 2) throw new Error(`bodyLimit: ${path} is not a path, or a prefix ending in /*`);
      if (/^\/(_|auth(\/|-|$))/.test(bare)) throw new Error(`bodyLimit: ${path} is the library's; its limit stays`);
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_BODY_LIMIT) throw new Error(`bodyLimit: maxBytes must be 1 to ${MAX_BODY_LIMIT}`);
      bodyLimits.push({ path: bare, prefix, max: maxBytes });
    },
    addSetupStep: (step) => void setupSteps.push(step),
    addExport: (dataset) => {
      claim("export", dataset.id);
      if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(dataset.id) || dataset.id === "audit" || exports.some((e) => e.id === dataset.id)) {
        throw new Error(`addExport: id must be a unique slug, not ${dataset.id}`);
      }
      exports.push(dataset);
    },
    addUsage: (series) => void usageSeries.push(series),
    onUserDelete: (run, note) => {
      if (!userPool) noUserPool();
      userDeleteHooks.push({ run, note });
    },
    addAuditLabels: (labels) => void Object.assign(auditLabels, labels),
    roles,
    blueprint: <API>(blueprint: Blueprint<API>): API => {
      if (!installed.has(blueprint as Blueprint<unknown>)) throw new Error(`app.blueprint: ${blueprint?.name ?? "that"} is not mounted on this app (createApp({ blueprints }))`);
      return installed.get(blueprint as Blueprint<unknown>) as API;
    },
    onClose: (hook) => void closeHooks.push(hook),
    onListen: (hook) => void listenHooks.push(hook),
    storage,
    secrets,
    listen() {
      seal();
      const lim = { ...serverLimits(config.maxUploadBytes), ...config.server };
      const version = versionOf();
      served = host().serve(root.fetch, {
        port: config.port,
        hostname: "0.0.0.0",
        limits: lim,
        onListening: (port) => console.log(`kamubase ${version} listening on :${port}`),
      });
      // A stop (Fly stops idle machines with SIGINT/SIGTERM): running jobs get
      // a few seconds, then the app closes (closing the db checkpoints the WAL).
      host().onStop(() => self!.shutdown());
      // What fell due while the machine slept runs now (once), then the timer takes over.
      cron.start();
      for (const hook of listenHooks) hook();
      return served.server;
    },
    close,
    async shutdown(graceMs = CRON_SHUTDOWN_GRACE_MS) {
      await cron.drain(graceMs);
      // The app's own close (an app may wrap it) on the same object.
      self!.close();
    },
  };
  recordSurface(self, auth ? endpointsOf(auth.api as unknown as Record<string, unknown>) : [], superadmins.endpoints);

  // ---------- Blueprints ----------

  // Each blueprint's routes are those it added while installing; a method
  // and path another blueprint has already is a clash (the second would never answer).
  const routeKey = (r: { method: string; path: string }) => `${r.method} ${r.path}`;
  const routeOwner = new Map<string, string>();
  for (const b of blueprints) {
    const [rootBefore, pagesBefore] = [root.routes.length, pages.routes.length];
    installing = b.name;
    try {
      installed.set(b, await b.install(self));
      const added = [...root.routes.slice(rootBefore).map((r) => ({ ...r, where: "route" })), ...pages.routes.slice(pagesBefore).map((r) => ({ ...r, where: "page" }))];
      for (const r of added) {
        // Middleware (`use`) is registered for ALL methods; only handlers clash.
        if (r.method === "ALL") continue;
        // A default front page (the page GET /) is no clash: the first
        // blueprint's answers (routes match in the order they were added),
        // a later one's never does, and the repo's own route for / replaces
        // them all. So courses and the newsletter mount together.
        if (r.where === "page" && r.method === "GET" && r.path === "/") continue;
        const key = `${r.where} ${routeKey(r)}`;
        const other = routeOwner.get(key);
        if (other !== undefined && other !== b.name) {
          throw new Error(`the blueprints ${other} and ${b.name} both add the ${r.where} ${routeKey(r)}. Change the path in one of them (a blueprint's code is in src/<name>/).`);
        }
        routeOwner.set(key, b.name);
      }
    } catch (err) {
      close();
      const message = (err as Error)?.message ?? String(err);
      throw new Error(`createApp: blueprint ${b.name}: ${message}`, { cause: err });
    } finally {
      installing = "";
    }
  }
  applyDevSeed(db, env, config.baseUrl);
  return self;
}

/**
 * Test data for local work and the editor's preview: when `KAMUBASE_DEV_SEED`
 * names an SQL file (a repo's `dev/seed.sql`), it runs once on a database that
 * was never seeded, after the migrations and the blueprints' install, in one
 * transaction. Never on an instance: on Node it refuses a base URL that is not
 * local. The browser host is always a preview (its URL is the preview's own
 * origin, never local), so there it is allowed.
 */
function applyDevSeed(db: DatabaseSync, env: Env, baseUrl: string): void {
  const path = env.KAMUBASE_DEV_SEED?.trim();
  if (!path) return;
  if (host().name !== "browser" && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/.test(baseUrl)) {
    throw new Error(`KAMUBASE_DEV_SEED is for local work only; KAMUBASE_URL is ${baseUrl}`);
  }
  db.exec("CREATE TABLE IF NOT EXISTS _kamubase_dev_seed (applied_at TEXT NOT NULL)");
  if (db.prepare("SELECT 1 FROM _kamubase_dev_seed").get() !== undefined) return;
  const bytes = host().files.read(path);
  if (bytes === null) throw new Error(`KAMUBASE_DEV_SEED: no file ${path}`);
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(new TextDecoder().decode(bytes));
    db.exec("INSERT INTO _kamubase_dev_seed (applied_at) VALUES (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))");
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw new Error(`KAMUBASE_DEV_SEED: ${path}: ${(err as Error).message}`, { cause: err });
  }
  console.log(`kamubase: applied the dev seed ${path}`);
}

function noUserPool(): never {
  throw new Error("This app has no user pool (createApp({ users: false })): there are no user accounts.");
}

