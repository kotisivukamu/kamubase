import type { DatabaseSync } from "node:sqlite";
import type { Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { type Content, html } from "./html.ts";
import type { PageOptions } from "./layout.ts";
import type { Audit } from "./audit.ts";
import type { User } from "./pools.ts";
import type { Site, SiteLang } from "./site.ts";
import type { Ui } from "./ui.ts";

// What every app gets for its data, from the library (the CSV exports
// themselves are downloaded in the control plane, /_/backup):
//   GET  /auth-account            the audience member's own account: address, delete the account
//   POST /auth-account/delete     deletes it (the address typed again to confirm), then back to / with ?deleted

/** One of an app's data sets, downloadable by superadmins as CSV in the control plane. */
export interface DataExport {
  /** The file's name (`<id>.csv`) and its path: a slug. */
  id: string;
  label: string;
  description?: string;
  columns: readonly string[];
  /**
   * Read at download time, one array of cells per row in column order. Any
   * iterable: give a generator over a statement's `iterate()` (as the apps
   * do) and a big table never sits in memory whole; it is read to the end
   * in one go.
   */
  rows(): Iterable<readonly unknown[]>;
}

/** A first-run step on the admin home (/admin) and the control plane's overview, shown until every step is done. */
export interface SetupStep {
  label: string;
  text?: string;
  /** Where to do it. */
  href?: string;
  done(): boolean | Promise<boolean>;
  /** Which role-holders see it on /admin. Default all. Superadmins see every step. */
  show?: (user: User) => boolean | Promise<boolean>;
}

export interface UserDeleteHook {
  /** Runs inside the deletion's transaction, before the account rows go. */
  run(user: User, db: DatabaseSync): void;
  /** One sentence on `/auth-account`: what happens to this app's data. */
  note?: string;
}

/**
 * CSV for spreadsheets: a UTF-8 byte order mark (Excel reads the encoding from
 * it), CRLF rows, and any cell starting with = + - @ prefixed with ' so it is
 * never taken for a formula.
 */
export function toCsv(columns: readonly string[], rows: Iterable<readonly unknown[]>): string {
  return [...csvChunks(columns, rows)].join("");
}

/** The same CSV as `toCsv`, in pieces of `rowsPerChunk` rows, so a big export never sits in memory whole. */
export function* csvChunks(columns: readonly string[], rows: Iterable<readonly unknown[]>, rowsPerChunk = 1000): Generator<string> {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return /[",\r\n;]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  let lines = [`\ufeff${columns.map(cell).join(",")}`];
  for (const row of rows) {
    lines.push(row.map(cell).join(","));
    if (lines.length >= rowsPerChunk) {
      yield `${lines.join("\r\n")}\r\n`;
      lines = [];
    }
  }
  if (lines.length) yield `${lines.join("\r\n")}\r\n`;
}

interface Texts {
  account: string;
  accountDescription: string;
  address: string;
  name: string;
  deleteTitle: string;
  deleteText: string;
  deleteConfirmLabel: string;
  deleteConfirmHint: string;
  deleteButton: string;
  deleteQuestion: string;
  deleteMismatch: string;
  back: string;
}

const TEXTS: Record<SiteLang, Texts> = {
  fi: {
    account: "Oma tili",
    accountDescription: "Tilisi tiedot tällä sivustolla.",
    address: "Sähköpostiosoite",
    name: "Nimi",
    deleteTitle: "Poista tili",
    deleteText: "Tili poistetaan pysyvästi, eikä sitä voi palauttaa. Voit myöhemmin luoda uuden tilin samalla osoitteella.",
    deleteConfirmLabel: "Kirjoita sähköpostiosoitteesi vahvistukseksi",
    deleteConfirmHint: "Näin tili ei poistu vahingossa.",
    deleteButton: "Poista tili pysyvästi",
    deleteQuestion: "Poistetaanko tilisi pysyvästi?",
    deleteMismatch: "Osoite ei vastaa tilisi osoitetta. Tiliä ei poistettu.",
    back: "Takaisin etusivulle",
  },
  en: {
    account: "Your account",
    accountDescription: "Your account on this site.",
    address: "Email address",
    name: "Name",
    deleteTitle: "Delete account",
    deleteText: "The account is deleted for good and cannot be restored. You can make a new account with the same address later.",
    deleteConfirmLabel: "Type your email address to confirm",
    deleteConfirmHint: "So the account is never deleted by accident.",
    deleteButton: "Delete account for good",
    deleteQuestion: "Delete your account for good?",
    deleteMismatch: "That is not your account's address. Nothing was deleted.",
    back: "Back to the front page",
  },
  sv: {
    account: "Ditt konto",
    accountDescription: "Ditt konto på den här webbplatsen.",
    address: "E-postadress",
    name: "Namn",
    deleteTitle: "Ta bort kontot",
    deleteText: "Kontot tas bort permanent och kan inte återställas. Du kan senare skapa ett nytt konto med samma adress.",
    deleteConfirmLabel: "Skriv din e-postadress för att bekräfta",
    deleteConfirmHint: "Så att kontot aldrig tas bort av misstag.",
    deleteButton: "Ta bort kontot permanent",
    deleteQuestion: "Ta bort ditt konto permanent?",
    deleteMismatch: "Adressen stämmer inte med kontots. Inget togs bort.",
    back: "Tillbaka till startsidan",
  },
};

export const dataTexts = (lang: SiteLang): Texts => TEXTS[lang];

interface Deps {
  db: DatabaseSync;
  site: Site;
  ui: Ui;
  audit: Audit;
  userDeleteHooks: UserDeleteHook[];
  userPool: boolean;
  https: boolean;
  renderPage(c: Context, page: PageOptions): Response;
  getUser(c: Context): Promise<User | null>;
  /** More cards on the account page, after the account's own (the agents). */
  accountCards?(c: Context, user: User): Content[];
}

export function mountDataPages(root: Hono, d: Deps): void {
  const { ui, site, db } = d;
  const t = TEXTS[site.lang];
  if (!d.userPool) return;

  // ---------- The audience's own account ----------

  root.get("/auth-account", async (c) => {
    const user = await d.getUser(c);
    if (!user) return c.redirect("/", 303);
    const error = c.req.query("error") === "confirm" ? ui.alert({ tone: "danger", text: t.deleteMismatch, role: "alert" }) : "";
    const notes = d.userDeleteHooks.map((h) => h.note).filter((n): n is string => Boolean(n));
    const account = ui.card({
      title: t.account,
      body: ui.dl([
        [t.address, user.email],
        [t.name, user.name],
      ]),
      footer: { actions: ui.button({ label: t.back, href: "/", size: "sm", variant: "ghost", icon: "chevron-left" }) },
    });
    const remove = ui.card({
      tone: "danger",
      title: t.deleteTitle,
      description: t.deleteText,
      form: { method: "post", action: "/auth-account/delete", "data-kb-confirm": t.deleteQuestion, "data-kb-confirm-danger": "", "data-kb-confirm-label": t.deleteButton },
      body: html`${notes.length ? html`<ul class="kb-notes">${notes.map((n) => html`<li>${n}</li>`)}</ul>` : ""}${ui.input({
        label: t.deleteConfirmLabel,
        name: "email",
        type: "email",
        autocomplete: "off",
        required: true,
        hint: t.deleteConfirmHint,
      })}`,
      footer: { actions: ui.button({ label: t.deleteButton, type: "submit", variant: "danger", icon: "trash" }) },
    });
    return d.renderPage(c, { title: `${t.account} · ${site.name}`, noindex: true, main: html`<div class="kb-settings kb-account-page">${error}${account}${d.accountCards?.(c, user) ?? ""}${remove}</div>` });
  });

  root.post("/auth-account/delete", async (c) => {
    const user = await d.getUser(c);
    if (!user) throw new HTTPException(401, { message: "Sign in required" });
    const json = (c.req.header("content-type") ?? "").includes("application/json");
    const input: Record<string, unknown> = json ? ((await c.req.json().catch(() => null)) ?? {}) : await c.req.parseBody().catch(() => ({}));
    const typed = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
    if (typed !== user.email.toLowerCase()) {
      if (json) return c.json({ error: "email does not match the account" }, 400);
      return c.redirect("/auth-account?error=confirm", 303);
    }
    deleteUser(db, user, d.userDeleteHooks);
    // Not the person's address: the account id only. Their own act, so the actor is "self".
    d.audit.record("users", "self", "user.self_delete", user.id, null);
    const prefix = d.https ? "__Host-kamubase." : "better-auth.";
    const attrs = d.https ? "; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Lax" : "; Path=/; Max-Age=0; HttpOnly; SameSite=Lax";
    const headers = new Headers({ "cache-control": "no-store" });
    for (const name of ["session_token", "session_data", "dont_remember"]) headers.append("set-cookie", `${prefix}${name}=${attrs}`);
    if (json) {
      headers.set("content-type", "application/json");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }
    headers.set("location", "/?deleted");
    return new Response(null, { status: 303, headers });
  });
}

/** Deletes an audience account and everything the apps hooked in, in one transaction. */
export function deleteUser(db: DatabaseSync, user: User, hooks: readonly UserDeleteHook[]): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const hook of hooks) hook.run(user, db);
    db.prepare("DELETE FROM session WHERE userId = ?").run(user.id);
    db.prepare("DELETE FROM account WHERE userId = ?").run(user.id);
    db.prepare("DELETE FROM _kamubase_roles WHERE user_id = ?").run(user.id);
    db.prepare("DELETE FROM user WHERE id = ?").run(user.id);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}
