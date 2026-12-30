import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isAPIError } from "better-auth/api";
import type { Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { randomToken } from "./crypto.ts";
import { host, notInPreviewTexts } from "./host.ts";
import { joinPath } from "./paths.ts";
import { secretEnvName } from "./secrets.ts";
import { describeTables, quote, type TableInfo } from "./tables.ts";
import type { Audit, AuditPool } from "./audit.ts";
import type { Config } from "./config.ts";
import { type CpTexts, cpTexts } from "./cptext.ts";
import type { Agents } from "./mcp.ts";
import { csvChunks, type DataExport, toCsv } from "./datapages.ts";
import { listMigrations, type SchemaSources } from "./db.ts";
import type { SendEmail, SendResult } from "./email.ts";
import type { MailServers } from "./mailservers.ts";
import { type Content, html, type Html, type IconName, raw } from "./html.ts";
import type { NavItem, PageOptions, ShellPageOptions } from "./layout.ts";
import { type InviteResult, roleText, type RoleStore } from "./roles.ts";
import { runReadOnlySql, SQL_TIMEOUT_MS, type SqlResult } from "./sql.ts";
import { inRequestLang, LANG_LOCALES, type Localized, requestLang, textOf } from "./lang.ts";
import type { Site, SiteLang } from "./site.ts";
import type { FileEntry } from "./storage.ts";
import type { RateLimit } from "./index.ts";
import { qrSvg } from "./qr.ts";
import type { Cron, CronJobView, CronRunRow, CronStatus } from "./cron.ts";
import { describeSchedule, type Schedule } from "./schedule.ts";
import { AGENT_TABLES } from "./agentauth.ts";
import { SECOND_FACTOR_TABLE, SUPERADMIN_FRESH_SECONDS, SUPERADMIN_MIN_PASSWORD, SUPERADMIN_TABLES, type SuperadminIdentity, type SuperadminPool } from "./superadmin.ts";
import type { Ui } from "./ui.ts";
import { type DayUsage, METRICS, type RequestLogRow, type Usage } from "./usage.ts";
import type { BackupHealth } from "./backup.ts";

// The control plane at /_/: the superadmins' view into the instance, the
// same in every app, after PocketBase's dashboard and Supabase's studio.
// It is for looking and operating; what the app is (tables, access rules,
// behaviour) is defined in the repo, where agents edit it, and never here.
// So: no schema editing, no access rules, no settings that change code
// paths. Every change it makes is audited.
//
//   /_/            sign-in, or the overview
//   /_/data        tables, rows (search, sort, pages), a row (edit, delete), a new row, structure
//   /_/users       accounts, roles, invites; a user (revoke, end sessions, disable, delete)
//   /_/sql         a read-only query (SQLite-enforced), CSV
//   /_/audit       the audit trail with filters
//   /_/usage       daily counters, storage, the apps' own figures
//   /_/logs        recent failed and slow requests
//   /_/files       stored files, delete
//   /_/cron        scheduled jobs: schedule, next and last run, history, run now
//   /_/backup      a consistent snapshot, the CSV exports
//   /_/settings    site settings and where each is set, secret names, superadmins, migrations, test mail
//   /_/account     the superadmin's own password, two-step sign-in and sessions
//   /_/agents      every superadmin's connected agents (revoke), how to connect one, what an agent can do
//   /_/platform-agent  Kotisivukamu Studio's agent: its access per area, or off (with the platform's key set configured)
//   /_/two-factor  the sign-in step that asks for the code
//   /_/api/describe  the instance as JSON for an agent

/** An app's own daily figure on the usage page (comments per day, enrolments). */
export interface UsageSeries {
  label: Localized;
  /** Counts per ISO day from `fromDay` on; missing days are 0. */
  perDay(fromDay: string): { day: string; n: number }[];
}

export interface SettingSource {
  name: string;
  value: string;
  /** Where it is set: the env variable of the same name, the app's default (createApp), the library's default. */
  source: "env" | "app" | "library";
  /** What an empty value means, when it means more than "not set". */
  unset?: "tcpPeer";
}

export interface CpDeps {
  db: DatabaseSync;
  config: Config;
  site: Site;
  ui: Ui;
  version: string;
  pool: SuperadminPool;
  roles: RoleStore | null;
  audit: Audit;
  usage: Usage;
  hiddenTables: ReadonlySet<string>;
  schema: SchemaSources;
  exports: readonly DataExport[];
  usageSeries: readonly UsageSeries[];
  auditLabels: Record<string, Localized>;
  settings: () => SettingSource[];
  secretNames: () => string[];
  places: () => { label: string; href?: string; roles?: readonly string[] }[];
  routes: () => { method: string; path: string }[];
  setupSteps: () => Promise<{ label: string; text?: string; href?: string; done: boolean }[]>;
  files: {
    list(): Promise<FileEntry[]>;
    delete(key: string): Promise<void>;
    /** A signed PUT URL for exactly `contentLength` bytes (app.storage.uploadUrl). */
    uploadUrl(key: string, options: { contentType: string; contentLength: number; expiresIn: number }): Promise<string>;
    /** The largest upload the instance takes. */
    maxBytes: number;
    /** The bucket the files are in, or null for the volume's files/ directory. */
    bucket: string | null;
  };
  /** The app's type (createApp's appType). */
  appType: string;
  /** The continuous backup add-on's state, as /healthz reports it ({} without the add-on). */
  backupStatus(): Promise<BackupHealth>;
  /** The app's scheduled jobs (app.cron). */
  cron: Cron;
  deleteUser(id: string): void;
  sendEmail: SendEmail;
  /** The language of mail to a user's address: their saved language, else the site's default. */
  userLang(email: string): SiteLang;
  /** Which server each mail secret may be sent to (Settings confirms them). */
  mailServers: MailServers;
  /** Rate limits (LIBRARY_LIMITS): each throws the library's 429 when over. */
  limits: {
    /** Mail a superadmin's action sends, per superadmin (R8). */
    mail(c: Context, account: string): void;
    /** Control panel links to one address (the /_/auth form's limit, for /_/reauth). */
    link(c: Context, address: string): void;
    /** Refuses the request with a 429 (one SQL query at a time). */
    refuse(retryAfter: number): never;
    /** Two-step sign-in codes, per client. */
    code: RateLimit;
    /** Wrong two-step sign-in codes, per superadmin (peek, then hit on a wrong one). */
    failedCode: RateLimit;
  };
  renderPage(c: Context, page: PageOptions): Response;
  renderShell(c: Context, sa: SuperadminIdentity, page: ShellPageOptions): Response;
  getSuperadmin(c: Context): Promise<SuperadminIdentity | null>;
  requireSuperadmin(c: Context): Promise<SuperadminIdentity>;
  /** A session from this instance's own pages that is signed in but still owes its second factor, or null. */
  pendingSuperadmin(c: Context): Promise<SuperadminIdentity | null>;
  /** The superadmins' connected agents (mcp.ts): the agents page lists them, with revoke. */
  agents: Pick<Agents, "pageCards" | "revoke" | "platform">;
}

/** Who did it: a superadmin, in the control plane or through an agent (`via` "agent: <name>"). */
export interface CpActor {
  email: string;
  via?: string | null;
}

/** A table's structure as the Data page's Structure tab shows it. */
export interface TableStructure {
  name: string;
  /** False for WITHOUT ROWID tables: read-only here. */
  editable: boolean;
  /** The migration file that made it, or null. */
  definedIn: string | null;
  columns: { name: string; type: string; notNull: boolean; default: string | null; primaryKey: boolean; definedIn: string | null }[];
  indexes: { name: string; unique: boolean; columns: string[] }[];
  foreignKeys: { column: string; table: string; references: string }[];
}

export interface CpUser {
  id: string;
  email: string;
  name: string;
  roles: string[];
  verified: boolean;
  created_at: string;
  last_sign_in_at: string | null;
  disabled: boolean;
}

/**
 * The control plane's operations, the same code its pages run (checks,
 * hidden tables, audit), for the agents' library tools (agenttools.ts).
 * Each audits as `actor`; SQLite's own errors (a constraint) are thrown
 * as they are, for the caller to show.
 */
export interface CpOps {
  tables(): TableInfo[];
  /** 404 for a hidden or missing table. */
  structure(name: string): TableStructure;
  /** One read-only query (the SQL page's rules and limits); 429 while another runs. */
  sql(actor: CpActor, sql: string): Promise<SqlResult>;
  /** Answers the new row's rowid. 404 hidden, 409 WITHOUT ROWID. */
  insert(actor: CpActor, table: string, columns: string[], values: SQLInputValue[]): number;
  /** 404 hidden or no such row, 409 WITHOUT ROWID. */
  update(actor: CpActor, table: string, rowid: number, columns: string[], values: SQLInputValue[]): void;
  remove(actor: CpActor, table: string, rowid: number): void;
  /** Null without a user pool. */
  users: null | {
    find(q: string, role: string, limit: number, offset: number): { total: number; users: CpUser[] };
    /** 404 for no such user. */
    get(id: string): CpUser & { has_password: boolean; sessions: number };
    /** As /_/users/invite: a role for an address (granted at once for a proven one, else an invite by mail). */
    grant(c: Context, actor: CpActor, email: string, role: string): InviteResult;
    /** As a user page's Revoke. Answers whether the account held it. */
    revoke(actor: CpActor, userId: string, role: string): boolean;
    /** The Users page's waiting invites. */
    invites(): { email: string; role: string; invitedBy: string; invitedAt: string; expired: boolean }[];
    /** As the invite list's Cancel. Answers whether an invite was waiting. */
    cancelInvite(actor: CpActor, email: string, role: string): boolean;
    /** As a user page's End sessions, Disable, Enable and Delete (the apps' onUserDelete hooks run). 404 for no such user. */
    change(actor: CpActor, userId: string, change: UserChange): CpUser;
  };
  /** The overview's figures. */
  overview(): Promise<CpOverview>;
  /** The usage page's days (newest last), at most 30. */
  usage(days: number): Promise<CpUsage>;
  /** The logs page's rows, newest first; onlyErrors for 5xx only (its Errors tab). */
  logs(limit: number, onlyErrors: boolean): RequestLogRow[];
  files: {
    /** The Files page: where files are kept, and what is stored (throws the storage's own error). */
    list(): Promise<{ where: string; files: FileEntry[] }>;
    /** As the Files page's Delete (`file.delete`). */
    remove(actor: CpActor, key: string): Promise<void>;
    /** A signed upload URL for exactly `size` bytes (`file.upload_url`); 409 if the key is taken and `replace` is not set. */
    uploadUrl(actor: CpActor, key: string, contentType: string, size: number, replace: boolean): Promise<{ url: string; expiresAt: string }>;
    maxBytes: number;
  };
  cron: {
    jobs(): CronJobView[];
    /** 404 for no such job. */
    history(name: string): CronRunRow[];
    /** As the Run now button (`cron.run`): 404 for no such job, 409 while it runs. */
    run(actor: CpActor, name: string): void;
  };
  exports: {
    list(): { id: string; label: string; description: string | null; columns: readonly string[] }[];
    /** A dataset's rows from `offset` (`data.export`); 404 for no such export. */
    rows(actor: CpActor, id: string, offset: number, limit: number): { columns: readonly string[]; rows: unknown[][]; more: boolean };
  };
  /** The Settings page as data: never a secret's value, nothing about the superadmins. */
  settings(): CpSettings;
  /** As Settings' test mail: to the actor's own address only (`mail.test`, the mail limit). */
  testMail(c: Context, actor: CpActor): Promise<SendResult>;
  /** The backup page's state: the database's size and the continuous backup add-on's state. */
  backup(): Promise<{ databaseBytes: number; addOn: boolean } & BackupHealth>;
}

export type UserChange = "sessions_end" | "disable" | "enable" | "delete";

export interface CpOverview {
  /** Null without a user pool. */
  users: number | null;
  signUps30: number;
  activeToday: number;
  signInsToday: number;
  requestsToday: number;
  requests30: number;
  errorsToday: number;
  errors30: number;
  databaseBytes: number;
  setup: { label: string; text?: string; href?: string; done: boolean }[];
}

export interface CpUsage {
  days: (DayUsage & { series: Record<string, number> })[];
  series: string[];
  databaseBytes: number;
  /** Null when the storage could not be listed. */
  filesBytes: number | null;
}

export interface CpSettings {
  app: { type: string; version: string; url: string; instanceId: string | null };
  site: { name: string; lang: string; langs: readonly string[] };
  settings: SettingSource[];
  secrets: { name: string; env: string }[];
  mail: { sendApi: boolean; token: boolean; servers: { secret: string; host: string; port: number; username: string; state: "confirmed" | "requested"; at: string; by: string | null }[] };
  roles: { name: string; label: string; description: string | null; crossSite: boolean; holders: number }[];
  exports: { id: string; label: string; columns: readonly string[] }[];
  cron: { name: string; schedule: Schedule; timeoutSeconds: number; next: string | null; last: { status: CronStatus; startedAt: string; durationMs: number | null } | null }[];
  migrations: { name: string; applied_at: string }[];
}

const PER_PAGE = 50;
/** How long an agent's upload link holds. */
export const FILE_UPLOAD_SECONDS = 15 * 60;
/** A cell of an export as JSON: text, a number, null; a blob as its size, a big integer as text. */
const jsonCell = (v: unknown): unknown => {
  if (v === null || v === undefined) return null;
  if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : String(v);
  if (v instanceof Uint8Array) return { blob_bytes: v.byteLength };
  return String(v);
};
export const CP = "/_";

export const isFresh = (sa: SuperadminIdentity): boolean => Date.now() - sa.signedInAt.getTime() <= SUPERADMIN_FRESH_SECONDS * 1000;

/**
 * A path to come back to after sign-in: this instance's own, never another
 * host's. Parsed as a URL against a placeholder origin and kept only when it
 * stays on that origin, so whatever a browser would make of it (a tab or a
 * newline it strips, a backslash it reads as a slash) cannot lead elsewhere;
 * control characters and backslashes are refused outright.
 */
export function safeNext(raw: string | undefined, fallback = "/_/"): string {
  if (!raw || raw.length > 500 || !raw.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(raw)) return fallback;
  const placeholder = "https://kamubase.invalid";
  let url: URL;
  try {
    url = new URL(raw, placeholder);
  } catch {
    return fallback;
  }
  if (url.origin !== placeholder) return fallback;
  const path = url.pathname + url.search + url.hash;
  return path.startsWith("/") && !path.startsWith("//") ? path : fallback;
}

export function cpNav(t: CpTexts): NavItem[] {
  const items: [string, string, IconName][] = [
    [t.nav.overview, "/_/", "home"],
    [t.nav.data, "/_/data", "layers"],
    [t.nav.users, "/_/users", "users"],
    [t.nav.sql, "/_/sql", "code"],
    [t.nav.audit, "/_/audit", "eye"],
    [t.nav.usage, "/_/usage", "chart"],
    [t.nav.logs, "/_/logs", "alert"],
    [t.nav.files, "/_/files", "file"],
    [t.nav.cron, "/_/cron", "clock"],
    [t.nav.backup, "/_/backup", "download"],
    [t.nav.agents, "/_/agents", "link"],
    [t.nav.settings, "/_/settings", "settings"],
  ];
  return items.map(([label, href, icon]) => ({ label, href, icon }));
}

const messages = (t: CpTexts, ok: string) => raw(`data-ok="${html`${ok}`}" data-failed="${html`${t.failed}`}" data-too-many="${html`${t.tooMany}`}"`);
const statusLine = raw('<p class="kb-status" role="status" aria-live="polite" hidden></p>');
const sizeFormats = new Map<SiteLang, Intl.NumberFormat>();
/** A size in the page's number format ("1,4 MiB" in Finnish), number and unit joined by a no-break space. */
const bytes = (n: number, lang: SiteLang) => {
  let f = sizeFormats.get(lang);
  if (!f) sizeFormats.set(lang, (f = new Intl.NumberFormat(LANG_LOCALES[lang], { maximumFractionDigits: 1 })));
  const [value, unit] = n < 1024 ? [n, "B"] : n < 1024 ** 2 ? [n / 1024, "KiB"] : n < 1024 ** 3 ? [n / 1024 ** 2, "MiB"] : [n / 1024 ** 3, "GiB"];
  return `${f.format(value)}\u00a0${unit}`;
};
const shown = (v: unknown, max = 80): string => {
  if (v === null || v === undefined) return "NULL";
  if (v instanceof Uint8Array) return `<blob ${v.byteLength} B>`;
  const s = String(v);
  return s.length > max ? `${s.slice(0, max)}…` : s;
};
const fileSize = (path: string) => host().files.size(path);

export function mountControlPlane(root: Hono, d: CpDeps): CpOps {
  const { db, ui, site, pool, audit, usage } = d;
  // In the language of the request being served (lang.ts): read inside a request, never kept.
  const t = inRequestLang(cpTexts, () => site.lang);
  const lang = () => requestLang(site.lang);
  const formats = new Map<SiteLang, { fmt: Intl.DateTimeFormat; dayFmt: Intl.DateTimeFormat }>(
    site.langs.map((l) => [
      l,
      {
        fmt: new Intl.DateTimeFormat(LANG_LOCALES[l], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Helsinki" }),
        dayFmt: new Intl.DateTimeFormat(LANG_LOCALES[l], { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" }),
      },
    ]),
  );
  const fmt = { format: (d: Date) => (formats.get(lang()) ?? formats.get(site.lang)!).fmt.format(d) };
  const dayFmt = { format: (d: Date) => (formats.get(lang()) ?? formats.get(site.lang)!).dayFmt.format(d) };
  const when = (iso: string | null | undefined) => (iso ? fmt.format(new Date(iso.includes("T") || iso.includes(" ") ? iso.replace(" ", "T") + (/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? "" : "Z") : iso)) : "");
  /** A time for a table cell: a dash when there is none, so the cell is not empty. */
  const time = (iso: string | null | undefined) => (iso ? html`<time datetime="${iso}">${when(iso)}</time>` : "—");
  const sa = (pool_: AuditPool, actor: string, action: string, target?: string | null, detail?: string | null) => audit.record(pool_, actor, action, target, detail);
  const act = (actor: CpActor, action: string, target?: string | null, detail?: string | null) => audit.record("superadmin", actor.email, action, target ?? null, detail ?? null, actor.via ?? null);

  const flash = (c: Context): Content => {
    const done = c.req.query("done");
    const error = c.req.query("error");
    if (done === "reauth") return ui.alert({ tone: "success", text: t.reauthSent });
    if (done && done in t.done) return ui.alert({ tone: "success", text: t.done[done as keyof CpTexts["done"]] });
    // SQLite's own words, kept here under a random ref: never text from the address, which anyone can write.
    const sqlMessage = error === "sql" ? sqlMessages.get(c.req.query("ref") ?? "")?.message : undefined;
    if (sqlMessage) return ui.alert({ tone: "danger", title: t.errors.sql, text: sqlMessage, role: "alert" });
    if (error && error in t.errors) return ui.alert({ tone: "danger", text: t.errors[error as keyof CpTexts["errors"]], role: "alert" });
    return "";
  };
  const sqlMessages = new Map<string, { message: string; at: number }>();
  /** Back to the form with SQLite's message, which the page shows from here (5 minutes, the latest 100). */
  const sqlBack = (c: Context, path: string, message: string) => {
    const now = Date.now();
    for (const [ref, m] of sqlMessages) if (now - m.at > 5 * 60_000 || sqlMessages.size >= 100) sqlMessages.delete(ref);
    const ref = randomToken(12);
    sqlMessages.set(ref, { message: message.slice(0, 500), at: now });
    return back(c, path, { error: "sql", ref });
  };
  const back = (c: Context, path: string, key: Record<string, string>) => {
    const qs = new URLSearchParams(key).toString();
    return c.redirect(`${path}${path.includes("?") ? "&" : "?"}${qs}`, 303);
  };
  const form = async (c: Context): Promise<Record<string, string>> => {
    const body = await c.req.parseBody().catch(() => ({}));
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) if (typeof v === "string") out[k] = v;
    return out;
  };
  const reauthCard = (next: string, text = t.reauthText) =>
    ui.alert({
      tone: "warning",
      text,
      actions: html`<form method="post" action="/_/reauth"><input type="hidden" name="next" value="${next}">${ui.button({ label: t.reauthButton, type: "submit", size: "sm" })}</form>`,
    });
  const page = (c: Context, s: SuperadminIdentity, p: ShellPageOptions) => d.renderShell(c, s, p);
  /** A superadmin whose sign-in is fresh, or the redirect back with ?error=reauth. */
  const fresh = async (c: Context, backTo: string): Promise<SuperadminIdentity | Response> => {
    const s = await d.requireSuperadmin(c);
    return isFresh(s) ? s : back(c, backTo, { error: "reauth" });
  };
  const tables = (): TableInfo[] => describeTables(db, d.hiddenTables);
  const tableOf = (name: string): TableInfo => {
    const table = tables().find((x) => x.name === name);
    if (!table) throw new HTTPException(404, { message: "No such table" });
    return table;
  };
  const definedIn = (table: string, column?: string): string => {
    const src = d.schema.get(table);
    if (!src) return "";
    return column ? (src.columns.get(column) ?? src.file) : src.file;
  };
  const rowCount = (table: string) => (db.prepare(`SELECT count(*) AS n FROM ${quote(table)}`).get() as { n: number }).n;
  const dbBytes = () => fileSize(joinPath(d.config.dataDir, "app.db")) + fileSize(joinPath(d.config.dataDir, "app.db-wal"));

  /** The overview's figures: the page shows them, the agents' overview tool answers them. */
  const overview = async (): Promise<CpOverview> => {
    const days = usage.daily(30);
    const sum = (k: (typeof METRICS)[number], n = 30) => days.slice(-n).reduce((a, x) => a + x.metrics[k], 0);
    const today = days.at(-1)!;
    return {
      users: d.roles ? (db.prepare(`SELECT count(*) AS n FROM "user"`).get() as { n: number }).n : null,
      signUps30: sum("sign_ups"),
      activeToday: today.active,
      signInsToday: today.metrics.sign_ins,
      requestsToday: today.metrics.requests,
      requests30: sum("requests"),
      errorsToday: today.metrics.errors,
      errors30: sum("errors"),
      databaseBytes: dbBytes(),
      setup: await d.setupSteps(),
    };
  };

  // ---------- The door ----------

  const dt = inRequestLang((l) => cpTexts(l).door, () => site.lang);
  /** The control panel's hero: its own mark and name over the site's, so it is never taken for the audience's door. */
  const panelHero = (title: string) =>
    html`<header class="kb-hero kb-panel-hero"><span class="kb-panel-mark" aria-hidden="true">${ui.icon("lock")}</span><p class="kb-panel-site">${site.name}</p><h1>${title}</h1></header>`;
  const panelFoot = () => html`<footer class="kb-door-foot"><a href="/">${t.doorOther}</a></footer>`;
  /**
   * The sign-in card: two tabs (Basecoat's, keyboard by its script). "Link
   * or code" asks the address; the mail carries a link and a code, and
   * front.js then shows the code step (six boxes, kept over a reload and
   * back/forward in this tab). "Password" signs in with the password a
   * superadmin set on their account page. Either way an account with
   * two-step sign-in goes on to /_/two-factor.
   */
  const doorPage = (next: string, error: Content): Html => {
    const attrs = raw(`data-auth="/_/auth" data-home="/_/" data-next="${html`${next}`}" data-two-factor="/_/two-factor"`);
    const tab = (n: number, label: string, selected: boolean) =>
      html`<button type="button" role="tab" id="kb-cp-tab-${n}" aria-controls="kb-cp-panel-${n}" aria-selected="${String(selected)}"${selected ? "" : raw(' tabindex="-1"')}>${label}</button>`;
    return html`${panelHero(t.doorTitle)}
<section class="card kb-card-plain kb-door-card kb-signin" aria-labelledby="kb-signin" data-pending="kb-cp-code-pending">
<div class="kb-email-step">
<h2 class="kb-card-title kb-door-title" id="kb-signin">${dt.title}</h2>
${error}
<div class="tabs kb-cp-tabs" id="kb-cp-tabs">
<nav role="tablist" aria-label="${dt.tabs}" aria-orientation="horizontal">${tab(1, dt.tabCode, true)}${tab(2, dt.tabPassword, false)}</nav>
<div role="tabpanel" id="kb-cp-panel-1" aria-labelledby="kb-cp-tab-1" tabindex="-1">
<form class="grid gap-4" data-kb="link" data-then="code" ${attrs} ${messages(t, "")}>
${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "email", required: true, id: "kb-cp-email" })}
${ui.button({ label: dt.next, type: "submit", variant: "primary", block: true })}
${statusLine}
<p class="kb-door-notice">${dt.codeHelp}</p>
</form>
</div>
<div role="tabpanel" id="kb-cp-panel-2" aria-labelledby="kb-cp-tab-2" tabindex="-1" hidden>
<form class="grid gap-4" data-kb="password" ${attrs} ${messages(t, "")} data-wrong="${dt.passwordWrong}">
${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "username", required: true, id: "kb-cp-pw-email" })}
${ui.input({ label: t.password, name: "password", type: "password", autocomplete: "current-password", required: true, id: "kb-cp-password" })}
${ui.button({ label: t.signIn, type: "submit", variant: "primary", block: true })}
${statusLine}
<p class="kb-door-notice">${dt.passwordHelp}</p>
</form>
</div>
</div>
</div>
<div class="kb-code-step" hidden>
<h2 class="kb-card-title kb-door-title">${dt.codeTitle}</h2>
<p class="text-muted-foreground kb-code-to">${dt.codeSent.before}<strong data-kb-email></strong>${dt.codeSent.after}</p>
<form class="grid gap-4" data-kb="code" ${attrs} ${messages(t, "")} data-wrong="${dt.codeWrong}" data-resent="${dt.resent}">
<input type="email" name="email" autocomplete="username" hidden>
<div class="field">
<label for="kb-otp">${dt.code}</label>
<div class="kb-otp">
<input id="kb-otp" class="kb-otp-input" name="otp" type="text" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" spellcheck="false" required>
<div class="kb-otp-slots" aria-hidden="true">${raw('<span class="kb-otp-slot"></span>'.repeat(6))}</div>
</div>
</div>
${ui.button({ label: t.signIn, type: "submit", variant: "primary", block: true })}
${statusLine}
</form>
<div class="kb-code-actions">
${ui.button({ label: dt.otherAddress, variant: "ghost", size: "sm", icon: "chevron-left", class: "kb-code-link", attrs: { "data-kb-code": "back" } })}
${ui.button({ label: dt.resend, variant: "ghost", size: "sm", icon: "mail", class: "kb-code-link", attrs: { "data-kb-code": "resend" } })}
</div>
</div>
${panelFoot()}
</section>`;
  };

  root.get("/_", (c) => c.redirect("/_/", 301));
  root.get("/_/", async (c) => {
    const s = await d.getSuperadmin(c);
    if (!s) {
      const next = safeNext(c.req.query("next"));
      // Signed in, by link or by password, but the code is still to come.
      if ((await d.pendingSuperadmin(c)) || pool.twoFactor.challengeUser(c.req.raw.headers)) return c.redirect(`/_/two-factor?next=${encodeURIComponent(next)}`, 303);
      const errorKey = c.req.query("error");
      const error = errorKey !== undefined ? ui.alert({ tone: "danger", text: errorKey === "expired" ? t.twoFactor.expired : t.linkInvalid, role: "alert" }) : "";
      return d.renderPage(c, { layout: "panel", title: `${t.doorTitle} · ${site.name}`, main: doorPage(next, error), scripts: ["/_kamubase/front.js"], noindex: true });
    }
    const o = await overview();
    const stats = ui.stats([
      ...(o.users === null ? [] : [{ label: t.stat.users, value: String(o.users), delta: t.stat.newIn30(o.signUps30) }]),
      { label: t.stat.activeToday, value: String(o.activeToday), delta: t.stat.signInsToday(o.signInsToday) },
      { label: t.stat.requestsToday, value: String(o.requestsToday), delta: t.stat.in30(o.requests30) },
      { label: t.stat.errorsToday, value: String(o.errorsToday), tone: o.errorsToday > 0 ? ("danger" as const) : ("neutral" as const), delta: t.stat.in30(o.errors30) },
      { label: t.stat.database, value: bytes(o.databaseBytes, lang()) },
    ]);
    const steps = o.setup;
    const todo = steps.filter((x) => !x.done);
    const setup = todo.length
      ? ui.card({
          title: t.setupTitle,
          description: t.setupProgress(steps.length - todo.length, steps.length),
          body: html`<ol class="kb-steps">${steps.map(
            (x) =>
              html`<li class="${x.done ? "kb-step kb-step-done" : "kb-step"}"><span class="kb-step-mark" aria-hidden="true">${x.done ? ui.icon("check") : ""}</span><div class="kb-step-body"><p class="kb-step-label">${x.label}<span class="sr-only"> (${x.done ? t.stepDone : t.stepTodo})</span></p>${x.text && !x.done ? html`<p class="kb-step-text">${x.text}</p>` : ""}</div></li>`,
          )}</ol>`,
        })
      : "";
    const recent = ui.card({
      title: t.nav.audit,
      flush: true,
      actions: ui.button({ label: t.showAll, href: "/_/audit", size: "sm", variant: "ghost" }),
      body: auditTable(audit.recent(8)),
    });
    const errors = usage.recentRequests(5, true);
    const errorCard = errors.length
      ? ui.card({ title: t.recentErrors, flush: true, actions: ui.button({ label: t.showAll, href: "/_/logs", size: "sm", variant: "ghost" }), body: logTable(errors) })
      : "";
    return page(c, s, {
      title: t.nav.overview,
      main: html`${flash(c)}${stats}<div class="kb-settings">${setup}${errorCard}${recent}</div>`,
    });
  });

  // ---------- The platform's agent (Kotisivukamu Studio) ----------

  const pt = inRequestLang((l) => cpTexts(l).platformAgent, () => site.lang);
  const offForm = (variant: "ghost" | "danger-outline") =>
    ui.form({
      action: "/_/platform-agent",
      hidden: { mode: "off" },
      body: ui.button({ label: pt.turnOff, type: "submit", size: "sm", variant, confirm: { text: pt.confirmOff, confirmLabel: pt.turnOff, danger: true } }),
    });
  const platformOf = () => {
    const p = d.agents.platform;
    if (!p) throw new HTTPException(404, { message: "Not found" });
    return p;
  };
  root.get("/_/platform-agent", async (c) => {
    const s = await d.requireSuperadmin(c);
    const p = platformOf();
    const v = p.view();
    const on = v.mode === "on";
    const state = ui.card({
      title: pt.title,
      description: pt.intro,
      body: ui.dl([
        [pt.access, v.summary],
        [pt.lastUsed, v.lastUsedAt ? html`${time(v.lastUsedAt)}${v.lastUsedBy ? ` (${v.lastUsedBy})` : ""}` : pt.never],
      ]),
      footer: on ? { actions: offForm("danger-outline") } : undefined,
    });
    const levels = ui.card({
      title: pt.areasTitle,
      description: pt.areasText,
      form: { method: "post", action: "/_/platform-agent" },
      body: html`<input type="hidden" name="mode" value="on"><div class="kb-grant-areas">${p.rows(v.levels)}</div>`,
      footer: { actions: ui.button({ label: on ? t.save : pt.turnOn, type: "submit", variant: "primary", size: "sm" }) },
    });
    return page(c, s, {
      title: pt.title,
      width: "narrow",
      current: "/_/settings",
      breadcrumbs: [{ label: t.nav.settings, href: "/_/settings" }, { label: pt.title }],
      main: html`${flash(c)}${c.req.query("error") === "reauth" ? reauthCard("/_/platform-agent") : ""}${!on ? ui.alert({ tone: "neutral", text: pt.offLine }) : ""}<div class="kb-settings">${state}${levels}</div>`,
    });
  });
  root.post("/_/platform-agent", async (c) => {
    const s = await d.requireSuperadmin(c);
    const p = platformOf();
    const body = await form(c);
    const mode = body.mode === "off" ? "off" : "on";
    const grant = p.grantFromForm(body);
    // Giving the agent more is handing out power: a fresh sign-in, as for a role. Limiting it or turning it off needs none.
    if (p.raises(mode, grant) && !isFresh(s)) return back(c, "/_/platform-agent", { error: "reauth" });
    const saved = p.save(s.email, mode, grant);
    act({ email: s.email }, "platform_agent.access", null, saved.summary);
    return back(c, "/_/platform-agent", { done: saved.mode === "off" ? "platformOff" : "platformSaved" });
  });

  // ---------- Re-auth, account ----------

  root.post("/_/reauth", async (c) => {
    const s = await d.requireSuperadmin(c);
    const next = safeNext((await form(c)).next);
    d.limits.mail(c, s.email);
    d.limits.link(c, s.email);
    try {
      await pool.auth.signInMagicLink(s.email, next, c.req.raw.headers);
    } catch (err) {
      if (!isAPIError(err)) throw err;
      return back(c, next, { error: "failed" });
    }
    return back(c, next, { done: "reauth" });
  });

  // ---------- Two-step sign-in: the step after a link or a password ----------

  const tf = inRequestLang((l) => cpTexts(l).twoFactor, () => site.lang);
  const stepPath = (next: string) => `/_/two-factor?next=${encodeURIComponent(next)}`;
  root.get("/_/two-factor", async (c) => {
    const next = safeNext(c.req.query("next"));
    if (await d.getSuperadmin(c)) return c.redirect(next, 303);
    if (!(await d.pendingSuperadmin(c)) && !pool.twoFactor.challengeUser(c.req.raw.headers)) return c.redirect(`/_/?next=${encodeURIComponent(next)}`, 303);
    const error = c.req.query("error") === "code" ? ui.alert({ tone: "danger", text: tf.wrongCode, role: "alert" }) : "";
    const hidden = (method: string) => html`<input type="hidden" name="next" value="${next}"><input type="hidden" name="method" value="${method}">`;
    const main = html`${panelHero(tf.stepTitle)}
<section class="card kb-card-plain kb-door-card kb-signin kb-tf-step" aria-labelledby="kb-signin">
<h2 class="kb-card-title" id="kb-signin">${tf.stepText}</h2>
${error}
<form class="grid gap-4" method="post" action="/_/two-factor">
${hidden("totp")}
${ui.input({ label: tf.code, name: "code", autocomplete: "one-time-code", required: true, mono: true, attrs: { inputmode: "numeric", maxlength: 12, autofocus: true } })}
${ui.button({ label: tf.stepContinue, type: "submit", variant: "primary", block: true })}
</form>
<details class="kb-details">
<summary>${tf.useBackup}</summary>
<form class="grid gap-4" method="post" action="/_/two-factor">
${hidden("backup")}
${ui.input({ label: tf.backupCode, name: "code", autocomplete: "off", required: true, mono: true, hint: tf.backupHint, attrs: { maxlength: 32, spellcheck: "false", autocapitalize: "off" } })}
${ui.button({ label: tf.stepContinue, type: "submit", variant: "secondary", block: true })}
</form>
</details>
<p class="text-muted-foreground kb-door-notice kb-tf-other">${tf.stepOther}</p>
<div class="kb-code-actions">${ui.button({ label: tf.signOut, variant: "ghost", size: "sm", icon: "logout", class: "kb-code-link", attrs: { "data-kb": "sign-out", "data-kb-auth": "/_/auth", "data-kb-home": "/_/" } })}</div>
${panelFoot()}
</section>`;
    return d.renderPage(c, { layout: "panel", title: `${tf.stepTitle} · ${site.name}`, main, noindex: true });
  });

  root.post("/_/two-factor", async (c) => {
    const input = await form(c);
    const next = safeNext(input.next);
    const method = input.method === "backup" ? "backup" : "totp";
    d.limits.code.enforce(c);
    const pending = await d.pendingSuperadmin(c);
    const userId = pending?.id ?? pool.twoFactor.challengeUser(c.req.raw.headers);
    if (!userId) return c.redirect(`/_/?error=expired&next=${encodeURIComponent(next)}`, 303);
    // Wrong codes for this superadmin from any client; while over, even the right code waits.
    const failures = d.limits.failedCode.peek(c, userId);
    if (!failures.ok) d.limits.refuse(failures.retryAfter);
    const r = await pool.twoFactor.verify(method, input.code ?? "", c.req.raw.headers);
    if (!r.ok) {
      if (r.reason === "code") {
        d.limits.failedCode.hit(c, userId);
        return back(c, stepPath(next), { error: "code" });
      }
      if (r.reason === "locked") d.limits.refuse(15 * 60);
      return c.redirect(`/_/?error=expired&next=${encodeURIComponent(next)}`, 303);
    }
    sa("superadmin", r.email, "superadmin.two_factor", null, method === "backup" ? `backup ${r.backupCodesLeft}` : "totp");
    const res = c.redirect(next, 303);
    for (const cookie of r.setCookies) res.headers.append("set-cookie", cookie);
    return res;
  });

  // ---------- Account ----------

  root.get("/_/account", async (c) => {
    const s = await d.requireSuperadmin(c);
    const me = pool.member(s.email);
    const hasPassword = pool.hasPassword(s.id);
    const ok = isFresh(s);
    const identity = ui.card({ title: t.account.identity, body: ui.dl([[t.email, s.email], [t.account.since, when(me?.joinedAt ?? me?.invitedAt)]]) });
    const password = ui.card({
      title: t.password,
      description: t.account.passwordHelp,
      form: { method: "post", action: "/_/account/password" },
      body: html`<div class="grid gap-4"><input type="email" name="username" autocomplete="username" value="${s.email}" hidden>${
        hasPassword ? ui.input({ label: t.account.current, name: "current", type: "password", autocomplete: "current-password", required: true }) : ""
      }${ui.input({ label: t.account.newPassword, name: "password", type: "password", autocomplete: "new-password", required: true, disabled: !hasPassword && !ok, attrs: { minlength: SUPERADMIN_MIN_PASSWORD } })}</div>`,
      footer: { actions: ui.button({ label: hasPassword ? t.account.change : t.account.set, type: "submit", variant: "primary", size: "sm", disabled: !hasPassword && !ok }) },
    });
    const sessions = ui.card({
      title: t.account.sessions,
      description: t.account.sessionsText,
      tone: "danger",
      form: { method: "post", action: "/_/account/sign-out-everywhere" },
      footer: { actions: ui.button({ label: t.account.signOutAll, type: "submit", variant: "danger-outline", size: "sm", icon: "logout", confirm: { text: t.account.confirmSignOutAll, confirmLabel: t.account.signOutAll, danger: true } }) },
    });
    const agents = ui.card({
      title: t.nav.agents,
      description: t.account.agentsText,
      footer: { actions: ui.button({ label: t.account.agentsOpen, href: "/_/agents", size: "sm", variant: "secondary", icon: "chevron-right" }) },
    });
    const state = await pool.twoFactor.state(s.id);
    // Every change to two-step sign-in needs a fresh sign-in; with a password the plugin asks for it as well.
    const passwordField = (id: string) =>
      // Without a password there is nothing to ask: no body at all (an empty one is a padded gap).
      hasPassword ? html`<div class="grid gap-4"><input type="email" name="username" autocomplete="username" value="${s.email}" hidden>${ui.input({ label: tf.password, name: "password", id, type: "password", autocomplete: "current-password", required: true, hint: tf.passwordHint, disabled: !ok })}</div>` : undefined;
    const twoFactor = state.enabled
      ? html`${ui.card({
          title: html`${tf.title} ${ui.badge(tf.on, "success")}`,
          description: tf.onText(state.backupCodesLeft),
          form: { method: "post", action: "/_/account/two-factor/codes", id: "two-factor" },
          body: passwordField("tf-codes-password"),
          footer: { actions: ui.button({ label: tf.newCodes, type: "submit", size: "sm", icon: "key", disabled: !ok, confirm: { text: tf.confirmNewCodes, confirmLabel: tf.newCodes } }) },
        })}${ui.card({
          title: tf.reset,
          tone: "danger",
          form: { method: "post", action: "/_/account/two-factor/disable" },
          body: passwordField("tf-off-password"),
          footer: { actions: ui.button({ label: tf.turnOff, type: "submit", size: "sm", variant: "danger-outline", disabled: !ok, confirm: { text: tf.confirmTurnOff, confirmLabel: tf.turnOff, danger: true } }) },
        })}`
      : ui.card({
          title: html`${tf.title} ${ui.badge(tf.off, "warning")}`,
          description: state.pendingSetup ? tf.pendingText : tf.offText,
          form: { method: "post", action: "/_/account/two-factor/enable", id: "two-factor" },
          body: passwordField("tf-on-password"),
          footer: { actions: ui.button({ label: tf.turnOn, type: "submit", variant: "primary", size: "sm", icon: "lock", disabled: !ok }) },
        });
    return page(c, s, {
      title: t.account.title,
      description: t.account.description,
      width: "narrow",
      current: "/_/account",
      main: html`${flash(c)}${!ok ? reauthCard("/_/account", t.reauthAccount) : ""}<div class="kb-settings">${identity}${twoFactor}${password}${agents}${sessions}</div>`,
    });
  });

  // ---------- Agents ----------

  root.get("/_/agents", async (c) => {
    const s = await d.requireSuperadmin(c);
    return page(c, s, {
      title: t.nav.agents,
      description: t.agents.description,
      width: "narrow",
      main: html`${flash(c)}<div class="kb-settings">${d.agents.pageCards(s)}</div>`,
    });
  });

  /**
   * Ends a connection: the superadmin's own, or another superadmin's (one
   * can remove another superadmin altogether, so ending their agent is
   * within it). Like ending one's own, it takes away and needs no fresh
   * sign-in. Audited as the acting superadmin; another's names its owner.
   */
  const revokeAgent = async (c: Context, backTo: string) => {
    const s = await d.requireSuperadmin(c);
    const body = await form(c);
    const owner = body.user_id || s.id;
    const ended = d.agents.revoke(owner, body.client_id ?? "");
    if (ended !== null) sa("superadmin", s.email, "agent.revoke", ended.agent, owner === s.id ? null : ended.superadmin);
    return back(c, backTo, { done: "agentRevoked" });
  };
  root.post("/_/agents/revoke", (c) => revokeAgent(c, "/_/agents"));
  // The account page's old address, for a page loaded before the agents moved.
  root.post("/_/account/agents/revoke", (c) => revokeAgent(c, "/_/agents"));

  /** A plugin refusal as the account page's error key. */
  const tfError = (err: unknown): string => {
    if (!isAPIError(err)) throw err;
    const code = (err.body as { code?: string } | undefined)?.code ?? "";
    return code === "INVALID_PASSWORD" ? "pwWrong" : "failed";
  };
  /** The backup codes, once, on a page of their own (no-store, like every page; never in a redirect or a log). */
  const codesPage = (c: Context, s: SuperadminIdentity, codes: readonly string[], done: string, setCookies: readonly string[] = []) => {
    const res = page(c, s, {
      title: tf.codesTitle,
      width: "narrow",
      current: "/_/account",
      breadcrumbs: [{ label: t.account.title, href: "/_/account" }, { label: tf.codesTitle }],
      main: html`<div class="kb-settings">${ui.card({
        title: tf.codesTitle,
        description: tf.codesText,
        body: ui.code(codes.join("\n"), { label: tf.codesTitle, copy: true }),
        footer: { actions: ui.button({ label: tf.codesDone, href: `/_/account?done=${done}`, variant: "primary", size: "sm" }) },
      })}</div>`,
    });
    for (const cookie of setCookies) res.headers.append("set-cookie", cookie);
    return res;
  };

  root.post("/_/account/two-factor/enable", async (c) => {
    const s = await fresh(c, "/_/account");
    if (s instanceof Response) return s;
    if (s.twoFactor) return c.redirect("/_/account", 303);
    const input = await form(c);
    let setup;
    try {
      setup = await pool.twoFactor.begin(c.req.raw.headers, input.password || undefined);
    } catch (err) {
      return back(c, "/_/account", { error: tfError(err) });
    }
    const steps = html`<ol class="kb-steps kb-tf-setup">
<li class="kb-step"><span class="kb-step-mark" aria-hidden="true"></span><div class="kb-step-body"><p class="kb-step-label">${tf.setupStep1}</p>
<div class="kb-qr-wrap">${raw(qrSvg(setup.uri, tf.qrLabel))}</div>
${ui.code(setup.secret.replace(/(.{4})(?=.)/g, "$1 "), { label: tf.key, copy: true })}
<details class="kb-details"><summary>${tf.uri}</summary>${ui.code(setup.uri, { label: tf.uri, copy: true })}</details></div></li>
<li class="kb-step"><span class="kb-step-mark" aria-hidden="true"></span><div class="kb-step-body"><p class="kb-step-label">${tf.setupStep2}</p>
<div class="kb-form-grid">${ui.input({ label: tf.code, name: "code", autocomplete: "one-time-code", required: true, mono: true, attrs: { inputmode: "numeric", maxlength: 12 } })}</div></div></li>
</ol>`;
    return page(c, s, {
      title: tf.setupTitle,
      width: "narrow",
      current: "/_/account",
      breadcrumbs: [{ label: t.account.title, href: "/_/account" }, { label: tf.setupTitle }],
      main: html`<div class="kb-settings">${ui.card({
        form: { method: "post", action: "/_/account/two-factor/confirm" },
        body: steps,
        footer: { actions: html`${ui.button({ label: tf.cancel, href: "/_/account", variant: "ghost", size: "sm" })}${ui.button({ label: tf.confirm, type: "submit", variant: "primary", size: "sm" })}` },
      })}</div>`,
    });
  });

  root.post("/_/account/two-factor/confirm", async (c) => {
    const s = await d.requireSuperadmin(c);
    if (s.twoFactor) return c.redirect("/_/account", 303);
    d.limits.code.enforce(c);
    const failures = d.limits.failedCode.peek(c, s.id);
    if (!failures.ok) d.limits.refuse(failures.retryAfter);
    const r = await pool.twoFactor.confirm(s, (await form(c)).code ?? "", c.req.raw.headers);
    if (!r.ok) {
      d.limits.failedCode.hit(c, s.id);
      return back(c, "/_/account", { error: "code" });
    }
    sa("superadmin", s.email, "superadmin.two_factor_on");
    pool.send(s.email, cpTexts(pool.langOf(s.email)).mailTwoFactor(site.name, "on", s.email, pool.doorUrl));
    return codesPage(c, s, r.backupCodes, "twoFactorOn", r.setCookies);
  });

  root.post("/_/account/two-factor/codes", async (c) => {
    const s = await fresh(c, "/_/account");
    if (s instanceof Response) return s;
    let codes: string[];
    try {
      codes = await pool.twoFactor.regenerate(c.req.raw.headers, (await form(c)).password || undefined);
    } catch (err) {
      return back(c, "/_/account", { error: tfError(err) });
    }
    sa("superadmin", s.email, "superadmin.two_factor_codes");
    return codesPage(c, s, codes, "saved");
  });

  root.post("/_/account/two-factor/disable", async (c) => {
    const s = await fresh(c, "/_/account");
    if (s instanceof Response) return s;
    let setCookies: string[];
    try {
      setCookies = await pool.twoFactor.disable(c.req.raw.headers, (await form(c)).password || undefined);
    } catch (err) {
      return back(c, "/_/account", { error: tfError(err) });
    }
    sa("superadmin", s.email, "superadmin.two_factor_off");
    pool.send(s.email, cpTexts(pool.langOf(s.email)).mailTwoFactor(site.name, "off", s.email, pool.doorUrl));
    const res = back(c, "/_/account", { done: "twoFactorOff" });
    for (const cookie of setCookies) res.headers.append("set-cookie", cookie);
    return res;
  });

  root.post("/_/account/password", async (c) => {
    const s = await d.requireSuperadmin(c);
    const input = await form(c);
    const newPassword = input.password ?? "";
    if (newPassword.length < SUPERADMIN_MIN_PASSWORD) return back(c, "/_/account", { error: "pwShort" });
    const headers = new Headers();
    try {
      if (pool.hasPassword(s.id)) {
        for (const cookie of (await pool.auth.changePassword(input.current ?? "", newPassword, c.req.raw.headers)).getSetCookie()) headers.append("set-cookie", cookie);
        // The change starts a new session (the others end): it carries this one's passed second factor.
        if (s.twoFactor) pool.twoFactor.carry(headers.getSetCookie());
      } else {
        if (!isFresh(s)) return back(c, "/_/account", { error: "reauth" });
        await pool.auth.setPassword(newPassword, c.req.raw.headers);
      }
    } catch (err) {
      if (!isAPIError(err)) throw err;
      const code = (err.body as { code?: string } | undefined)?.code ?? "";
      return back(c, "/_/account", { error: code === "INVALID_PASSWORD" ? "pwWrong" : code === "PASSWORD_TOO_SHORT" ? "pwShort" : "failed" });
    }
    sa("superadmin", s.email, "superadmin.password");
    pool.send(s.email, cpTexts(pool.langOf(s.email)).mailPasswordChanged(site.name, pool.doorUrl));
    const res = back(c, "/_/account", { done: headers.has("set-cookie") ? "passwordChanged" : "passwordSet" });
    for (const cookie of headers.getSetCookie()) res.headers.append("set-cookie", cookie);
    return res;
  });

  root.post("/_/account/sign-out-everywhere", async (c) => {
    const s = await d.requireSuperadmin(c);
    pool.endSessions(s.id);
    sa("superadmin", s.email, "superadmin.sign_out_all");
    return c.redirect("/_/", 303);
  });

  // ---------- Data ----------

  root.get("/_/data", async (c) => {
    const s = await d.requireSuperadmin(c);
    const list = tables();
    const table = ui.table({
      caption: t.nav.data,
      columns: [{ label: t.data.table, primary: true }, { label: t.data.rows, numeric: true }, { label: t.data.columns, numeric: true }, { label: t.data.definedIn }],
      rows: list.map((x) => [
        html`<a class="font-mono" href="/_/data/${encodeURIComponent(x.name)}">${x.name}</a>${x.editable ? "" : html` ${ui.badge(t.data.readOnly, "neutral")}`}`,
        String(rowCount(x.name)),
        String(x.columns.length),
        html`<span class="font-mono text-muted-foreground">${definedIn(x.name) || "—"}</span>`,
      ]),
      empty: ui.empty({ title: t.data.noTables, text: t.data.noTablesText, bare: true }),
    });
    return page(c, s, { title: t.nav.data, main: html`${ui.alert({ tone: "neutral", icon: "info", text: t.data.principle })}${ui.card({ flush: true, body: table })}` });
  });

  /** A form value as a column value: empty means NULL (or the default, for a new row), numbers for numeric columns. */
  const valueFor = (type: string, raw_: string, notNull: boolean): SQLInputValue => {
    if (raw_ === "") return notNull ? "" : null;
    if (/INT|REAL|FLOA|DOUB|NUM/i.test(type) && /^-?\d+(\.\d+)?$/.test(raw_.trim())) return Number(raw_.trim());
    return raw_;
  };
  const tableCrumbs = (table: string, last?: string) => [
    { label: t.nav.data, href: "/_/data" },
    ...(last ? [{ label: table, href: `/_/data/${encodeURIComponent(table)}` }, { label: last }] : [{ label: table }]),
  ];
  const fks = (table: string) =>
    db.prepare(`SELECT "from" AS col, "table" AS ref, "to" AS refcol FROM pragma_foreign_key_list(?)`).all(table) as { col: string; ref: string; refcol: string | null }[];

  root.get("/_/data/:table", async (c) => {
    const s = await d.requireSuperadmin(c);
    const table = tableOf(c.req.param("table"));
    const name = table.name;
    const view = c.req.query("view") === "structure" ? "structure" : "rows";
    const base = `/_/data/${encodeURIComponent(name)}`;
    const tabs = ui.tabs(
      [
        { label: t.data.rowsTab, href: base, current: view === "rows" },
        { label: t.data.structureTab, href: `${base}?view=structure`, current: view === "structure" },
      ],
      name,
    );
    const actions = table.editable ? ui.button({ label: t.data.newRow, icon: "plus", variant: "primary", href: `${base}/new` }) : undefined;
    if (view === "structure") {
      const cols = db.prepare(`SELECT name, type, "notnull" AS nn, dflt_value AS def, pk FROM pragma_table_info(?)`).all(name) as { name: string; type: string; nn: number; def: string | null; pk: number }[];
      const indexes = db.prepare(`SELECT name, "unique" AS u, origin FROM pragma_index_list(?)`).all(name) as { name: string; u: number; origin: string }[];
      const sql = (db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) as { sql: string } | undefined)?.sql ?? "";
      const colTable = ui.table({
        caption: t.data.columns,
        columns: [{ label: t.data.column, primary: true }, { label: t.data.type }, { label: t.data.flags }, { label: t.data.defaultColumn }, { label: t.data.definedIn }],
        rows: cols.map((col) => [
          html`<span class="font-mono">${col.name}</span>`,
          html`<span class="font-mono">${col.type || "ANY"}</span>`,
          html`${col.pk ? ui.badge(t.data.pk, "accent") : ""} ${col.nn ? ui.badge("NOT NULL", "neutral") : ""}`,
          html`<span class="font-mono">${col.def ?? ""}</span>`,
          html`<span class="font-mono text-muted-foreground">${definedIn(name, col.name) || "—"}</span>`,
        ]),
      });
      const fkList = fks(name);
      const other = ui.card({
        title: t.data.keysTitle,
        body: ui.dl([
          [t.data.indexes, indexes.length ? html`${indexes.map((i) => html`<span class="font-mono">${i.name}</span>${i.u ? ` (${t.data.unique})` : ""} `)}` : "—"],
          [t.data.foreignKeys, fkList.length ? html`${fkList.map((f) => html`<span class="font-mono">${f.col} → <a href="/_/data/${encodeURIComponent(f.ref)}">${f.ref}</a>(${f.refcol ?? "rowid"})</span> `)}` : "—"],
          [t.data.definedIn, html`<span class="font-mono">${definedIn(name) || "—"}</span>`],
        ]),
      });
      return page(c, s, {
        title: name,
        breadcrumbs: tableCrumbs(name),
        description: t.data.structureText,
        actions,
        main: html`${tabs}<div class="kb-settings">${ui.card({ flush: true, body: colTable })}${other}${ui.card({ title: "SQL", body: ui.code(sql) })}</div>`,
      });
    }

    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    const filterCol = c.req.query("col") ?? "";
    const filterVal = c.req.query("val");
    const colNames = table.columns.map((x) => x.name);
    const sortCol = colNames.includes(c.req.query("sort") ?? "") ? c.req.query("sort")! : "";
    const dir = c.req.query("dir") === "desc" ? "desc" : "asc";
    const where: string[] = [];
    const args: SQLInputValue[] = [];
    if (q) {
      where.push(`(${colNames.map((x) => `CAST(${quote(x)} AS TEXT) LIKE ? ESCAPE '\\'`).join(" OR ")})`);
      for (const _ of colNames) args.push(`%${q.replace(/[\\%_]/g, "\\$&")}%`);
    }
    if (filterCol && colNames.includes(filterCol) && filterVal !== undefined) {
      where.push(`${quote(filterCol)} = ?`);
      args.push(filterVal);
    }
    const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
    const total = (db.prepare(`SELECT count(*) AS n FROM ${quote(name)} ${w}`).get(...args) as { n: number }).n;
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const pageNo = Math.min(Math.max(1, Number(c.req.query("page")) || 1), pages);
    const order = sortCol ? `ORDER BY ${quote(sortCol)} ${dir}` : table.editable ? "ORDER BY rowid" : "";
    const select = table.editable ? `SELECT rowid AS _rowid, * FROM ${quote(name)}` : `SELECT * FROM ${quote(name)}`;
    const rows = db.prepare(`${select} ${w} ${order} LIMIT ? OFFSET ?`).all(...args, PER_PAGE, (pageNo - 1) * PER_PAGE) as Record<string, unknown>[];
    const href = (p: { page?: number; sort?: string; dir?: string; q?: string; col?: string }) => {
      const u = new URLSearchParams();
      const qq = p.q ?? q;
      if (qq) u.set("q", qq);
      const col = p.col ?? filterCol;
      if (col && filterVal !== undefined) {
        u.set("col", col);
        u.set("val", filterVal);
      }
      const sc = p.sort ?? sortCol;
      if (sc) {
        u.set("sort", sc);
        u.set("dir", p.dir ?? dir);
      }
      if ((p.page ?? 1) > 1) u.set("page", String(p.page));
      const qs = u.toString();
      return `${base}${qs ? `?${qs}` : ""}`;
    };
    const fkOf = new Map(fks(name).map((f) => [f.col, f]));
    const shownCols = table.columns.slice(0, 8);
    const list = ui.table({
      caption: name,
      class: "kb-table-data",
      columns: [
        ...shownCols.map((col, i) => ({
          label: col.name,
          primary: i === 0,
          sort: sortCol === col.name ? (dir as "asc" | "desc") : ("none" as const),
          sortHref: href({ sort: col.name, dir: sortCol === col.name && dir === "asc" ? "desc" : "asc", page: 1 }),
        })),
        ...(table.editable ? [{ label: "", actions: true }] : []),
      ],
      target: "rows",
      rows: rows.map((r) => [
        ...shownCols.map((col) => {
          const v = r[col.name];
          const fk = fkOf.get(col.name);
          // A long value gets a column wide enough to read (kb-table-data), not a sliver beside short ones.
          const long = typeof v === "string" && v.length > 40;
          const text = html`<span class="${v === null ? "font-mono text-muted-foreground" : long ? "font-mono kb-cell-long" : "font-mono"}">${shown(v)}</span>`;
          return fk && v !== null && v !== undefined
            ? html`<a href="/_/data/${encodeURIComponent(fk.ref)}?col=${encodeURIComponent(fk.refcol ?? "rowid")}&amp;val=${encodeURIComponent(String(v))}">${text}</a>`
            : text;
        }),
        ...(table.editable ? [ui.button({ label: t.data.open, size: "sm", variant: "ghost", icon: "edit", iconOnly: true, href: `${base}/row/${r._rowid}` })] : []),
      ]),
      empty: ui.empty({ icon: q ? "search" : "layers", title: q ? t.data.noMatch : t.data.noRows, bare: true }),
    });
    const toolbar = ui.toolbar({
      action: base,
      hidden: filterCol && filterVal !== undefined ? { col: filterCol, val: filterVal } : {},
      search: { name: "q", value: q, placeholder: t.data.search, label: t.data.search },
      target: "rows",
    });
    const filterNote =
      filterCol && filterVal !== undefined
        ? ui.alert({ tone: "neutral", icon: "filter", text: `${filterCol} = ${filterVal}`, actions: ui.button({ label: t.data.clearFilter, size: "sm", href: base, target: "rows" }) })
        : "";
    const more = table.columns.length > shownCols.length ? html`<p class="text-sm text-muted-foreground">${t.data.moreColumns(table.columns.length - shownCols.length)}</p>` : "";
    return page(c, s, {
      title: name,
      breadcrumbs: tableCrumbs(name),
      description: html`${t.data.rowCount(total)}${definedIn(name) ? html` · ${t.data.definedIn}: <span class="font-mono">${definedIn(name)}</span>` : ""}`,
      actions,
      width: "full",
      // Search, sort and pages swap the rows in place (region "rows"); plain links and a GET form without JavaScript.
      main: html`${flash(c)}${tabs}${ui.region("rows", html`${filterNote}${toolbar}${list}${more}${total > PER_PAGE ? ui.pagination({ page: pageNo, pages, total, perPage: PER_PAGE, href: (n) => href({ page: n }), target: "rows" }) : ""}`)}${table.editable ? "" : ui.alert({ tone: "neutral", text: t.data.readOnlyText })}`,
    });
  });

  const rowForm = (table: TableInfo, values: Record<string, unknown> | null, action: string, formId: string, saveLabel = t.save) => {
    const types = new Map((db.prepare(`SELECT name, dflt_value AS def FROM pragma_table_info(?)`).all(table.name) as { name: string; def: string | null }[]).map((r) => [r.name, r.def]));
    const fields = table.columns.map((col) => {
      const v = values ? values[col.name] : undefined;
      const blob = v instanceof Uint8Array;
      const hint = html`<span class="font-mono">${col.type || "ANY"}</span>${col.primaryKey ? ` · ${t.data.pk}` : ""}${col.notNull ? " · NOT NULL" : ""}${values === null && types.get(col.name) ? ` · ${t.data.default}: ${types.get(col.name)}` : ""}${values !== null && v === null ? ` · ${t.data.nowNull}` : ""}`;
      const value = v === null || v === undefined ? "" : blob ? "" : String(v);
      const long = typeof v === "string" && (v.length > 80 || v.includes("\n"));
      return long
        ? ui.textarea({ label: col.name, name: `c:${col.name}`, value, rows: 6, hint, full: true, disabled: blob })
        : ui.input({ label: col.name, name: `c:${col.name}`, value, hint, mono: true, full: true, disabled: blob });
    });
    // One column of full-width fields: values and their hints are raw data, cut short in half a column.
    return html`<form id="${formId}" method="post" action="${action}">${ui.formSection({ title: t.data.values, description: values === null ? t.data.newHint : t.data.editHint, body: fields })}${ui.saveBar({ form: formId, actions: ui.button({ label: saveLabel, type: "submit", variant: "primary" }) })}</form>`;
  };
  const columnsFrom = (table: TableInfo, input: Record<string, string>, isNew: boolean): { columns: string[]; values: SQLInputValue[] } => {
    const columns: string[] = [];
    const values: SQLInputValue[] = [];
    for (const col of table.columns) {
      const key = `c:${col.name}`;
      if (!(key in input)) continue;
      if (isNew && input[key] === "") continue;
      columns.push(col.name);
      values.push(valueFor(col.type, input[key]!, col.notNull));
    }
    return { columns, values };
  };
  const sqlError = (err: unknown): string | null => ((err as { code?: string }).code === "ERR_SQLITE_ERROR" ? (err as Error).message : null);

  root.get("/_/data/:table/new", async (c) => {
    const s = await d.requireSuperadmin(c);
    const table = tableOf(c.req.param("table"));
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    return page(c, s, { title: t.data.newRowTitle(table.name), breadcrumbs: tableCrumbs(table.name, t.data.newRow), width: "narrow", main: html`${flash(c)}${rowForm(table, null, `/_/data/${encodeURIComponent(table.name)}/new`, "kb-row-form", t.data.addRow)}` });
  });

  root.post("/_/data/:table/new", async (c) => {
    const s = await d.requireSuperadmin(c);
    const table = tableOf(c.req.param("table"));
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    const { columns, values } = columnsFrom(table, await form(c), true);
    const base = `/_/data/${encodeURIComponent(table.name)}`;
    try {
      const rowid = insertRow({ email: s.email }, table.name, columns, values);
      return back(c, `${base}/row/${rowid}`, { done: "inserted" });
    } catch (err) {
      const message = sqlError(err);
      if (!message) throw err;
      return sqlBack(c, `${base}/new`, message);
    }
  });

  /** A new row (the New row form, db_insert): only the columns given; none, the defaults. */
  const insertRow = (actor: CpActor, name: string, columns: string[], values: SQLInputValue[]): number => {
    const table = tableOf(name);
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    const sql = columns.length
      ? `INSERT INTO ${quote(table.name)} (${columns.map(quote).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
      : `INSERT INTO ${quote(table.name)} DEFAULT VALUES`;
    const r = db.prepare(sql).run(...values);
    act(actor, "data.insert", `${table.name}#${r.lastInsertRowid}`, columns.join(" "));
    return Number(r.lastInsertRowid);
  };
  /** A change to a row by rowid: the columns given (audited by name). */
  const updateRow = (actor: CpActor, name: string, id: number, columns: string[], values: SQLInputValue[]): void => {
    const table = tableOf(name);
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    const r = db.prepare(`UPDATE ${quote(table.name)} SET ${columns.map((x) => `${quote(x)} = ?`).join(", ")} WHERE rowid = ?`).run(...values, id);
    if (r.changes === 0) throw new HTTPException(404, { message: "No such row" });
    act(actor, "data.update", `${table.name}#${id}`, columns.join(" "));
  };
  const deleteRow = (actor: CpActor, name: string, id: number): void => {
    const table = tableOf(name);
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    const r = db.prepare(`DELETE FROM ${quote(table.name)} WHERE rowid = ?`).run(id);
    if (r.changes === 0) throw new HTTPException(404, { message: "No such row" });
    act(actor, "data.delete", `${table.name}#${id}`);
  };

  const rowId = (raw_: string): number => {
    const id = Number(raw_);
    if (!Number.isSafeInteger(id)) throw new HTTPException(404, { message: "No such row" });
    return id;
  };

  root.get("/_/data/:table/row/:rowid", async (c) => {
    const s = await d.requireSuperadmin(c);
    const table = tableOf(c.req.param("table"));
    if (!table.editable) throw new HTTPException(404, { message: "No such row" });
    const id = rowId(c.req.param("rowid"));
    const row = db.prepare(`SELECT * FROM ${quote(table.name)} WHERE rowid = ?`).get(id) as Record<string, unknown> | undefined;
    if (!row) throw new HTTPException(404, { message: "No such row" });
    const action = `/_/data/${encodeURIComponent(table.name)}/row/${id}`;
    const remove = ui.card({
      tone: "danger",
      title: t.data.deleteRow,
      description: t.data.deleteRowText,
      form: { method: "post", action: `${action}/delete` },
      footer: { actions: ui.button({ label: t.data.deleteRow, type: "submit", variant: "danger", size: "sm", icon: "trash", confirm: { text: t.data.confirmDelete(table.name, id), confirmLabel: t.data.deleteRow, danger: true } }) },
    });
    return page(c, s, {
      title: `${table.name} #${id}`,
      breadcrumbs: tableCrumbs(table.name, `#${id}`),
      width: "narrow",
      main: html`${flash(c)}${rowForm(table, row, action, "kb-row-form")}<div class="kb-settings">${remove}</div>`,
    });
  });

  root.post("/_/data/:table/row/:rowid", async (c) => {
    const s = await d.requireSuperadmin(c);
    const table = tableOf(c.req.param("table"));
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    const id = rowId(c.req.param("rowid"));
    const before = db.prepare(`SELECT * FROM ${quote(table.name)} WHERE rowid = ?`).get(id) as Record<string, unknown> | undefined;
    if (!before) throw new HTTPException(404, { message: "No such row" });
    const all = columnsFrom(table, await form(c), false);
    // Only what changed is written (and audited by column name).
    const columns: string[] = [];
    const values: SQLInputValue[] = [];
    all.columns.forEach((col, i) => {
      const was = before[col];
      if (was instanceof Uint8Array) return;
      if ((was === null ? null : String(was)) !== (all.values[i] === null ? null : String(all.values[i]))) {
        columns.push(col);
        values.push(all.values[i]!);
      }
    });
    const action = `/_/data/${encodeURIComponent(table.name)}/row/${id}`;
    if (columns.length === 0) return back(c, action, { done: "unchanged" });
    try {
      updateRow({ email: s.email }, table.name, id, columns, values);
    } catch (err) {
      const message = sqlError(err);
      if (!message) throw err;
      return sqlBack(c, action, message);
    }
    return back(c, action, { done: "saved" });
  });

  root.post("/_/data/:table/row/:rowid/delete", async (c) => {
    const s = await d.requireSuperadmin(c);
    const table = tableOf(c.req.param("table"));
    if (!table.editable) throw new HTTPException(409, { message: "Table is read-only here" });
    const id = rowId(c.req.param("rowid"));
    const base = `/_/data/${encodeURIComponent(table.name)}`;
    try {
      deleteRow({ email: s.email }, table.name, id);
    } catch (err) {
      const message = sqlError(err);
      if (!message) throw err;
      return sqlBack(c, `${base}/row/${id}`, message);
    }
    return back(c, base, { done: "deleted" });
  });

  // ---------- Users and roles ----------

  const roleLabel = (name: string, in_: SiteLang = lang()) => {
    const def = d.roles?.definitions().find((r) => r.name === name);
    return def ? roleText(def.label, in_) || name : name;
  };
  const roleBadges = (names: string[]) => (names.length ? html`${names.map((r) => html`${ui.badge(roleLabel(r), "accent")} `)}` : html`<span class="text-muted-foreground">—</span>`);
  interface UserRow {
    id: string;
    name: string;
    email: string;
    emailVerified: number;
    createdAt: string;
    last: string | null;
    disabled: string | null;
    roles: string | null;
  }
  const userSelect = `SELECT u.id, u.name, u.email, u.emailVerified, u.createdAt, s.last_sign_in_at AS last, s.disabled_at AS disabled,
      (SELECT group_concat(role, ' ') FROM _kamubase_roles r WHERE r.user_id = u.id) AS roles
    FROM "user" u LEFT JOIN _kamubase_user_state s ON s.user_id = u.id`;

  /** The users page's search: by address or name, and a role; role-holders first, then the newest. */
  const searchUsers = (q: string, roleFilter: string, limit: number, offset: number): { total: number; rows: UserRow[] } => {
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const w = `WHERE (? = '' OR u.email LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\') AND (? = '' OR EXISTS (SELECT 1 FROM _kamubase_roles r WHERE r.user_id = u.id AND r.role = ?))`;
    const args = [q, like, like, roleFilter, roleFilter];
    const total = (db.prepare(`SELECT count(*) AS n FROM "user" u ${w}`).get(...args) as { n: number }).n;
    const rows = limit > 0 ? (db.prepare(`${userSelect} ${w} ORDER BY roles IS NULL, u.createdAt DESC LIMIT ? OFFSET ?`).all(...args, limit, offset) as unknown as UserRow[]) : [];
    return { total, rows };
  };

  root.get("/_/users", async (c) => {
    const s = await d.requireSuperadmin(c);
    const roles = d.roles;
    if (!roles) return page(c, s, { title: t.nav.users, main: ui.empty({ icon: "users", title: t.users.noPool, text: t.users.noPoolText }) });
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    const roleFilter = roles.isRole(c.req.query("role") ?? "") ? c.req.query("role")! : "";
    const total = searchUsers(q, roleFilter, 0, 0).total;
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const pageNo = Math.min(Math.max(1, Number(c.req.query("page")) || 1), pages);
    const rows = searchUsers(q, roleFilter, PER_PAGE, (pageNo - 1) * PER_PAGE).rows;
    const ok = isFresh(s);
    const defs = roles.definitions();
    const invite = defs.length
      ? ui.card({
          title: t.users.inviteTitle,
          description: t.users.inviteText,
          form: { method: "post", action: "/_/users/invite", ...ui.partial("users") },
          body: html`<div class="kb-form-grid">${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "off", required: true, disabled: !ok })}${ui.select({
            label: t.users.role,
            name: "role",
            options: defs.map((r) => ({ value: r.name, label: roleText(r.label, lang()) || r.name })),
            disabled: !ok,
          })}</div>`,
          footer: { actions: ui.button({ label: t.users.inviteButton, type: "submit", variant: "primary", size: "sm", icon: "mail", disabled: !ok }) },
        })
      : // The panel never defines a role: it says where one is defined.
        ui.card({ title: t.users.noneDeclared, description: t.users.noneDeclaredText });
    const table = ui.table({
      caption: t.nav.users,
      columns: [{ label: t.users.person, primary: true }, { label: t.users.roles }, { label: t.users.verified }, { label: t.users.lastSignIn }, { label: "", actions: true }],
      rows: rows.map((u) => [
        html`<span class="kb-cell-user">${ui.avatar({ name: u.name || u.email, size: "sm" })}<span><a class="kb-cell-title" href="/_/users/${encodeURIComponent(u.id)}">${u.name || u.email}</a><span class="kb-cell-sub">${u.email}</span></span></span>`,
        html`${roleBadges(u.roles ? u.roles.split(" ") : [])}${u.disabled ? ui.badge(t.users.disabled, "danger") : ""}`,
        u.emailVerified === 1 ? ui.badge(t.users.yes, "success") : ui.badge(t.users.no, "warning"),
        u.last ? time(u.last) : html`<span class="text-muted-foreground">${t.users.never}</span>`,
        ui.button({ label: t.data.open, size: "sm", variant: "ghost", icon: "chevron-right", iconOnly: true, href: `/_/users/${encodeURIComponent(u.id)}` }),
      ]),
      empty: ui.empty({ icon: "users", title: q ? t.data.noMatch : t.users.none, bare: true }),
    });
    const invites = roles.invites();
    const inviteTable = invites.length
      ? ui.card({
          title: t.users.pending,
          flush: true,
          body: ui.table({
            caption: t.users.pending,
            columns: [{ label: t.email, primary: true }, { label: t.users.role }, { label: t.users.invitedBy }, { label: t.users.status }, { label: "", actions: true }],
            rows: invites.map((i) => [
              i.email,
              ui.badge(roleLabel(i.role), "accent"),
              html`${i.invitedBy} <span class="text-muted-foreground">${when(i.invitedAt)}</span>`,
              i.expired ? ui.badge(t.users.expired, "danger") : ui.badge(t.users.waiting, "warning"),
              ui.form({
                action: "/_/users/invites/cancel",
                target: "users",
                hidden: { email: i.email, role: i.role },
                body: ui.button({ label: t.users.cancel, type: "submit", size: "sm", variant: "ghost", icon: "x", iconOnly: true }),
              }),
            ]),
          }),
        })
      : "";
    const filters = defs.length
      ? ui.select({ label: t.users.role, name: "role", value: roleFilter, options: [{ value: "", label: t.users.allRoles }, ...defs.map((r) => ({ value: r.name, label: roleText(r.label, lang()) || r.name }))] })
      : undefined;
    const href = (n: number) => `/_/users?${new URLSearchParams({ ...(q ? { q } : {}), ...(roleFilter ? { role: roleFilter } : {}), page: String(n) })}`;
    return page(c, s, {
      title: t.nav.users,
      // Giving a role, cancelling an invite, search and pages update the page in place (region "users").
      main: ui.region(
        "users",
        html`${flash(c)}${!ok && defs.length ? reauthCard("/_/users") : ""}<div class="kb-settings">${invite}${inviteTable}</div>${ui.toolbar({ action: "/_/users", search: { name: "q", value: q, placeholder: t.users.search, label: t.users.search }, filters, target: "users" })}${table}${total > PER_PAGE ? ui.pagination({ page: pageNo, pages, total, perPage: PER_PAGE, href, target: "users" }) : ""}`,
      ),
    });
  });

  const needRoles = (): RoleStore => {
    if (!d.roles) throw new HTTPException(404, { message: "This app has no user accounts" });
    return d.roles;
  };
  const userById = (id: string): UserRow => {
    const u = db.prepare(`${userSelect} WHERE u.id = ?`).get(id) as UserRow | undefined;
    if (!u) throw new HTTPException(404, { message: "No such user" });
    return u;
  };

  /** What a user's page adds: live sessions now, and whether the account has a password. */
  const userExtras = (id: string) => ({
    sessions: (db.prepare(`SELECT count(*) AS n FROM "session" WHERE userId = ? AND expiresAt > ?`).get(id, new Date().toISOString()) as { n: number }).n,
    hasPassword: db.prepare(`SELECT 1 FROM account WHERE userId = ? AND providerId = 'credential' AND password IS NOT NULL`).get(id) !== undefined,
  });

  /** A role for an address: granted at once to a proven one, else an invite; the address is told by mail. */
  const giveRole = (c: Context, roles: RoleStore, actor: CpActor, rawEmail: string, role: string): InviteResult => {
    d.limits.mail(c, actor.email);
    const result = roles.invite(rawEmail, role, actor.email);
    if (result === "badEmail" || result === "badRole" || result === "already") return result;
    const email = rawEmail.trim().toLowerCase();
    act(actor, "role.invite", email, role);
    if (result === "granted") sa("system", "system", "role.grant", email, role);
    const to = d.userLang(email);
    pool.send(email, cpTexts(to).mailRoleInvite(site.name, roleLabel(role, to), d.config.baseUrl.replace(/\/+$/, "") + "/admin", result === "granted"));
    return result;
  };

  root.post("/_/users/invite", async (c) => {
    const roles = needRoles();
    const s = await fresh(c, "/_/users");
    if (s instanceof Response) return s;
    const f = await form(c);
    const result = giveRole(c, roles, { email: s.email }, f.email ?? "", f.role ?? "");
    if (result === "badEmail" || result === "badRole" || result === "already") return back(c, "/_/users", { error: result });
    return back(c, "/_/users", { done: result });
  });

  const cancelInvite = (roles: RoleStore, actor: CpActor, email: string, role: string): boolean => {
    const done = roles.cancelInvite(email, role);
    if (done) act(actor, "role.invite_cancel", email, role);
    return done;
  };
  root.post("/_/users/invites/cancel", async (c) => {
    const roles = needRoles();
    const s = await d.requireSuperadmin(c);
    const f = await form(c);
    cancelInvite(roles, { email: s.email }, f.email ?? "", f.role ?? "");
    return back(c, "/_/users", { done: "cancelled" });
  });

  root.get("/_/users/:id", async (c) => {
    const s = await d.requireSuperadmin(c);
    const roles = needRoles();
    const u = userById(c.req.param("id"));
    const grants = roles.grantsOf(u.id);
    const { sessions, hasPassword } = userExtras(u.id);
    const base = `/_/users/${encodeURIComponent(u.id)}`;
    const details = ui.card({
      title: t.users.account,
      body: ui.dl([
        [t.email, u.email],
        [t.users.name, u.name],
        [t.users.verified, u.emailVerified === 1 ? ui.badge(t.users.yes, "success") : html`${ui.badge(t.users.no, "warning")} <span class="text-sm text-muted-foreground">${t.users.unverifiedText}</span>`],
        [t.users.created, when(u.createdAt)],
        [t.users.lastSignIn, when(u.last) || t.users.never],
        [t.users.password, hasPassword ? t.users.yes : t.users.no],
        [t.users.sessions, String(sessions)],
        [t.users.status, u.disabled ? ui.badge(t.users.disabled, "danger") : ui.badge(t.users.active, "success")],
      ]),
    });
    const roleCard = ui.card({
      title: t.users.roles,
      description: t.users.rolesText,
      flush: true,
      body: ui.table({
        caption: t.users.roles,
        columns: [{ label: t.users.role, primary: true }, { label: "", actions: true }],
        rows: grants.map((r) => [
          ui.badge(roleLabel(r), "accent"),
          ui.form({
            action: `${base}/revoke`,
            target: "user",
            hidden: { role: r },
            body: ui.button({ label: t.users.revoke, type: "submit", size: "sm", variant: "danger-outline", confirm: { text: t.users.confirmRevoke(roleLabel(r), u.email), confirmLabel: t.users.revoke, danger: true } }),
          }),
        ]),
        empty: ui.empty({ title: t.users.noRoles, text: t.users.noRolesText, bare: true }),
      }),
    });
    const act = (path: string, label: string, text: string, variant: "secondary" | "danger" | "danger-outline", confirm?: string) =>
      ui.card({
        title: label,
        description: text,
        tone: variant === "secondary" ? undefined : "danger",
        form: { method: "post", action: `${base}/${path}`, ...ui.partial("user") },
        footer: { actions: ui.button({ label, type: "submit", size: "sm", variant, confirm: confirm ? { text: confirm, confirmLabel: label, danger: variant !== "secondary" } : undefined }) },
      });
    return page(c, s, {
      title: u.name || u.email,
      breadcrumbs: [{ label: t.nav.users, href: "/_/users" }, { label: u.email }],
      width: "narrow",
      main: ui.region(
        "user",
        html`${flash(c)}<div class="kb-settings">${details}${roleCard}${act("sessions/end", t.users.endSessions, t.users.endSessionsText, "secondary")}${
          u.disabled ? act("enable", t.users.enable, t.users.enableText, "secondary") : act("disable", t.users.disable, t.users.disableText, "danger-outline", t.users.confirmDisable(u.email))
        }${act("delete", t.users.delete, t.users.deleteText, "danger", t.users.confirmDelete(u.email))}</div>`,
      ),
    });
  });

  const endSessions = (id: string) => db.prepare(`DELETE FROM "session" WHERE userId = ?`).run(id);
  const state = (id: string, disabled: boolean) =>
    db
      .prepare(`INSERT INTO _kamubase_user_state (user_id, disabled_at) VALUES (?, ?) ON CONFLICT (user_id) DO UPDATE SET disabled_at = excluded.disabled_at`)
      .run(id, disabled ? new Date().toISOString() : null);
  /** A role taken from an account (the user page's Revoke, the role_revoke tool). */
  const revokeRole = (actor: CpActor, userId: string, role: string): boolean => {
    const u = userById(userId);
    const done = needRoles().revoke(u.id, role);
    act(actor, "role.revoke", u.email, done ? role : null);
    return done;
  };
  /** End sessions, disable, enable, delete: the user page's actions and the agents' user_ tools. */
  const changeUser = (actor: CpActor, userId: string, change: UserChange): UserRow => {
    needRoles();
    const u = userById(userId);
    if (change === "sessions_end") endSessions(u.id);
    else if (change === "disable") (state(u.id, true), endSessions(u.id));
    else if (change === "enable") state(u.id, false);
    else d.deleteUser(u.id);
    act(actor, `user.${change}`, u.email, null);
    return u;
  };
  const userAction = (path: string, run: (actor: CpActor, id: string, f: Record<string, string>) => void, done: string) =>
    root.post(`/_/users/:id/${path}`, async (c) => {
      needRoles();
      const s = await d.requireSuperadmin(c);
      const id = userById(c.req.param("id")).id;
      run({ email: s.email }, id, await form(c));
      return back(c, path === "delete" ? "/_/users" : `/_/users/${encodeURIComponent(id)}`, { done });
    });
  userAction("revoke", (actor, id, f) => void revokeRole(actor, id, f.role ?? ""), "revoked");
  userAction("sessions/end", (actor, id) => void changeUser(actor, id, "sessions_end"), "sessionsEnded");
  userAction("disable", (actor, id) => void changeUser(actor, id, "disable"), "disabled");
  userAction("enable", (actor, id) => void changeUser(actor, id, "enable"), "enabled");
  userAction("delete", (actor, id) => void changeUser(actor, id, "delete"), "userDeleted");

  // ---------- SQL ----------

  const sqlQuote = (name: string) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`);
  const sqlPage = (c: Context, s: SuperadminIdentity, sql: string, result?: Html, status?: 400) => {
    const list = tables();
    // The schema for the editor's completion: names only, the same the tables sidebar shows.
    const schema = JSON.stringify(Object.fromEntries(list.map((x) => [x.name, x.columns.map((col) => col.name)])));
    // The tables are navigation, so they get a sidebar of their own next to the main one (a sheet on phones, sql.js moves them).
    const tableList = list.length
      ? html`<input type="search" class="input kb-sql-filter" placeholder="${t.sql.filter}" aria-label="${t.sql.filter}" autocomplete="off" spellcheck="false" hidden>
<ul class="kb-sql-tables">${list.map((x, i) => html`<li class="kb-sql-table" data-kb-sql-table="${x.name}">
<div class="kb-sql-trow"><button type="button" class="kb-sql-expand" aria-expanded="false" aria-controls="kb-sql-cols-${String(i)}" aria-label="${t.sql.showColumns(x.name)}" title="${t.sql.showColumns(x.name)}" hidden>${ui.icon("chevron-right")}</button><button type="button" class="kb-sql-tname" data-kb-sql-run="SELECT * FROM ${sqlQuote(x.name)} LIMIT 100">${x.name}</button><span class="kb-sql-count" title="${t.sql.columnCount(x.columns.length)}"><span aria-hidden="true">${String(x.columns.length)}</span><span class="sr-only">${t.sql.columnCount(x.columns.length)}</span></span></div>
<ul class="kb-sql-cols" id="kb-sql-cols-${String(i)}" hidden>${x.columns.map((col) => html`<li data-kb-sql-col="${col.name}"><button type="button" data-kb-sql-insert="${sqlQuote(col.name)}" title="${col.name}"><span class="kb-sql-cname${col.primaryKey ? " kb-sql-pk" : ""}">${col.name}</span><span class="kb-sql-ctype">${(col.type || "any").toLowerCase()}</span></button></li>`)}</ul>
</li>`)}</ul>
<p class="kb-sql-nomatch" hidden>${t.sql.noMatch}</p>`
      : html`<p class="kb-sql-nomatch">${t.sql.noTables}</p>`;
    const aside = html`<aside class="kb-subnav kb-sql-nav" aria-labelledby="kb-sql-tables"><div class="kb-sql-nav-body">
<h2 class="kb-subnav-title" id="kb-sql-tables">${t.sql.tables}</h2>
${tableList}
</div></aside>`;
    // On phones: the same list in Basecoat's sheet, opened by the button next to the title.
    const sheet = html`<dialog class="sheet kb-sql-sheet" id="kb-sql-sheet" data-side="left" aria-labelledby="kb-sql-tables" closedby="any"><div><section class="kb-sql-sheet-body"></section><form method="dialog"><button type="submit" class="btn" data-variant="ghost" data-size="icon-sm" aria-label="${ui.texts.close}" title="${ui.texts.close}">${ui.icon("x")}</button></form></div></dialog>`;
    const editor = html`<form method="post" action="/_/sql" class="kb-sql-form" id="kb-sql-form">
<label class="label" for="kb-sql-input">${t.sql.query}</label>
<div class="kb-sql-box" data-kb-sql-schema="${schema}">
<div class="kb-sql-gutter" aria-hidden="true"></div>
<div class="kb-sql-code"><pre class="kb-sql-hl" aria-hidden="true"><code></code></pre><textarea id="kb-sql-input" class="kb-sql-input font-mono" name="sql" rows="8" maxlength="10000" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" required>${sql}</textarea></div>
<ul class="kb-sql-complete" role="listbox" hidden></ul>
</div>
<div class="kb-sql-bar">
${ui.button({ label: t.sql.run, type: "submit", variant: "primary", size: "sm", attrs: { "data-kb-target": "sql-result", "data-kb-sql-submit": "" } })}<kbd class="kbd kb-sql-kbd">${t.sql.shortcut}</kbd>
<span class="kb-sql-spacer"></span>
<div class="dropdown-menu kb-sql-history"><button type="button" class="btn" data-variant="outline" data-size="sm" id="kb-sql-history-trigger" aria-haspopup="menu" aria-controls="kb-sql-history-menu" aria-expanded="false">${ui.icon("clock")}${t.sql.history}</button><div data-popover aria-hidden="true" data-align="end" class="kb-sql-history-panel"><div role="menu" id="kb-sql-history-menu" aria-labelledby="kb-sql-history-trigger" data-empty="${t.sql.historyEmpty}"></div></div></div>
${ui.button({ label: t.sql.csv, type: "submit", size: "sm", variant: "secondary", icon: "download", attrs: { formaction: "/_/sql/csv" } })}
</div>
</form>`;
    return page(c, s, {
      title: t.nav.sql,
      actions: ui.button({ label: t.sql.tables, size: "sm", variant: "secondary", icon: "layers", class: "kb-sql-open", attrs: { "data-kb-open": "kb-sql-sheet", "aria-haspopup": "dialog" } }),
      width: "full",
      scripts: ["/_kamubase/sql.js"],
      status,
      aside,
      main: html`<div class="kb-sql" data-kb-sql-copied="${t.sql.copied}">${editor}${ui.region("sql-result", result ?? html`<p class="kb-sql-hint">${t.sql.empty}</p>`)}</div>${sheet}`,
    });
  };
  /** A cell of the result, in the data table's look: NULL in muted italics, long values cut with the whole in the title. */
  const sqlCell = (v: unknown): Html => {
    if (v === null || v === undefined) return html`<span class="kb-sql-null">NULL</span>`;
    if (typeof v === "number" || typeof v === "bigint") return html`<span class="font-mono">${String(v)}</span>`;
    const full = v instanceof Uint8Array ? `<blob ${v.byteLength} B>` : String(v);
    const cut = shown(v, 300);
    return cut === full ? html`<span class="font-mono">${full}</span>` : html`<span class="font-mono" title="${full.slice(0, 2000)}">${cut}</span>`;
  };
  const isNumber = (v: unknown) => typeof v === "number" || typeof v === "bigint";
  const sqlResult = (r: Awaited<ReturnType<typeof runReadOnlySql>>) => {
    if (!r.ok) return ui.alert({ tone: "danger", text: t.sql.failed(r.error), role: "alert" });
    const meta = html`<div class="kb-sql-meta"><span>${t.sql.result(r.rows.length, r.truncated, r.ms)}</span>${r.rows.length ? ui.button({ label: t.sql.copy, size: "sm", variant: "ghost", icon: "copy", attrs: { "data-kb-sql-copy": "" } }) : ""}</div>`;
    if (r.columns.length === 0 || r.rows.length === 0) return html`${meta}${ui.empty({ title: t.sql.noRows, bare: true })}`;
    // A column of numbers (NULLs aside) is right-aligned, as in the data table.
    const numeric = r.columns.map((_, i) => r.rows.some((row) => isNumber(row[i])) && r.rows.every((row) => row[i] === null || row[i] === undefined || isNumber(row[i])));
    const table = ui.table({
      caption: t.sql.resultLabel,
      stack: false,
      columns: [{ label: "#", numeric: true }, ...r.columns.map((label, i) => ({ label, numeric: numeric[i] }))],
      rows: r.rows.map((row, i) => [html`<span class="kb-sql-rownum">${String(i + 1)}</span>`, ...row.map(sqlCell)]),
    });
    // Wide results scroll sideways inside their frame, reachable by keyboard.
    return html`${meta}<div class="kb-sql-grid" tabindex="0" role="region" aria-label="${t.sql.resultLabel}">${table}</div>`;
  };

  root.get("/_/sql", async (c) => sqlPage(c, await d.requireSuperadmin(c), c.req.query("sql") ?? ""));
  // One query at a time per instance (R10): each runs in a process of its own until it answers or is killed.
  let sqlRunning = false;
  const querySql = async (actor: CpActor, sql: string): Promise<SqlResult> => {
    if (sqlRunning) d.limits.refuse(SQL_TIMEOUT_MS / 1000);
    sqlRunning = true;
    let r: SqlResult;
    try {
      r = await runReadOnlySql(d.config.dataDir, sql, d.hiddenTables);
    } finally {
      sqlRunning = false;
    }
    act(actor, "sql.query", null, `${r.ok ? "ok" : "refused"} ${sql.replace(/\s+/g, " ").slice(0, 200)}`);
    return r;
  };
  const runSql = async (c: Context) => {
    const s = await d.requireSuperadmin(c);
    const f = await form(c);
    const sql = (f.sql ?? "").slice(0, 10_000);
    const r = await querySql({ email: s.email }, sql);
    return { s, sql, f, r };
  };
  root.post("/_/sql", async (c) => {
    const { s, sql, f, r } = await runSql(c);
    if (r.ok && f.format === "csv") return csvAnswer(c, r);
    return sqlPage(c, s, sql, sqlResult(r));
  });
  const csvAnswer = (c: Context, r: { columns: string[]; rows: unknown[][] }) =>
    c.body(toCsv(r.columns, r.rows), 200, {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="query-${new Date().toISOString().slice(0, 10)}.csv"`,
      "cache-control": "no-store",
    });
  root.post("/_/sql/csv", async (c) => {
    const { s, sql, r } = await runSql(c);
    if (r.ok) return csvAnswer(c, r);
    return sqlPage(c, s, sql, sqlResult(r), 400);
  });

  // ---------- Audit ----------

  const actorPool = (pool_: AuditPool, actor: string) =>
    pool_ === "platform" ? t.actors.platform : pool_ === "system" ? t.actors.system : actor === "self" ? t.actors.self : actor;
  const auditLabel = (action: string): string => (d.auditLabels[action] !== undefined ? textOf(d.auditLabels[action], lang()) : ((t.actions as Record<string, string>)[action] ?? action));
  /** An IP address in a detail (a sign-in's), named as one. */
  const isIp = (w: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(w) || (/:.*:/.test(w) && /^[0-9a-f:.]+$/i.test(w));
  const detailText = (detail: string) =>
    detail
      .split(" ")
      .map((w) => (isIp(w) ? `· IP ${w}` : ((t.detailWords as Record<string, string>)[w] ?? w)))
      .join(" ");
  function auditTable(rows: ReturnType<Audit["recent"]>) {
    return ui.table({
      caption: t.nav.audit,
      columns: [{ label: t.audit.when }, { label: t.audit.who, primary: true }, { label: t.audit.what }],
      rows: rows.map((a) => [
        time(a.at),
        html`${actorPool(a.pool, a.actor)} ${a.pool === "users" && a.actor !== "self" ? ui.badge(t.audit.roleHolder, "neutral") : ""}`,
        html`${auditLabel(a.action)}${a.target ? html` <strong>${a.target}</strong>` : ""}${a.detail ? html` <span class="text-muted-foreground">${detailText(a.detail)}</span>` : ""}${a.via ? html` ${ui.badge(a.via, "accent")}` : ""}`,
      ]),
      empty: ui.empty({ title: t.audit.empty, bare: true }),
    });
  }
  /** A day filter with its label in sight: the two date fields look the same without one. */
  const dateFilter = (label: string, name: string, value: string | undefined) =>
    html`<label class="kb-inline-field"><span>${label}</span><input class="input" type="date" name="${name}" value="${value ?? ""}"></label>`;
  root.get("/_/audit", async (c) => {
    const s = await d.requireSuperadmin(c);
    const q = c.req.query();
    const day = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const filter = { actor: (q.who ?? "").slice(0, 200) || undefined, action: q.what || undefined, from: day(q.from), to: day(q.to) };
    const pageNo = Math.max(1, Number(q.page) || 1);
    const { total, rows } = audit.query(filter, PER_PAGE, (pageNo - 1) * PER_PAGE);
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const actions = audit.actions();
    const filters = html`${ui.select({ label: t.audit.what, name: "what", value: filter.action ?? "", options: [{ value: "", label: t.audit.allActions }, ...actions.map((a) => ({ value: a, label: auditLabel(a) }))] })}${dateFilter(t.audit.from, "from", filter.from)}${dateFilter(t.audit.to, "to", filter.to)}${ui.button({ label: t.audit.apply, type: "submit", size: "sm" })}`;
    const href = (n: number) => `/_/audit?${new URLSearchParams(Object.fromEntries(Object.entries({ ...q, page: String(n) }).filter(([, v]) => v)))}`;
    return page(c, s, {
      title: t.nav.audit,
      description: t.audit.description,
      width: "full",
      main: html`${ui.toolbar({ action: "/_/audit", search: { name: "who", value: filter.actor ?? "", placeholder: t.audit.search, label: t.audit.search }, filters })}${auditTable(rows)}${total > PER_PAGE ? ui.pagination({ page: pageNo, pages, total, perPage: PER_PAGE, href }) : ""}`,
    });
  });

  // ---------- Usage ----------

  /** The usage page's figures: the library's daily counters and each app's own series (app.addUsage), per day. */
  const usageOf = async (n: number): Promise<CpUsage> => {
    const days = usage.daily(n);
    const from = days[0]!.day;
    const series = d.usageSeries.map((x) => ({ label: textOf(x.label, lang()), data: new Map(x.perDay(from).map((r) => [r.day, r.n])) }));
    const files = await d.files.list().catch(() => null);
    return {
      days: days.map((x) => ({ ...x, series: Object.fromEntries(series.map((sr) => [sr.label, sr.data.get(x.day) ?? 0])) })),
      series: series.map((x) => x.label),
      databaseBytes: dbBytes(),
      filesBytes: files ? files.reduce((a, f) => a + f.size, 0) : null,
    };
  };
  root.get("/_/usage", async (c) => {
    const s = await d.requireSuperadmin(c);
    const u = await usageOf(30);
    const days = u.days;
    const sum = (k: (typeof METRICS)[number]) => days.reduce((a, x) => a + x.metrics[k], 0);
    const peakActive = Math.max(...days.map((x) => x.active));
    const stats = ui.stats([
      { label: t.usage.requests, value: String(sum("requests")), delta: t.usage.last30 },
      { label: t.usage.errors, value: String(sum("errors")), tone: sum("errors") ? ("danger" as const) : ("neutral" as const), delta: t.usage.last30 },
      { label: t.usage.signUps, value: String(sum("sign_ups")), delta: t.usage.last30 },
      { label: t.usage.peakActive, value: String(peakActive), delta: t.usage.peakActiveWhen },
      { label: t.usage.storage, value: bytes(u.databaseBytes + (u.filesBytes ?? 0), lang()), delta: t.usage.storageSplit(bytes(u.databaseBytes, lang()), u.filesBytes === null ? "?" : bytes(u.filesBytes, lang())) },
    ]);
    const maxReq = Math.max(1, ...days.map((x) => x.metrics.requests));
    const table = ui.table({
      caption: t.usage.perDay,
      class: "kb-table-data",
      columns: [
        { label: t.usage.day, primary: true },
        { label: t.usage.requests, numeric: true },
        { label: "" },
        { label: t.usage.errors, numeric: true },
        { label: t.usage.slow, numeric: true },
        { label: t.usage.signUps, numeric: true },
        { label: t.usage.signIns, numeric: true },
        { label: t.usage.active, numeric: true },
        ...u.series.map((label) => ({ label, numeric: true })),
      ],
      rows: [...days].reverse().map((x) => [
        html`<time datetime="${x.day}">${dayFmt.format(new Date(`${x.day}T12:00:00Z`))}</time>`,
        String(x.metrics.requests),
        x.metrics.requests ? html`<progress class="kb-usage-bar" value="${x.metrics.requests}" max="${maxReq}" aria-label="${t.usage.requests}"></progress>` : "",
        x.metrics.errors ? ui.badge(String(x.metrics.errors), "danger") : "0",
        String(x.metrics.slow),
        String(x.metrics.sign_ups),
        String(x.metrics.sign_ins),
        String(x.active),
        ...u.series.map((label) => String(x.series[label] ?? 0)),
      ]),
    });
    return page(c, s, { title: t.nav.usage, description: t.usage.description, width: "full", main: html`${stats}${ui.card({ flush: true, body: table })}<p class="text-sm text-muted-foreground">${t.usage.retention}</p>` });
  });

  // ---------- Logs ----------

  function logTable(rows: ReturnType<Usage["recentRequests"]>) {
    return ui.table({
      caption: t.nav.logs,
      columns: [{ label: t.audit.when }, { label: t.logs.request, primary: true }, { label: t.logs.status, numeric: true }, { label: t.logs.ms, numeric: true }, { label: t.logs.error }],
      rows: rows.map((r) => [
        time(r.at),
        html`<span class="font-mono">${r.method} ${r.path}</span>`,
        ui.badge(String(r.status), r.status >= 500 ? "danger" : r.status >= 400 ? "warning" : "neutral"),
        String(r.ms),
        r.error ? html`<span class="font-mono">${r.error}</span>` : "—",
      ]),
      empty: ui.empty({ icon: "check-circle", title: t.logs.empty, bare: true }),
    });
  }
  root.get("/_/logs", async (c) => {
    const s = await d.requireSuperadmin(c);
    const only = c.req.query("only") === "errors";
    const tabs = ui.tabs(
      [
        { label: t.logs.all, href: "/_/logs", current: !only },
        { label: t.logs.errors, href: "/_/logs?only=errors", current: only },
      ],
      t.nav.logs,
    );
    return page(c, s, { title: t.nav.logs, description: t.logs.description, width: "full", main: html`${tabs}${logTable(usage.recentRequests(200, only))}` });
  });

  // ---------- Files ----------

  root.get("/_/files", async (c) => {
    const s = await d.requireSuperadmin(c);
    let list: FileEntry[] | null = null;
    let problem = "";
    try {
      list = await d.files.list();
    } catch (err) {
      problem = (err as Error).message;
    }
    const total = list?.reduce((a, f) => a + f.size, 0) ?? 0;
    const table = list
      ? ui.table({
          caption: t.nav.files,
          columns: [{ label: t.files.key, primary: true }, { label: t.files.size, numeric: true }, { label: t.files.modified }, { label: "", actions: true }],
          rows: list.map((f) => [
            html`<span class="font-mono">${f.key}</span>`,
            bytes(f.size, lang()),
            time(f.modified),
            html`<form method="post" action="/_/files/delete"><input type="hidden" name="key" value="${f.key}">${ui.button({ label: t.files.delete, type: "submit", size: "sm", variant: "ghost", icon: "trash", iconOnly: true, confirm: { text: t.files.confirmDelete(f.key), confirmLabel: t.files.delete, danger: true } })}</form>`,
          ]),
          empty: ui.empty({ icon: "file", title: t.files.empty, bare: true }),
        })
      : ui.alert({ tone: "danger", text: problem, role: "alert" });
    const where = d.files.bucket === null ? t.files.onVolume : t.files.inBucket(d.files.bucket);
    const description = list?.length ? `${t.files.count(list.length, bytes(total, lang()))} ${where}` : where;
    return page(c, s, { title: t.nav.files, description, width: "full", main: html`${flash(c)}${table}` });
  });
  const deleteFile = async (actor: CpActor, key: string) => {
    await d.files.delete(key);
    act(actor, "file.delete", key);
  };
  root.post("/_/files/delete", async (c) => {
    const s = await d.requireSuperadmin(c);
    await deleteFile({ email: s.email }, (await form(c)).key ?? "");
    return back(c, "/_/files", { done: "fileDeleted" });
  });

  // ---------- Scheduled jobs ----------

  const cronTone = (status: CronStatus) => (status === "ok" ? "success" : status === "running" ? "accent" : status === "interrupted" ? "warning" : "danger");
  const cronTitle = (title: unknown, name: string): string =>
    typeof title === "string" ? title : title && typeof title === "object" ? ((title as Record<string, string>)[lang()] ?? (title as Record<string, string>).en ?? name) : name;
  const seconds = (ms: number | null) => (ms === null ? "" : ms < 1000 ? `${ms}\u00a0ms` : `${(ms / 1000).toFixed(1)}\u00a0s`);
  const runButton = (name: string) =>
    html`<form method="post" action="/_/cron/${name}/run">${ui.button({ label: t.cron.runNow, type: "submit", size: "sm", icon: "clock", confirm: { text: t.cron.confirmRun(name), confirmLabel: t.cron.runNow } })}</form>`;
  root.get("/_/cron", async (c) => {
    const s = await d.requireSuperadmin(c);
    const jobs = d.cron.jobs();
    // One time zone for every job's times of day: named once in the description, not in each row.
    const zones = new Set(jobs.flatMap((j) => (j.schedule.kind === "at" ? [j.schedule.timeZone] : [])));
    const oneZone = zones.size === 1 ? [...zones][0]! : null;
    const table = ui.table({
      caption: t.nav.cron,
      columns: [{ label: t.cron.job, primary: true }, { label: t.cron.schedule }, { label: t.cron.next }, { label: t.cron.last }, { label: "", actions: true }],
      rows: jobs.map((j) => [
        html`<a href="/_/cron/${j.name}">${cronTitle(j.title, j.name)}</a> <span class="font-mono">${j.name}</span>`,
        html`<span class="kb-nowrap">${describeSchedule(j.schedule, lang(), { zone: oneZone === null })}</span>`,
        j.nextDue === null ? "—" : time(new Date(j.nextDue).toISOString()),
        j.running
          ? ui.badge(t.cron.status.running, "accent")
          : j.last
            ? html`${ui.badge((t.cron.status as Record<string, string>)[j.last.status] ?? j.last.status, cronTone(j.last.status))} ${time(j.last.startedAt)}`
            : t.cron.never,
        runButton(j.name),
      ]),
      empty: ui.empty({ icon: "clock", title: t.cron.empty, bare: true }),
    });
    return page(c, s, { title: t.nav.cron, description: oneZone ? `${t.cron.description} ${t.cron.timeZone(oneZone)}` : t.cron.description, width: "full", main: html`${flash(c)}${table}` });
  });
  root.get("/_/cron/:name", async (c) => {
    const s = await d.requireSuperadmin(c);
    const job = d.cron.jobs().find((j) => j.name === c.req.param("name"));
    if (!job) throw new HTTPException(404, { message: "No such job" });
    const runs = d.cron.history(job.name);
    const facts = ui.dl([
      [t.cron.job, html`<span class="font-mono">${job.name}</span>`],
      [t.cron.schedule, describeSchedule(job.schedule, lang())],
      [t.cron.next, job.nextDue === null ? "—" : time(new Date(job.nextDue).toISOString())],
      [t.cron.limit, t.cron.timeout(job.timeoutSeconds)],
    ]);
    const table = ui.table({
      caption: t.cron.history,
      columns: [{ label: t.cron.started, primary: true }, { label: t.cron.result }, { label: t.cron.duration, numeric: true }, { label: t.cron.error }],
      rows: runs.map((r) => [
        html`${time(r.startedAt)} <span class="text-muted-foreground">${(t.cron.trigger as Record<string, string>)[r.trigger] ?? r.trigger}</span>`,
        ui.badge((t.cron.status as Record<string, string>)[r.status] ?? r.status, cronTone(r.status)),
        seconds(r.durationMs) || "—",
        r.error ? html`<span class="font-mono">${r.error}</span>` : "—",
      ]),
      empty: ui.empty({ icon: "clock", title: t.cron.historyEmpty, bare: true }),
    });
    // The job's name is in the facts, so the header is the title alone and the run button sits level with it.
    return page(c, s, {
      title: cronTitle(job.title, job.name),
      breadcrumbs: [{ label: t.nav.cron, href: "/_/cron" }, { label: job.name }],
      actions: runButton(job.name),
      width: "full",
      main: html`${flash(c)}<div class="kb-settings">${ui.card({ body: facts })}${ui.card({ title: t.cron.history, flush: true, body: table })}</div>`,
    });
  });
  /** Run now: 404 for no such job; false while it runs already (one run at a time). */
  const runCron = (actor: CpActor, name: string): boolean => {
    const started = d.cron.runNow(name);
    if (started === "unknown") throw new HTTPException(404, { message: "No such job" });
    if (started === "running") return false;
    act(actor, "cron.run", name);
    return true;
  };
  root.post("/_/cron/:name/run", async (c) => {
    const s = await d.requireSuperadmin(c);
    const name = c.req.param("name");
    if (!runCron({ email: s.email }, name)) return back(c, `/_/cron/${name}`, { error: "cronRunning" });
    return back(c, `/_/cron/${name}`, { done: "cronStarted" });
  });

  // ---------- Backups and exports ----------

  const allExports = (): DataExport[] => [
    ...d.exports,
    {
      id: "audit",
      label: t.backup.auditLabel,
      description: t.backup.auditText,
      columns: ["at", "pool", "actor", "action", "target", "detail", "via"],
      rows: () => audit.recent(20_000).map((a) => [a.at, a.pool, a.actor, a.action, a.target, a.detail, a.via]),
    },
  ];
  root.get("/_/backup", async (c) => {
    const s = await d.requireSuperadmin(c);
    const ok = isFresh(s);
    const snapshot = ui.card({
      title: t.backup.snapshot,
      description: t.backup.snapshotText,
      // A POST (so only this instance's own page can ask for one); the answer is an attachment, so the page stays.
      form: { method: "post", action: "/_/backup/snapshot" },
      footer: {
        // The database with its write-ahead log, the figure the overview shows.
        text: html`<span class="font-mono">app.db</span> · ${bytes(dbBytes(), lang())}`,
        actions: ui.button({ label: t.backup.download, icon: "download", size: "sm", variant: "primary", type: "submit", disabled: !ok }),
      },
    });
    const exports = allExports().map((e) =>
      ui.card({
        title: textOf(e.label, lang()),
        description: e.description === undefined ? undefined : textOf(e.description, lang()),
        footer: { text: html`<span class="font-mono">${e.id}.csv</span>`, actions: ui.button({ label: t.backup.csv, icon: "download", size: "sm", href: `/_/export/${e.id}.csv`, attrs: { download: true } }) },
      }),
    );
    return page(c, s, {
      title: t.nav.backup,
      // The preview (a browser host) has no platform replicating it: it says so instead.
      description: host().name === "browser" ? notInPreviewTexts(lang(), "replication").text : t.backup.description,
      width: "narrow",
      main: html`${flash(c)}${ok ? "" : reauthCard("/_/backup", t.reauthBackup)}<div class="kb-settings">${snapshot}<section class="kb-settings-group" aria-labelledby="kb-exports-title"><h2 class="kb-section-title" id="kb-exports-title">${t.backup.exports}</h2>${exports}</section></div>`,
    });
  });

  // One snapshot at a time per instance: each is a full copy of the database on the volume until it is sent.
  let snapshotting = false;
  root.post("/_/backup/snapshot", async (c) => {
    const s = await fresh(c, "/_/backup");
    if (s instanceof Response) return s;
    if (snapshotting) d.limits.refuse(60);
    snapshotting = true;
    // VACUUM INTO writes a consistent copy while the app keeps running. The
    // copy then loses what is a live credential rather than data: sessions
    // and pending sign-in links of both pools (with two-step sign-in's
    // challenges and passed marks), agents' access and refresh tokens and
    // client secrets (approvals stay), and the OAuth tokens of any linked
    // account. Password hashes stay (they are the accounts), and so do the
    // superadmins' TOTP secrets and backup codes, which the two-factor plugin
    // keeps encrypted with a key from the auth secret: that is on the volume
    // or in env, never in the database, so in the copy they are unusable.
    // Secrets are not in the database at all (they are env, see secrets.ts).
    try {
      // Written on the volume (in memory in the browser) and streamed from there, never held whole.
      const copy = await host().snapshot(db, d.config.dataDir, (copy) => {
        const has = (table: string) => copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
        // Agents' tokens too (stored hashed, but live): a restored copy makes every agent connect again.
        for (const table of ["session", "verification", SUPERADMIN_TABLES.session, SUPERADMIN_TABLES.verification, SECOND_FACTOR_TABLE, AGENT_TABLES.accessToken, AGENT_TABLES.refreshToken, AGENT_TABLES.clientAssertion]) {
          if (has(table)) copy.exec(`DELETE FROM "${table}"`);
        }
        if (has(AGENT_TABLES.client)) copy.exec(`UPDATE "${AGENT_TABLES.client}" SET "clientSecret" = NULL`);
        for (const table of ["account", SUPERADMIN_TABLES.account]) {
          if (!has(table)) continue;
          const columns = new Set((copy.prepare(`PRAGMA table_info("${table}")`).all() as { name: string }[]).map((r) => r.name));
          const tokens = ["accessToken", "refreshToken", "idToken"].filter((x) => columns.has(x));
          if (tokens.length) copy.exec(`UPDATE "${table}" SET ${tokens.map((x) => `"${x}" = NULL`).join(", ")}`);
        }
        copy.exec("VACUUM");
      });
      void copy.done.finally(() => {
        snapshotting = false;
      });
      sa("superadmin", s.email, "backup.download", null, bytes(copy.size, "en"));
      return new Response(copy.body, {
        status: 200,
        headers: {
          "content-type": "application/vnd.sqlite3",
          "content-length": String(copy.size),
          "content-disposition": `attachment; filename="${site.name.replace(/[^\w.-]+/g, "-")}-${new Date().toISOString().slice(0, 10)}.db"`,
          "cache-control": "no-store",
          "x-content-type-options": "nosniff",
        },
      });
    } catch (err) {
      snapshotting = false;
      throw err;
    }
  });

  const exportOf = (id: string): DataExport => {
    const dataset = allExports().find((e) => e.id === id);
    if (!dataset) throw new HTTPException(404, { message: "No such export" });
    return dataset;
  };
  root.get("/_/export/:file", async (c) => {
    const s = await d.requireSuperadmin(c);
    const id = c.req.param("file").replace(/\.csv$/, "");
    const dataset = exportOf(id);
    // Written to a file in pieces, in one go (no statement stays open across
    // requests), then streamed from it and unlinked as soon as it is open:
    // only a piece of the export is ever in memory, never the whole (in the
    // browser, where there is no volume, it is all in memory).
    const out = await host().spool(d.config.dataDir, "export", csvChunks(dataset.columns, dataset.rows()));
    sa("superadmin", s.email, "data.export", id);
    return new Response(out.body, {
      status: 200,
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-length": String(out.size),
        "content-disposition": `attachment; filename="${id}-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  });

  // ---------- Settings ----------

  root.get("/_/settings", async (c) => {
    const s = await d.requireSuperadmin(c);
    const ok = isFresh(s);
    const settings = ui.card({
      title: t.settings.site,
      description: t.settings.siteText,
      flush: true,
      body: ui.table({
        caption: t.settings.site,
        columns: [{ label: t.settings.name, primary: true }, { label: t.settings.value }, { label: t.settings.source }],
        rows: d.settings().map((x) => [
          html`<span class="font-mono">${x.name}</span>`,
          x.value || html`<span class="text-muted-foreground">${x.unset === "tcpPeer" ? t.settings.tcpPeer : "—"}</span>`,
          html`<span class="text-muted-foreground">${t.settings.sources[x.source]}</span>`,
        ]),
      }),
    });
    // Kotisivukamu Studio's agent, with the platform's key set configured: its access now and the way to change it.
    const pv = d.agents.platform?.view();
    const platformCard = pv
      ? ui.card({
          title: pt.title,
          description: pt.settingsText,
          body: ui.dl([[pt.access, pv.summary]]),
          footer: { actions: ui.button({ label: pt.limit, href: "/_/platform-agent", size: "sm", variant: "secondary", icon: "settings" }) },
          attrs: { "data-kb-platform-agent-settings": "" },
        })
      : "";
    const secrets = d.secretNames();
    const secretCard = ui.card({
      title: t.settings.secrets,
      description: t.settings.secretsText,
      flush: true,
      body: ui.table({
        caption: t.settings.secrets,
        columns: [{ label: t.settings.name, primary: true }, { label: t.settings.envVariable }],
        rows: secrets.map((name) => [html`<span class="font-mono">${name}</span>`, html`<span class="font-mono text-muted-foreground">${secretEnvName(name)}</span>`]),
        empty: ui.empty({ title: t.settings.noSecrets, bare: true }),
      }),
    });
    const members = pool.members();
    // The platform's (named in env) and the last one cannot be removed: no button for them.
    const removable = (m: (typeof members)[number]) => m.source !== "env" && members.length > 1;
    const withTwoFactor = pool.twoFactor.enabledEmails();
    // Another superadmin's two-step sign-in can be turned off here (lost phone and backup codes); one's own on the account page.
    const resetButton = (email: string) =>
      withTwoFactor.has(email) && email !== s.email
        ? html`<form method="post" action="/_/settings/superadmins/two-factor-reset"><input type="hidden" name="email" value="${email}">${ui.button({ label: tf.reset, type: "submit", size: "sm", variant: "ghost", icon: "lock", iconOnly: true, disabled: !ok, confirm: { text: tf.confirmReset(email), confirmLabel: tf.reset, danger: true } })}</form>`
        : "";
    const memberTable = ui.table({
      caption: t.settings.superadmins,
      columns: [{ label: t.users.person, primary: true }, { label: t.users.status }, { label: tf.column }, { label: "", actions: true }],
      rows: members.map((m) => [
        html`<span class="kb-cell-user">${ui.avatar({ name: m.name || m.email, size: "sm" })}<span><span class="kb-cell-title">${m.name || m.email}</span><span class="kb-cell-sub">${m.email}</span></span></span>`,
        m.status === "joined" ? ui.badge(t.users.active, "success") : m.status === "invited" ? ui.badge(t.users.waiting, "warning") : ui.badge(t.users.expired, "danger"),
        withTwoFactor.has(m.email) ? ui.badge(tf.on, "success") : ui.badge(tf.off, "neutral"),
        html`<span class="kb-row-actions">${resetButton(m.email)}${
          m.source === "env"
            ? html`<span class="text-muted-foreground">${t.settings.platform}</span>`
            : !removable(m)
              ? ""
              : html`<form method="post" action="/_/settings/superadmins/remove"><input type="hidden" name="email" value="${m.email}">${ui.button({ label: t.settings.remove, type: "submit", size: "sm", variant: "ghost", icon: "trash", iconOnly: true, disabled: !ok, confirm: { text: t.settings.confirmRemove(m.email), confirmLabel: t.settings.remove, danger: true } })}</form>`
        }</span>`,
      ]),
    });
    const recommend = withTwoFactor.has(s.email)
      ? ""
      : ui.alert({ tone: "warning", icon: "lock", title: tf.title, text: tf.recommend, actions: ui.button({ label: tf.recommendLink, href: "/_/account#two-factor", size: "sm" }) });
    // The add form is its own, after the table (each row's remove and reset are forms of their own: a form inside a form is dropped by the browser); the footer's button submits it.
    const superadmins = ui.card({
      title: t.settings.superadmins,
      description: t.settings.superadminsText,
      body: html`<div class="grid gap-6">${memberTable}<form id="kb-superadmin-add" class="kb-form-grid" method="post" action="/_/settings/superadmins/add">${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "off", required: true, disabled: !ok })}</form></div>`,
      footer: { actions: ui.button({ label: t.settings.add, type: "submit", size: "sm", variant: "primary", icon: "plus", disabled: !ok, attrs: { form: "kb-superadmin-add" } }) },
    });
    const migrations = ui.card({
      title: t.settings.migrations,
      description: t.settings.migrationsText,
      flush: true,
      body: ui.table({
        caption: t.settings.migrations,
        columns: [{ label: t.settings.file, primary: true }, { label: t.settings.applied }],
        rows: listMigrations(db).map((m) => [html`<span class="font-mono">${m.name}</span>`, when(m.applied_at)]),
        empty: ui.empty({ title: t.settings.noMigrations, bare: true }),
      }),
    });
    const servers = d.mailServers.list();
    const ms = t.mailServers;
    const mailServers = servers.length
      ? ui.card({
          title: ms.title,
          description: ms.text,
          flush: true,
          body: ui.table({
            caption: ms.title,
            columns: [{ label: ms.secret, primary: true }, { label: ms.server }, { label: ms.user }, { label: ms.state }, { label: "", actions: true }],
            rows: servers.map((r) => [
              html`<span class="font-mono">${r.secret}</span>`,
              html`<span class="font-mono">${r.host}:${String(r.port)}</span>`,
              html`<span class="font-mono">${r.username}</span>`,
              r.state === "confirmed" ? ui.badge(ms.confirmed(r.by), "success") : ui.badge(ms.waiting, "warning"),
              r.state === "requested"
                ? html`<form method="post" action="/_/settings/mail-server/confirm"><input type="hidden" name="secret" value="${r.secret}"><input type="hidden" name="host" value="${r.host}"><input type="hidden" name="port" value="${String(r.port)}"><input type="hidden" name="username" value="${r.username}">${ui.button({ label: ms.confirm, type: "submit", size: "sm", disabled: !ok, confirm: { text: ms.confirmQuestion(r.secret, `${r.host}:${r.port}`, r.username), confirmLabel: ms.confirm } })}</form>`
                : "",
            ]),
          }),
        })
      : "";
    const mailTest = ui.card({
      title: t.settings.mailTest,
      description: t.settings.mailTestText(s.email),
      form: { method: "post", action: "/_/settings/test-mail" },
      footer: { actions: ui.button({ label: t.settings.sendTest, type: "submit", size: "sm", icon: "mail" }) },
    });
    return page(c, s, {
      title: t.nav.settings,
      description: t.settings.description,
      main: html`${flash(c)}${ok ? "" : reauthCard("/_/settings")}<div class="kb-settings">${recommend}${settings}${platformCard}${secretCard}${superadmins}${mailServers}${migrations}${mailTest}</div>`,
    });
  });

  root.post("/_/settings/superadmins/add", async (c) => {
    const s = await fresh(c, "/_/settings");
    if (s instanceof Response) return s;
    const email = (await form(c)).email;
    d.limits.mail(c, s.email);
    const error = pool.add(s.email, email);
    return back(c, "/_/settings", error ? { error } : { done: "added" });
  });
  root.post("/_/settings/superadmins/remove", async (c) => {
    const s = await fresh(c, "/_/settings");
    if (s instanceof Response) return s;
    const error = pool.remove(s.email, (await form(c)).email);
    return back(c, "/_/settings", error ? { error } : { done: "removed" });
  });
  root.post("/_/settings/superadmins/two-factor-reset", async (c) => {
    const s = await fresh(c, "/_/settings");
    if (s instanceof Response) return s;
    const email = ((await form(c)).email ?? "").trim().toLowerCase();
    if (email === s.email) return back(c, "/_/settings", { error: "twoFactorSelf" });
    if (!pool.member(email)) return back(c, "/_/settings", { error: "notMember" });
    if (!pool.twoFactor.reset(email)) return back(c, "/_/settings", { error: "twoFactorNone" });
    sa("superadmin", s.email, "superadmin.two_factor_reset", email);
    pool.send(email, cpTexts(pool.langOf(email)).mailTwoFactor(site.name, "reset", s.email, pool.doorUrl));
    return back(c, "/_/settings", { done: "twoFactorReset" });
  });
  // A mail secret's server: only the one an app asked for (shown on the page), with a fresh sign-in, audited.
  root.post("/_/settings/mail-server/confirm", async (c) => {
    const s = await fresh(c, "/_/settings");
    if (s instanceof Response) return s;
    const input = await form(c);
    const server = { host: input.host ?? "", port: Number(input.port), username: input.username ?? "" };
    if (!input.secret || !Number.isInteger(server.port) || !d.mailServers.confirm(input.secret, server, s.email)) return back(c, "/_/settings", { error: "mailServer" });
    sa("superadmin", s.email, "mail.server_confirm", input.secret, `${server.host}:${server.port} ${server.username}`);
    return back(c, "/_/settings", { done: "mailServer" });
  });
  /** A test mail to the superadmin themself, never to another address. */
  const testMail = async (c: Context, actor: CpActor): Promise<SendResult> => {
    d.limits.mail(c, actor.email);
    const r = await d.sendEmail({ to: actor.email, ...t.mailTest(site.name) });
    act(actor, "mail.test", null, r.status);
    return r;
  };
  root.post("/_/settings/test-mail", async (c) => {
    const s = await d.requireSuperadmin(c);
    const r = await testMail(c, { email: s.email });
    return back(c, "/_/settings", { done: r.status === "suppressed" ? "mailSuppressed" : r.status === "logged" ? "mailLogged" : "mailQueued" });
  });

  // ---------- The instance, for an agent ----------

  const rolesInfo = () =>
    (d.roles?.definitions() ?? []).map((r) => ({ name: r.name, label: roleText(r.label, lang()), description: roleText(r.description, lang()) || null, crossSite: r.crossSite === true, holders: d.roles!.holders(r.name).length }));
  const exportsInfo = () => allExports().map((e) => ({ id: e.id, label: textOf(e.label, lang()), columns: e.columns }));
  const cronInfo = () =>
    d.cron.jobs().map((j) => ({
      name: j.name,
      schedule: j.schedule,
      timeoutSeconds: j.timeoutSeconds,
      next: j.nextDue === null ? null : new Date(j.nextDue).toISOString(),
      last: j.last && { status: j.last.status, startedAt: j.last.startedAt, durationMs: j.last.durationMs },
    }));
  /** The Settings page as data, for the agents' settings_get: values of settings, NAMES of secrets, the mail servers' state; nothing about the superadmins. */
  const settingsInfo = (): CpSettings => {
    const secrets = d.secretNames();
    return {
      app: { type: d.appType, version: d.version, url: d.config.baseUrl, instanceId: d.config.instanceId || null },
      site: { name: site.name, lang: site.lang, langs: site.langs },
      settings: d.settings(),
      secrets: secrets.map((name) => ({ name, env: secretEnvName(name) })),
      mail: {
        sendApi: Boolean(d.config.mailUrl),
        token: secrets.includes("KAMUBASE_MAIL_TOKEN"),
        servers: d.mailServers.list().map((r) => ({ secret: r.secret, host: r.host, port: r.port, username: r.username, state: r.state, at: r.at, by: r.by })),
      },
      roles: rolesInfo(),
      exports: exportsInfo(),
      cron: cronInfo(),
      migrations: listMigrations(db),
    };
  };
  root.get("/_/api/describe", async (c) => {
    await d.requireSuperadmin(c);
    return c.json({
      principle: "The control plane looks and operates; what the app is lives in its repo (migrations, routes). Change code, not this.",
      instance: { url: d.config.baseUrl, version: d.version, instanceId: d.config.instanceId || null, site: site.name, language: site.lang },
      tables: tables().map((x) => ({
        name: x.name,
        rows: rowCount(x.name),
        editable: x.editable,
        definedIn: definedIn(x.name) || null,
        columns: x.columns.map((col) => ({ ...col, definedIn: definedIn(x.name, col.name) || null })),
        foreignKeys: fks(x.name),
      })),
      hiddenTables: {
        rule: "Tables starting with _ or sqlite_, and the auth tables of both pools, are hidden from the data browser and unreadable from the SQL box.",
        names: (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as { name: string }[]).map((r) => r.name).filter((n) => !tables().some((x) => x.name === n)),
      },
      userPool: d.roles !== null,
      roles: rolesInfo(),
      places: d.places(),
      routes: d.routes(),
      settings: d.settings().map((x) => ({ name: x.name, set: x.value !== "", source: x.source })),
      secrets: d.secretNames(),
      exports: exportsInfo(),
      cron: cronInfo(),
      migrations: listMigrations(db),
    });
  });

  // ---------- The same operations, for the agents' tools ----------

  const toCpUser = (u: UserRow): CpUser => ({
    id: u.id,
    email: u.email,
    name: u.name,
    roles: u.roles ? u.roles.split(" ") : [],
    verified: u.emailVerified === 1,
    created_at: u.createdAt,
    last_sign_in_at: u.last,
    disabled: u.disabled !== null,
  });
  return {
    tables,
    structure(name) {
      const table = tableOf(name);
      const cols = db.prepare(`SELECT name, type, "notnull" AS nn, dflt_value AS def, pk FROM pragma_table_info(?)`).all(name) as { name: string; type: string; nn: number; def: string | null; pk: number }[];
      const indexes = db.prepare(`SELECT name, "unique" AS u FROM pragma_index_list(?)`).all(name) as { name: string; u: number }[];
      return {
        name,
        editable: table.editable,
        definedIn: definedIn(name) || null,
        columns: cols.map((col) => ({ name: col.name, type: col.type, notNull: col.nn === 1, default: col.def, primaryKey: col.pk > 0, definedIn: definedIn(name, col.name) || null })),
        indexes: indexes.map((i) => ({
          name: i.name,
          unique: i.u === 1,
          columns: (db.prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno").all(i.name) as { name: string | null }[]).map((x) => x.name ?? "(expression)"),
        })),
        foreignKeys: fks(name).map((f) => ({ column: f.col, table: f.ref, references: f.refcol ?? "rowid" })),
      };
    },
    sql: querySql,
    insert: insertRow,
    update: updateRow,
    remove: deleteRow,
    users: d.roles
      ? {
          find: (q, role, limit, offset) => {
            const r = searchUsers(q.trim().slice(0, 200), needRoles().isRole(role) ? role : "", limit, offset);
            return { total: r.total, users: r.rows.map(toCpUser) };
          },
          get: (id) => {
            const u = userById(id);
            const { sessions, hasPassword } = userExtras(u.id);
            return { ...toCpUser(u), has_password: hasPassword, sessions };
          },
          grant: (c, actor, email, role) => giveRole(c, needRoles(), actor, email, role),
          revoke: revokeRole,
          invites: () => needRoles().invites(),
          cancelInvite: (actor, email, role) => cancelInvite(needRoles(), actor, email, role),
          change: (actor, userId, change) => toCpUser(changeUser(actor, userId, change)),
        }
      : null,
    overview,
    usage: (days) => usageOf(days),
    logs: (limit, onlyErrors) => usage.recentRequests(limit, onlyErrors),
    files: {
      list: async () => ({ where: d.files.bucket === null ? "volume (files/)" : `bucket ${d.files.bucket}`, files: await d.files.list() }),
      remove: deleteFile,
      async uploadUrl(actor, key, contentType, size, replace) {
        if (!Number.isSafeInteger(size) || size < 1 || size > d.files.maxBytes) throw new HTTPException(400, { message: `size must be 1 to ${d.files.maxBytes} bytes` });
        if (!replace && (await d.files.list()).some((f) => f.key === key)) throw new HTTPException(409, { message: "A file with this key exists; set replace to overwrite it" });
        const expiresIn = FILE_UPLOAD_SECONDS;
        let url: string;
        try {
          url = await d.files.uploadUrl(key, { contentType, contentLength: size, expiresIn });
        } catch (err) {
          if (err instanceof HTTPException) throw err;
          throw new HTTPException(400, { message: (err as Error).message });
        }
        act(actor, "file.upload_url", key, `${size} B ${contentType}`);
        return { url, expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString() };
      },
      maxBytes: d.files.maxBytes,
    },
    cron: {
      jobs: () => d.cron.jobs(),
      history: (name) => {
        if (!d.cron.jobs().some((j) => j.name === name)) throw new HTTPException(404, { message: "No such job" });
        return d.cron.history(name);
      },
      run: (actor, name) => {
        if (!runCron(actor, name)) throw new HTTPException(409, { message: "The job is running already; one run at a time" });
      },
    },
    exports: {
      list: () => allExports().map((e) => ({ id: e.id, label: textOf(e.label, lang()), description: e.description === undefined ? null : textOf(e.description, lang()), columns: e.columns })),
      rows(actor, id, offset, limit) {
        const dataset = exportOf(id);
        const rows: unknown[][] = [];
        let i = 0;
        let more = false;
        // Read only as far as the page needs: a generator over a statement is finished early, never held open.
        for (const row of dataset.rows()) {
          if (i++ < offset) continue;
          if (rows.length === limit) {
            more = true;
            break;
          }
          rows.push(row.map(jsonCell));
        }
        act(actor, "data.export", id, `json ${offset}+${rows.length}`);
        return { columns: dataset.columns, rows, more };
      },
    },
    settings: settingsInfo,
    testMail,
    backup: async () => ({ databaseBytes: dbBytes(), addOn: Boolean(d.config.backup), ...(await d.backupStatus()) }),
  };
}
