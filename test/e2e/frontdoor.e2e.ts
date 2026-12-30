// Drives the front door at /, the control plane at /_/ and kamutalk's
// moderator pages in a real Chromium: the superadmin signs in at /_/ by
// emailed link and invites a moderator by address; the moderator signs in on
// the normal sign-in and works in the admin area and in the widget on a site
// page; the superadmin walks every section of the control plane.
// Then every page of the design system's style guide, with its dialogs,
// menus, confirm and toast.
// Fails on any console error, page error or CSP violation. Screenshots of
// every view at desktop and phone width, light and dark, go to
// $KAMUBASE_E2E_SHOTS (default <tmp>/kamubase-e2e).
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { createTalk, type Talk } from "../blueprint-apps.ts";

const shots = process.env.KAMUBASE_E2E_SHOTS || join(tmpdir(), "kamubase-e2e");
mkdirSync(shots, { recursive: true });
const OWNER = "omistaja@example.fi";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

let app: Talk;
let base: string;
let browser: Browser;
let dataDir: string;
const mail: { to: string; subject: string; text: string }[] = [];
const problems: string[] = [];

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "kamubase-e2e-"));
  app = await createTalk({
    config: {
      dataDir,
      port,
      baseUrl: base,
      authSecret: "",
      trustedOrigins: ["https://example.com"],
      instanceId: "",
      ownerEmails: [OWNER],
      // The tests below sign the owner in by mail many times within minutes.
      limits: { "control panel link": { max: 100 }, "control panel link request": { max: 100 } },
    },
    env: {
      KAMUBASE_SITE_NAME: "Kylätalon blogin kommentit",
      KAMUBASE_SITE_INTRO: "Täällä hoidetaan example.com-blogin kommentit. Kirjoittajat kirjautuvat blogissa, ylläpito täällä.",
    },
    sendEmail: async (m) => void mail.push(m),
  });
  // A stand-in for a page on the customer's site with the widget on it.
  app.routes.get("/blogi/:slug{eka|toka}", (c) =>
    c.html(
      '<!doctype html><html lang="fi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Blogi</title></head>' +
        '<body><main><h1>Ensimmäinen kirjoitus</h1><p>Tekstiä.</p><div id="kamutalk"></div></main><script src="/embed.js" defer></script></body></html>',
      200,
      { "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'" },
    ),
  );
  // A scheduled job for the Schedules page (first due at the next full hour).
  app.cron({ name: "tidy", title: { fi: "Siivous", en: "Tidy" }, schedule: { every: "1h" }, handler: () => {} });
  app.listen();
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  app?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function newContext(options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  // Finnish unless a test asks for another: the instance speaks fi and en, and Chromium would ask for English.
  const context = await browser.newContext({ baseURL: base, locale: "fi-FI", ...options });
  await context.exposeFunction("__cspViolation", (text: string) => problems.push(`CSP: ${text}`));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as unknown as { __cspViolation(t: string): void }).__cspViolation(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  context.on("page", (page: Page) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console: ${msg.text()} (${page.url()})`);
    });
    // A view transition the browser gave up (a resize mid-navigation) is not a fault of the page.
    page.on("pageerror", (err) => {
      if (/Transition was (aborted|skipped)/.test(err.message)) return;
      problems.push(`pageerror: ${err.message} (${page.url()})`);
    });
  });
  return context;
}

const VIEWS = [
  { name: "desktop", viewport: { width: 1280, height: 860 } },
  { name: "phone", viewport: { width: 390, height: 844 } },
] as const;

/** Screenshots of the page as it is now, at both widths, light and dark. */
async function shoot(page: Page, name: string) {
  // From the top: a sticky top bar is drawn where the page was scrolled to.
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const view of VIEWS) {
      await page.setViewportSize(view.viewport);
      // Animations off: a colour-scheme switch would catch transitions half-way.
      await page.screenshot({ path: join(shots, `${name}-${view.name}-${scheme}.png`), fullPage: true, animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(VIEWS[0].viewport);
}

const linkFor = (email: string, path: string) => {
  const m = [...mail].reverse().find((x) => x.to === email && x.text.includes(path));
  assert.ok(m, `a ${path} link for ${email}`);
  return /^(http:\/\/\S+)$/m.exec(m.text)![1]!;
};

test("the control plane: every section in a real browser", { timeout: 180_000 }, async () => {
  // ---------- The superadmin goes to the control panel at /_/, a door of its own (the front door does not link there) ----------
  const owner = await newContext();
  const page = await owner.newPage();
  await page.goto("/");
  assert.equal(await page.title(), "Kylätalon blogin kommentit");
  assert.equal(await page.getByRole("link", { name: "Hallintapaneeli" }).count(), 0);
  await shoot(page, "talk-door-signed-out");
  await page.goto("/_/");
  await page.getByRole("heading", { level: 1, name: "Hallintapaneeli" }).waitFor();
  await shoot(page, "cp-sign-in");
  await page.getByLabel("Sähköpostiosoite").first().fill(OWNER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  const link = linkFor(OWNER, "/_/auth/magic-link/verify");
  await page.goto(link);
  await page.waitForURL(`${base}/_/`);
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();
  await page.getByText("Aloita näistä").waitFor();
  await shoot(page, "cp-overview");

  // ---------- Users and roles: a moderator by address ----------
  await page.locator(".kb-sidebar").getByRole("link", { name: "Käyttäjät ja roolit" }).click();
  await page.waitForURL(`${base}/_/users`);
  await page.getByLabel("Sähköpostiosoite").fill("moderaattori@example.fi");
  await page.getByRole("button", { name: "Kutsu", exact: true }).click();
  await page.getByText("Kutsu on lähetetty.").waitFor();
  await page.getByRole("heading", { name: "Odottavat kutsut" }).waitFor();
  await shoot(page, "cp-users");

  // ---------- A moderator, via the normal sign-in ----------
  const mod = await newContext();
  const mp = await mod.newPage();
  await mp.goto("/admin");
  await mp.waitForURL(`${base}/sign-in?next=%2Fadmin`);
  await mp.getByLabel("Sähköpostiosoite").first().fill("moderaattori@example.fi");
  await mp.getByRole("button", { name: "Jatka" }).click();
  await mp.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await mp.goto(linkFor("moderaattori@example.fi", "/auth/magic-link/verify"));
  await mp.waitForURL(`${base}/admin`);
  await mp.getByText("Kirjautuneena moderaattori@example.fi").waitFor();
  await mp.locator(".kb-account .badge", { hasText: "Moderaattori" }).waitFor();
  assert.equal(await mp.getByRole("link", { name: "Moderointi" }).count(), 2);
  await mp.getByText("Aloita näistä").waitFor();
  await shoot(mp, "moderator-home");
  // The first visit to the door after the first sign-in: the terms, once.
  await mp.goto("/");
  await mp.getByRole("heading", { name: "Vielä yksi asia" }).waitFor();
  await shoot(mp, "door-terms");
  await mp.getByLabel("Hyväksyn käyttöehdot.").check();
  await mp.getByRole("button", { name: "Hyväksy ja jatka" }).click();
  await mp.getByRole("link", { name: "Siirry ylläpitoon" }).waitFor();
  await shoot(mp, "moderator-door");

  // ---------- A commenter on the site ----------
  const reader = await newContext();
  const rp = await reader.newPage();
  await rp.goto("/blogi/eka");
  await rp.getByText("Kommentointi vaatii kirjautumisen.").waitFor();
  await rp.getByRole("button", { name: "Minulla ei ole tunnusta" }).click();
  await rp.getByLabel("Nimi").fill("Anna");
  await rp.getByLabel("Sähköposti").fill("anna@example.fi");
  await rp.getByLabel("Salasana (vähintään 8 merkkiä)").fill("annan salasana");
  await rp.getByRole("button", { name: "Luo tunnus" }).click();
  await rp.getByLabel("Kirjoita kommentti").fill("Hyvä kirjoitus, kiitos.");
  await rp.getByRole("button", { name: "Lähetä" }).click();
  await rp.getByText("Kommentti näkyy, kun ylläpitäjä on hyväksynyt sen.").waitFor();
  await rp.getByLabel("Kirjoita kommentti").fill("Lisää aiheesta: https://example.org/juttu");
  await rp.getByRole("button", { name: "Lähetä" }).click();
  await rp.getByText("Linkin sisältävä kommentti näkyy, kun ylläpitäjä on hyväksynyt sen.").waitFor();
  await shoot(rp, "talk-widget-signed-in");
  await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(mail.filter((m) => /odottaa hyväksyntää/.test(m.subject)).map((m) => m.to), ["moderaattori@example.fi"]);
  await rp.goto("/");
  await rp.getByLabel("Hyväksyn käyttöehdot.").check();
  await rp.getByRole("button", { name: "Hyväksy ja jatka" }).click();
  await rp.locator(".kb-profile").getByRole("link", { name: "Oma tili" }).waitFor();
  await shoot(rp, "talk-door-signed-in");
  // No role: the admin area says so.
  await rp.goto("/admin/comments");
  await rp.getByText("Ei ylläpito-oikeutta").waitFor();
  // That 403 is the page working; the browser logs it as a failed load.
  const expected403 = problems.findIndex((p) => /status of 403 .*\/admin\/comments\)$/.test(p));
  if (expected403 >= 0) problems.splice(expected403, 1);
  await reader.close();

  // ---------- The moderator in place, in the widget on the site page ----------
  await mp.goto("/blogi/eka");
  await mp.getByText("Moderoit: odottavat ja piilotetut näkyvät vain sinulle.").waitFor();
  await mp.getByText("Hyvä kirjoitus, kiitos.").waitFor();
  await shoot(mp, "moderator-widget");
  await mp.locator(".kt-comment", { hasText: "Hyvä kirjoitus" }).getByRole("button", { name: "Hyväksy" }).click();
  await mp.locator(".kt-comment", { hasText: "Hyvä kirjoitus" }).getByText("Odottaa hyväksyntää").waitFor({ state: "detached" });
  // ---------- ... and on the moderation page ----------
  await mp.goto("/admin/comments");
  await mp.getByRole("heading", { level: 1, name: "Moderointi" }).waitFor();
  await mp.getByText("sisältää linkin").waitFor();
  await shoot(mp, "moderator-queue");
  await mp.getByRole("row", { name: /example\.org/ }).getByRole("button", { name: "Piilota" }).click();
  await mp.getByText("Ei hyväksyttävää.").waitFor();
  // The control panel is not the moderator's.
  await mp.goto("/_/users");
  await mp.waitForURL(`${base}/_/?next=%2F_%2Fusers`);
  await mp.getByRole("heading", { level: 1, name: "Hallintapaneeli" }).waitFor();
  await mod.close();

  // ---------- Data: tables, rows, a row, structure, a new row ----------
  await page.locator(".kb-sidebar").getByRole("link", { name: "Tietokanta" }).click();
  await page.waitForURL(`${base}/_/data`);
  await page.getByRole("link", { name: "comments", exact: true }).waitFor();
  await shoot(page, "cp-data");
  await page.getByRole("link", { name: "comments", exact: true }).click();
  await page.waitForURL(`${base}/_/data/comments`);
  await page.getByText("Hyvä kirjoitus, kiitos.").waitFor();
  await shoot(page, "cp-data-rows");
  await page.getByRole("link", { name: "Rakenne" }).click();
  await page.getByText("001_comments.sql").first().waitFor();
  await shoot(page, "cp-data-structure");
  await page.goto("/_/data/comments/row/1");
  // The save bar floats only while something differs from what was loaded.
  const bar = page.locator(".kb-savebar");
  assert.equal(await bar.getAttribute("data-dirty"), null);
  const body = page.getByLabel("body");
  await body.fill("Hyvä kirjoitus, kiitos!");
  await page.waitForFunction(() => document.querySelector(".kb-savebar")?.hasAttribute("data-dirty"));
  await shoot(page, "cp-data-row-dirty");
  await body.fill("Hyvä kirjoitus, kiitos.");
  await page.waitForFunction(() => !document.querySelector(".kb-savebar")?.hasAttribute("data-dirty"));
  await body.fill("Hyvä kirjoitus, kiitos!");
  await page.getByRole("button", { name: "Tallenna" }).click();
  await page.getByText("Tallennettu.").waitFor();
  await shoot(page, "cp-data-row");
  await page.getByRole("button", { name: "Poista rivi" }).click();
  await page.getByRole("alertdialog").getByText("Poistetaanko taulun comments rivi 1 pysyvästi?").waitFor();
  await shoot(page, "cp-data-row-confirm");
  await page.getByRole("alertdialog").getByRole("button", { name: "Peruuta" }).click();

  // ---------- SQL: a read, a refused write ----------
  await page.locator(".kb-sidebar").getByRole("link", { name: "SQL" }).click();
  await page.waitForURL(`${base}/_/sql`);
  await page.getByLabel("Kysely").fill("SELECT page, status, count(*) AS n FROM comments GROUP BY page, status");
  await page.getByRole("button", { name: "Suorita" }).click();
  await page.getByText(/2 riviä, \d+ ms/).waitFor();
  await shoot(page, "cp-sql");
  // The editor: a table name completes with Tab, Ctrl+Enter runs.
  await page.getByLabel("Kysely").fill("");
  await page.getByLabel("Kysely").pressSequentially("SELECT count(*) FROM comm");
  await page.getByRole("option", { name: /comments/ }).waitFor();
  await page.keyboard.press("Tab");
  assert.equal(await page.getByLabel("Kysely").inputValue(), "SELECT count(*) FROM comments");
  await page.keyboard.press("Control+Enter");
  await page.getByText(/1 riviä, \d+ ms/).waitFor();
  // The tables sidebar: a table's name runs it, the search filters tables and columns, a column goes in at the cursor.
  const tablesNav = page.getByRole("complementary", { name: "Taulut" });
  assert.equal(await tablesNav.locator('[data-kb-sql-table="comments"] .kb-sql-count').getAttribute("title"), "9 saraketta");
  await tablesNav.getByRole("button", { name: "comments", exact: true }).click();
  await page.getByText(/\d+ riviä, \d+ ms/).waitFor();
  assert.equal(await page.getByLabel("Kysely").inputValue(), "SELECT * FROM comments LIMIT 100");
  await page.getByRole("region", { name: "Tulos" }).getByRole("columnheader", { name: "held_reason" }).waitFor();
  const filter = tablesNav.getByRole("searchbox", { name: "Hae tauluja ja sarakkeita" });
  await filter.fill("held_re");
  await tablesNav.getByRole("button", { name: /^held_reason/ }).waitFor();
  assert.equal(await tablesNav.locator("[data-kb-sql-table]:visible").count(), 1);
  assert.equal(await tablesNav.locator("[data-kb-sql-col]:visible").count(), 1);
  await filter.fill("ei-tällaista");
  await tablesNav.getByText("Ei osumia.").waitFor();
  await filter.fill("");
  assert.equal(await tablesNav.locator("[data-kb-sql-col]:visible").count(), 0);
  await tablesNav.getByRole("button", { name: "Taulun comments sarakkeet" }).click();
  await page.getByLabel("Kysely").fill("SELECT ");
  await tablesNav.getByRole("button", { name: /^status/ }).click();
  assert.equal(await page.getByLabel("Kysely").inputValue(), "SELECT status");
  // An error is one line, and SQLite's token is selected in the editor.
  await page.getByLabel("Kysely").fill("SELEC * FROM comments");
  await page.getByRole("button", { name: "Suorita" }).click();
  await page.getByRole("alert").filter({ hasText: 'Kysely epäonnistui: near "SELEC": syntax error' }).waitFor();
  assert.equal(await page.getByRole("alert").locator("[data-title]").count(), 0);
  assert.equal(await page.getByLabel("Kysely").evaluate((el: HTMLTextAreaElement) => el.value.slice(el.selectionStart, el.selectionEnd)), "SELEC");
  await page.getByLabel("Kysely").fill("SELECT actor FROM _kamubase_audit");
  await page.getByRole("button", { name: "Suorita" }).click();
  await page.getByRole("alert").filter({ hasText: "Kysely epäonnistui: access to _kamubase_audit.actor is prohibited" }).waitFor();
  await shoot(page, "cp-sql-refused");
  // On a phone the tables are a button and a sheet, by keyboard too; nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await tablesNav.isVisible(), false);
  const openTables = page.getByRole("button", { name: "Taulut" });
  await openTables.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Taulut" });
  await sheet.waitFor();
  assert.equal(await sheet.getByRole("searchbox").evaluate((el) => el === document.activeElement), true);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll at 390px");
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  assert.equal(await openTables.evaluate((el) => el === document.activeElement), true);
  // A table chosen in the sheet runs and closes it.
  await openTables.click();
  await sheet.getByRole("button", { name: "comments", exact: true }).click();
  await sheet.waitFor({ state: "hidden" });
  await page.getByText(/\d+ riviä, \d+ ms/).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, "no sideways scroll at 390px with a wide result");
  await page.setViewportSize(VIEWS[0].viewport);
  await tablesNav.getByRole("button", { name: "comments", exact: true }).waitFor();

  // ---------- Audit, usage, logs, files, backups, settings, account ----------
  for (const [nav, path, heading, shot] of [
    ["Tapahtumaloki", "/_/audit", "Tapahtumaloki", "cp-audit"],
    ["Käyttö", "/_/usage", "Käyttö", "cp-usage"],
    ["Lokit", "/_/logs", "Lokit", "cp-logs"],
    ["Tiedostot", "/_/files", "Tiedostot", "cp-files"],
    ["Ajastukset", "/_/cron", "Ajastukset", "cp-cron"],
    ["Varmuuskopiot", "/_/backup", "Varmuuskopiot", "cp-backup"],
    ["Asetukset", "/_/settings", "Asetukset", "cp-settings"],
  ] as const) {
    await page.locator(".kb-sidebar").getByRole("link", { name: nav }).click();
    await page.waitForURL(`${base}${path}`);
    await page.getByRole("heading", { level: 1, name: heading }).waitFor();
    await shoot(page, shot);
  }
  await page.locator("tr", { hasText: "KAMUBASE_SITE_NAME" }).first().getByText("Ympäristömuuttuja").waitFor();
  // A scheduled job: its page, run now (confirmed), its result in the history.
  await page.locator(".kb-sidebar").getByRole("link", { name: "Ajastukset" }).click();
  await page.waitForURL(`${base}/_/cron`);
  await page.getByText("Tunnin välein").waitFor();
  await page.getByRole("link", { name: "Siivous" }).click();
  await page.waitForURL(`${base}/_/cron/tidy`);
  await page.getByRole("button", { name: "Aja nyt" }).click();
  await page.getByRole("alertdialog").getByText("Ajetaanko tidy nyt?", { exact: false }).waitFor();
  await page.getByRole("alertdialog").getByRole("button", { name: "Aja nyt" }).click();
  await page.waitForURL(`${base}/_/cron/tidy?done=cronStarted`);
  await page.getByText("Työ on käynnissä.", { exact: false }).waitFor();
  await page.reload();
  await page.locator(".kb-table").getByText("Valmis").waitFor();
  await shoot(page, "cp-cron-job");
  await page.locator(".kb-user-menu > button").click();
  await page.getByRole("menuitem", { name: "Pääkäyttäjätunnuksesi" }).click();
  await page.waitForURL(`${base}/_/account`);
  await page.getByLabel("Uusi salasana").fill("omistajan salasana");
  await page.getByRole("button", { name: "Aseta salasana" }).click();
  await page.getByText("Salasana on asetettu.").waitFor();
  await shoot(page, "cp-account");
  // The agent's description, one call.
  const described = await page.evaluate(async () => (await fetch("/_/api/describe")).json());
  assert.ok((described as { tables: { name: string }[] }).tables.some((t) => t.name === "comments"));

  // ---------- Signed out, back with the password ----------
  await page.locator(".kb-user-menu > button").click();
  await shoot(page, "cp-user-menu");
  await page.getByRole("menuitem", { name: "Kirjaudu ulos" }).click();
  await page.waitForURL(`${base}/_/`);
  await page.getByRole("tab", { name: "Salasana" }).click();
  const pw = page.locator("form[data-kb=password]");
  await pw.getByLabel("Sähköpostiosoite").fill(OWNER);
  await pw.getByLabel("Salasana").fill("omistajan salasana");
  await pw.getByRole("button", { name: "Kirjaudu" }).click();
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();
  assert.match(mail.at(-1)!.subject, /Uusi kirjautuminen hallintapaneeliin/);

  // A used link lands on the door with a notice.
  const anon = await newContext();
  const ap = await anon.newPage();
  await ap.goto(link);
  await ap.getByText("Kirjautumislinkki ei ole voimassa.").waitFor();
  assert.equal(new URL(ap.url()).search, "", "the error query is dropped from the address");
  await shoot(ap, "cp-link-invalid");
  await ap.goto("/blogi/eka");
  await ap.getByText("Hyvä kirjoitus, kiitos!").waitFor();
  await shoot(ap, "talk-widget-signed-out");

  await owner.close();
  await anon.close();
  assert.deepEqual(problems, []);
});

// A TOTP code (RFC 6238) for a base32 key, as an authenticator app makes it; each used once (the library refuses a replay).
const usedCodes = new Set<string>();
function appCode(key: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of key.replace(/\s+/g, "")) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  for (const step of [0, 1, -1]) {
    const counter = Buffer.alloc(8);
    counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + step));
    const h = createHmac("sha1", Buffer.from(bytes)).update(counter).digest();
    const o = h[h.length - 1]! & 15;
    const code = String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
    if (!usedCodes.has(code)) {
      usedCodes.add(code);
      return code;
    }
  }
  throw new Error("no unused code");
}

test("two-step sign-in: turned on with the QR code and a code, then asked for after a link and after a password", { timeout: 90_000 }, async () => {
  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/_/");
  await page.getByLabel("Sähköpostiosoite").first().fill(OWNER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await page.goto(linkFor(OWNER, "/_/auth/magic-link/verify"));
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();
  // The settings recommend it; the account page turns it on.
  await page.goto("/_/settings");
  await page.getByText("Suosittelemme kaksivaiheista kirjautumista").waitFor();
  await page.getByRole("link", { name: "Oma tunnus" }).click();
  await page.waitForURL(`${base}/_/account#two-factor`);
  await page.getByRole("heading", { level: 1, name: "Pääkäyttäjätunnuksesi" }).waitFor();
  await page.getByText("Suosittelemme ottamaan sen käyttöön").waitFor();
  await shoot(page, "cp-account-two-factor-off");
  // The owner set a password in the control plane test above, so the plugin asks for it.
  await page.locator("#two-factor").getByLabel("Salasanasi").fill("omistajan salasana");
  await page.getByRole("button", { name: "Ota käyttöön" }).click();
  await page.getByRole("heading", { level: 1, name: "Kaksivaiheisen kirjautumisen käyttöönotto" }).waitFor();
  await page.getByRole("img", { name: "QR-koodi todennussovellukselle" }).waitFor();
  await shoot(page, "cp-two-factor-setup");
  const key = (await page.locator(".kb-tf-setup .kb-code").first().textContent())!.trim();
  assert.match(key, /^[A-Z2-7 ]+$/);
  await page.getByLabel("Koodi", { exact: true }).fill(appCode(key));
  await page.getByRole("button", { name: "Vahvista ja ota käyttöön" }).click();
  await page.getByRole("heading", { level: 1, name: "Tallenna varakoodit" }).waitFor();
  const codes = (await page.locator(".kb-code").first().textContent())!.trim().split("\n");
  assert.equal(codes.length, 10);
  await shoot(page, "cp-two-factor-codes");
  await page.getByRole("link", { name: "Olen tallentanut ne" }).click();
  await page.getByText("Kaksivaiheinen kirjautuminen on käytössä.").waitFor();
  await page.getByText("Varakoodeja jäljellä: 10.").waitFor();

  // Signed out; back by link: the step page before anything else.
  await page.locator(".kb-user-menu > button").click();
  await page.getByRole("menuitem", { name: "Kirjaudu ulos" }).click();
  await page.waitForURL(`${base}/_/`);
  await page.getByLabel("Sähköpostiosoite").first().fill(OWNER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await page.goto(linkFor(OWNER, "/_/auth/magic-link/verify"));
  await page.waitForURL(`${base}/_/two-factor?next=%2F_%2F`);
  await page.getByRole("heading", { level: 1, name: "Kaksivaiheinen kirjautuminen" }).waitFor();
  await shoot(page, "cp-two-factor-step");
  await page.getByLabel("Koodi", { exact: true }).fill("000000" === appCode(key) ? "111111" : "000000");
  await page.getByRole("button", { name: "Jatka" }).first().click();
  await page.getByText("Koodi ei ole oikein.").waitFor();
  await page.getByLabel("Koodi", { exact: true }).fill(appCode(key));
  await page.getByRole("button", { name: "Jatka" }).first().click();
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();

  // Signed out; back with the password: the same step, here with a backup code.
  await page.locator(".kb-user-menu > button").click();
  await page.getByRole("menuitem", { name: "Kirjaudu ulos" }).click();
  await page.waitForURL(`${base}/_/`);
  await page.getByRole("tab", { name: "Salasana" }).click();
  const pw = page.locator("form[data-kb=password]");
  await pw.getByLabel("Sähköpostiosoite").fill(OWNER);
  await pw.getByLabel("Salasana").fill("omistajan salasana");
  await pw.getByRole("button", { name: "Kirjaudu" }).click();
  await page.waitForURL(`${base}/_/two-factor?next=%2F_%2F`);
  await page.getByText("Käytä varakoodia").click();
  await page.getByLabel("Varakoodi").fill(codes[0]!);
  await page.getByRole("button", { name: "Jatka" }).last().click();
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();

  // Off again (this sign-in is fresh), so the tests after this one see the plain sign-in.
  await page.goto("/_/account");
  await page.getByText("Varakoodeja jäljellä: 9.").waitFor();
  await shoot(page, "cp-account-two-factor-on");
  await page.locator("form[action='/_/account/two-factor/disable']").getByLabel("Salasanasi").fill("omistajan salasana");
  await page.locator("form[action='/_/account/two-factor/disable']").getByRole("button", { name: "Poista käytöstä" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Poista käytöstä" }).click();
  await page.getByText("Kaksivaiheinen kirjautuminen on poistettu käytöstä.").waitFor();
  await context.close();
  assert.deepEqual(problems, []);
});

test("the control panel's door: two tabs by keyboard, the code step (paste, reload, back and forward, a new code), one request at a time", { timeout: 120_000 }, async () => {
  const context = await newContext();
  const page = await context.newPage();
  const codeOf = () => /^ {4}(\d{6})$/m.exec([...mail].reverse().find((m) => m.to === OWNER && /kirjautumiskoodi/.test(m.subject))!.text)![1]!;
  const noSideways = async () => {
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no sideways scroll at ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 860 });
  };
  await page.goto("/_/");
  await page.getByRole("heading", { level: 1, name: "Hallintapaneeli" }).waitFor();
  assert.equal(await page.locator("body.kb-panel").count(), 1);
  const linkTab = page.getByRole("tab", { name: "Linkki tai koodi" });
  const pwTab = page.getByRole("tab", { name: "Salasana" });
  assert.equal(await linkTab.getAttribute("aria-selected"), "true");
  await noSideways();
  await shoot(page, "cp-login-link");

  // The tabs by keyboard, at both widths: arrows, Home and End move the selection and the panel.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 860 });
    await linkTab.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await pwTab.getAttribute("aria-selected"), "true");
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Salasana");
    assert.equal(await page.locator("#kb-cp-panel-2").isVisible(), true);
    assert.equal(await page.locator("#kb-cp-panel-1").isVisible(), false);
    await page.keyboard.press("Home");
    assert.equal(await linkTab.getAttribute("aria-selected"), "true");
    await page.keyboard.press("End");
    assert.equal(await pwTab.getAttribute("aria-selected"), "true");
    await page.keyboard.press("ArrowLeft");
    assert.equal(await linkTab.getAttribute("aria-selected"), "true");
    assert.equal(await page.locator("#kb-cp-panel-1").isVisible(), true);
  }
  await page.setViewportSize({ width: 1280, height: 860 });
  // An address typed in one tab is there in the other.
  await page.locator("#kb-cp-email").fill(OWNER);
  await pwTab.click();
  assert.equal(await page.locator("#kb-cp-pw-email").inputValue(), OWNER);
  await page.locator("#kb-cp-password").fill("väärä salasana tässä");
  await page.locator("form[data-kb=password]").getByRole("button", { name: "Kirjaudu" }).click();
  await page.locator("form[data-kb=password] .kb-status", { hasText: "Osoite tai salasana ei kelpaa." }).waitFor();
  await page.locator("#kb-cp-password").fill("");
  await noSideways();
  await shoot(page, "cp-login-password");
  await linkTab.click();

  // One request at a time: a double click sends one mail.
  const before = mail.length;
  await page.getByRole("button", { name: "Jatka" }).dblclick();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  assert.equal(mail.filter((m, i) => i >= before && m.to === OWNER).length, 1);
  assert.match(page.url(), /#code$/);
  await page.locator(".kb-code-to strong", { hasText: OWNER }).waitFor();
  await noSideways();
  await shoot(page, "cp-login-code");

  // Reload: still the code step for the same address. Back: the address; forward: the code again.
  await page.reload();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await page.locator(".kb-code-to strong", { hasText: OWNER }).waitFor();
  await page.goBack();
  await page.getByRole("tab", { name: "Linkki tai koodi" }).waitFor();
  assert.equal(await page.locator(".kb-code-step").isVisible(), false);
  await page.goForward();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  // "Use another address" goes back to the tabs; asking again comes back to the code.
  await page.getByRole("button", { name: "Vaihda osoite" }).click();
  await page.locator("#kb-cp-email").waitFor();
  await page.locator("#kb-cp-email").fill(OWNER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();

  // A new code: the old one stops working.
  const old = codeOf();
  const count = mail.length;
  await page.getByRole("button", { name: "Lähetä uusi koodi" }).click();
  await page.getByText("uusi viesti on matkalla").waitFor();
  assert.equal(mail.length, count + 1);
  const fresh = codeOf();

  // A paste with words and spaces around the digits: the six digits only, sent at once.
  const paste = (text: string) =>
    page.locator("#kb-otp").evaluate((el, t) => {
      const data = new DataTransfer();
      data.setData("text/plain", t);
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }, text);
  await page.locator("#kb-otp").focus();
  const wrong = old === fresh ? String((Number(fresh) + 1) % 1_000_000).padStart(6, "0") : old;
  await paste(`Kirjautumiskoodi ${wrong.slice(0, 3)} ${wrong.slice(3)}\n`);
  await page.getByText("Koodi ei kelpaa.").waitFor();
  assert.equal(await page.locator("#kb-otp").getAttribute("aria-invalid"), "true");
  await shoot(page, "cp-login-code-wrong");
  await paste(`${fresh.slice(0, 3)} ${fresh.slice(3)}`);
  await page.waitForURL(`${base}/_/`);
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();
  const last = app.db.prepare("SELECT detail FROM _kamubase_audit WHERE action = 'superadmin.sign_in' ORDER BY id DESC LIMIT 1").get() as { detail: string };
  assert.match(last.detail, /^code/);
  await context.close();
  // The wrong password (401) and the wrong code (400) are the door working; the browser logs them as failed loads.
  for (const wanted of [/status of 401 .*\/_\/\)$/, /status of 400 .*\/_\/#code\)$/]) {
    const at = problems.findIndex((p) => wanted.test(p));
    assert.ok(at >= 0, `expected ${wanted}`);
    problems.splice(at, 1);
  }
  assert.deepEqual(problems, []);
});

test("the widget: a deleted comment with replies shows as a placeholder; a long page loads more on request", { timeout: 60_000 }, async () => {
  const db = app.db;
  db.prepare("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('e2e-u', 'Lukija', 'lukija@example.fi', 1, 0, 0)").run();
  const add = db.prepare("INSERT INTO comments (page, parent_id, user_id, body, status, deleted_at) VALUES ('/blogi/toka', ?, 'e2e-u', ?, 'visible', ?)");
  const top = Number(add.run(null, "", "2026-12-01T00:00:00Z").lastInsertRowid);
  add.run(top, "Vastaus poistettuun.", null);
  for (let i = 1; i <= 60; i++) add.run(null, `Kommentti numero ${i}.`, null);
  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/blogi/toka");
  await page.getByText("Kommentti on poistettu.").waitFor();
  await page.getByText("Vastaus poistettuun.").waitFor();
  // 50 rows: the placeholder, its reply and 48 comments.
  assert.equal(await page.locator(".kt-comment").count(), 50);
  await shoot(page, "talk-widget-more");
  await page.getByRole("button", { name: "Näytä lisää kommentteja" }).click();
  await page.getByText("Kommentti numero 60.").waitFor();
  assert.equal(await page.locator(".kt-comment").count(), 62);
  assert.equal(await page.getByRole("button", { name: "Näytä lisää kommentteja" }).count(), 0);
  await context.close();
  assert.deepEqual(problems, []);
});

test("an agent: a superadmin connects it in the browser (the control panel's sign-in, approval), it moderates, and the account page removes it", { timeout: 90_000 }, async () => {
  // The agent's loopback redirect (Claude Code listens on a port of its own).
  const seen: string[] = [];
  const callback = createHttpServer((req, res) => {
    seen.push(req.url ?? "");
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end("<!doctype html><title>ok</title><p>ok</p>");
  });
  const cbPort = await freePort();
  await new Promise<void>((resolve) => callback.listen(cbPort, "127.0.0.1", resolve));
  try {
    const reg = (await (
      await fetch(`${base}/_/auth/oauth2/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_name: "Claude Code", redirect_uris: ["http://127.0.0.1/callback"], token_endpoint_auth_method: "none", grant_types: ["authorization_code", "refresh_token"], response_types: ["code"] }),
      })
    ).json()) as { client_id: string };
    const verifier = "v".repeat(20) + Math.random().toString(36).slice(2).padEnd(30, "x");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const redirect = `http://127.0.0.1:${cbPort}/callback`;
    const q = new URLSearchParams({ response_type: "code", client_id: reg.client_id, redirect_uri: redirect, scope: "read write offline_access", state: "e2e", code_challenge: challenge, code_challenge_method: "S256", resource: `${base}/mcp` });

    const context = await newContext();
    const page = await context.newPage();
    await page.goto(`/_/auth/oauth2/authorize?${q}`);
    await page.waitForURL(`${base}/_/?next=%2Fmcp%2Fcontinue`);
    await page.getByLabel("Sähköpostiosoite").first().fill(OWNER);
    await page.getByRole("button", { name: "Jatka" }).click();
    await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
    await page.goto(linkFor(OWNER, "/_/auth/magic-link/verify"));
    await page.waitForURL(/\/mcp\/approve\?/);
    await page.getByText("Claude Code pyytää pääsyä").waitFor();
    await page.getByText("Hyväksy kommentti").waitFor();
    await page.getByText(/SQL-kysely/).waitFor();
    // The quick choices and the area rows keep in step (agents.js): view only sets every area to read,
    // an area changed by hand clears the quick choice, everything sets each area to its highest level.
    const comments = page.getByRole("group", { name: "Kommentit" });
    await page.getByLabel("Vain katselu").check();
    assert.equal(await comments.getByLabel("Katsoo").isChecked(), true);
    assert.equal(await page.getByRole("group", { name: "Tietokanta" }).getByLabel("Katsoo").isChecked(), true);
    await comments.getByLabel("Toimii").check();
    assert.equal(await page.getByLabel("Vain katselu").isChecked(), false);
    assert.equal(await page.getByLabel("Kaikki oikeudet").isChecked(), false);
    await page.getByLabel("Kaikki oikeudet").check();
    assert.equal(await page.getByRole("group", { name: "Tietokanta" }).getByLabel("Toimii").isChecked(), true);
    assert.equal(await page.getByRole("group", { name: "Seuranta" }).getByLabel("Katsoo").isChecked(), true);
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no sideways scroll at ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    await shoot(page, "agent-approve");
    await page.getByRole("button", { name: "Hyväksy" }).click();
    await page.waitForURL((u) => u.href.startsWith(redirect));
    const back = new URL(seen.at(-1)!, redirect);
    assert.equal(back.searchParams.get("state"), "e2e");
    const token = (await (
      await fetch(`${base}/_/auth/oauth2/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "authorization_code", code: back.searchParams.get("code")!, redirect_uri: redirect, client_id: reg.client_id, code_verifier: verifier, resource: `${base}/mcp` }),
      })
    ).json()) as { access_token: string; scope: string };
    assert.equal(token.scope, "read write offline_access");
    const mcp = (method: string, params: Record<string, unknown> = {}) =>
      fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token.access_token}`, "mcp-protocol-version": "2025-06-18" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
    const tools = (await (await mcp("tools/list")).json()) as { result: { tools: { name: string }[] } };
    assert.ok(tools.result.tools.some((t) => t.name === "approve_comment"));
    assert.ok(tools.result.tools.some((t) => t.name === "db_query"));
    const who = (await (await mcp("tools/call", { name: "whoami", arguments: {} })).json()) as { result: { structuredContent: { superadmin: { email: string } } } };
    assert.equal(who.result.structuredContent.superadmin.email, OWNER);

    await page.goto("/_/agents");
    const row = page.locator(".kb-agent", { hasText: "Claude Code" });
    await row.getByText("Kaikki oikeudet").waitFor();
    await row.getByText(/asti$/).waitFor();
    // The row fits the card: nothing to scroll sideways, the remove button inside the card.
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 860 });
      const card = (await page.locator(".card", { hasText: "Agentit, joille" }).boundingBox())!;
      const button = (await row.getByRole("button", { name: "Poista pääsy" }).boundingBox())!;
      assert.ok(button.x >= card.x && button.x + button.width <= card.x + card.width, `remove button inside the card at ${width}px`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, `no sideways scroll at ${width}px`);
    }
    await page.setViewportSize({ width: 1280, height: 860 });
    // The command wraps instead of being cut off, and the copy button copies all of it.
    const command = `claude mcp add --transport http kylatalon-blogin-kommentit ${base}/mcp`;
    const block = page.locator(".kb-codeblock", { hasText: "claude mcp add" });
    const pre = block.locator("pre");
    assert.equal(await pre.evaluate((el) => el.scrollWidth <= el.clientWidth), true, "the command is not clipped");
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    await block.getByRole("button", { name: "Kopioi" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), command);
    // The tools by area fold open.
    await page.locator("details[data-kb-agent-area='comments'] > summary").click();
    await page.locator("details[data-kb-agent-area='comments']").getByText("Hyväksy kommentti", { exact: false }).waitFor();
    await shoot(page, "cp-agents");
    await page.getByRole("button", { name: "Poista pääsy" }).first().click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Poista pääsy" }).click();
    await page.getByText("Agentin pääsy on poistettu.").waitFor();
    assert.equal((await mcp("tools/list")).status, 401);
    await context.close();
  } finally {
    callback.close();
  }
  assert.deepEqual(problems, []);
});

test("the style guide: every component and blueprint, without console or CSP errors", { timeout: 120_000 }, async () => {
  const context = await newContext();
  const page = await context.newPage();
  for (const [name, path] of [
    ["styleguide", "/_kamubase/styleguide"],
    ["blueprint-list", "/_kamubase/styleguide/list"],
    ["blueprint-form", "/_kamubase/styleguide/form"],
    ["blueprint-partial", "/_kamubase/styleguide/partial"],
    ["blueprint-settings", "/_kamubase/styleguide/settings"],
    ["blueprint-public", "/_kamubase/styleguide/public"],
    ["blueprint-focus", "/_kamubase/styleguide/focus"],
  ] as const) {
    await page.goto(path);
    await page.locator("h1").first().waitFor();
    await shoot(page, name);
  }

  // List: search and the status tabs keep their state in the address.
  await page.goto("/_kamubase/styleguide/list");
  await page.getByRole("searchbox").fill("virtanen");
  await page.getByRole("searchbox").press("Enter");
  await page.waitForURL(/q=virtanen/);
  await page.getByRole("link", { name: /Pending/ }).click();
  await page.waitForURL(/status=pending/);
  await page.getByRole("searchbox").fill("nobody-at-all");
  await page.getByRole("searchbox").press("Enter");
  await page.getByText("No subscribers match").waitFor();

  // A row menu inside the scrolling table opens in full, not clipped.
  await page.goto("/_kamubase/styleguide/list");
  await page.locator("tbody .dropdown-menu > button").first().click();
  const item = page.getByRole("menuitem", { name: "Resend confirmation" }).first();
  await item.waitFor();
  const box = (await item.boundingBox())!;
  const atPoint = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("[role=menuitem]")?.textContent, [box.x + box.width / 2, box.y + box.height / 2]);
  assert.equal(atPoint, "Resend confirmation");
  await shoot(page, "blueprint-list-menu");
  await page.keyboard.press("Escape");

  // Form: editing shows the unsaved state.
  await page.goto("/_kamubase/styleguide/form");
  await page.getByLabel("Title").fill("Leivonnan jatkokurssi");
  await page.getByText("Unsaved changes").waitFor();

  // Components: dialog, confirm, toast, tabs by keyboard, copy. (Leaving the edited form asks first: yes.)
  page.once("dialog", (dialog) => void dialog.accept());
  await page.goto("/_kamubase/styleguide");
  await page.getByRole("button", { name: "Invite a teacher" }).click();
  await page.getByRole("dialog", { name: "Invite a teacher" }).waitFor();
  await shoot(page, "styleguide-dialog");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Delete course" }).click();
  await page.getByRole("alertdialog", { name: "Delete the course?" }).getByRole("button", { name: "Peruuta" }).click();
  await page.getByRole("button", { name: "Show a toast" }).click();
  await page.getByText("Saved. Students see the change at once.").waitFor();
  await page.getByRole("tab", { name: "HTML" }).focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.getByRole("tab", { name: "Astro" }).getAttribute("aria-selected"), "true");
  await page.getByRole("tabpanel").getByText("is:inline").waitFor();

  // Keyboard focus is visible: the focused button gets an outline.
  await page.goto("/_kamubase/styleguide/settings");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  // An outline, or Basecoat's ring (a box shadow).
  const focus = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement!);
    return { outline: style.outlineStyle, ring: style.boxShadow };
  });
  assert.ok(focus.outline !== "none" || focus.ring !== "none", JSON.stringify(focus));

  await context.close();
  assert.deepEqual(problems, []);
});

test("languages: the switch on the front door and in the control panel, at desktop and phone width", { timeout: 120_000 }, async () => {
  // An English browser: the door is in English, the switch offers Finnish.
  const context = await newContext({ locale: "en-US" });
  const page = await context.newPage();
  await page.goto("/");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  await page.getByRole("heading", { name: "Sign in or create an account" }).waitFor();
  await shoot(page, "lang-door-en");
  // At phone width the switch is in the corner, clear of the card; to Finnish and back.
  await page.setViewportSize(VIEWS[1].viewport);
  const corner = await page.locator(".kb-lang-corner").boundingBox();
  const card = await page.locator(".kb-door-card").boundingBox();
  assert.ok(corner && card && corner.y + corner.height <= card.y, "the switch sits above the card");
  // The dropdown: by keyboard to Finnish, back to English by mouse.
  await page.getByRole("button", { name: "Language: English" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("menuitemradio", { name: "English" }).waitFor();
  assert.equal(await page.getByRole("menuitemradio", { name: "English" }).getAttribute("aria-checked"), "true");
  await shoot(page, "lang-door-en-open");
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Kirjaudu tai luo tili" }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "fi");
  assert.equal(await page.locator('.kb-lang [aria-checked="true"]').textContent(), "Suomi");
  await shoot(page, "lang-door-fi");
  await page.getByRole("button", { name: "Kieli: Suomi" }).click();
  await page.getByRole("menuitemradio", { name: "English" }).click();
  await page.getByRole("heading", { name: "Sign in or create an account" }).waitFor();

  // The control panel in English: its door, the sign-in mail, the overview.
  await page.goto("/_/");
  await page.getByRole("heading", { level: 1, name: "Control panel" }).waitFor();
  await page.getByLabel("Email address").first().fill(OWNER);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("heading", { name: "Check your email" }).waitFor();
  const sent = [...mail].reverse().find((m) => m.to === OWNER);
  assert.match(sent!.subject, /code/i, "the sign-in mail in the page's language");
  await page.goto(linkFor(OWNER, "/_/auth/magic-link/verify"));
  await page.waitForURL(`${base}/_/`);
  await page.getByRole("heading", { level: 1, name: "Overview" }).waitFor();
  await shoot(page, "lang-cp-en");

  // The top bar's language dropdown (beside the user menu) offers Finnish, at both widths.
  for (const view of VIEWS) {
    await page.setViewportSize(view.viewport);
    await page.getByRole("banner").getByRole("button", { name: "Language: English" }).click();
    await page.getByRole("menuitemradio", { name: "Suomi" }).waitFor();
    await shoot(page, "lang-cp-en-open");
    await page.keyboard.press("Escape");
  }
  await page.setViewportSize(VIEWS[1].viewport);
  await page.getByRole("banner").getByRole("button", { name: "Language: English" }).click();
  await page.getByRole("menuitemradio", { name: "Suomi" }).click();
  await page.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();
  assert.equal(await page.locator("html").getAttribute("lang"), "fi");
  await shoot(page, "lang-cp-fi");
  // Saved to the superadmin: another browser (English, no cookie of the switch) gets Finnish on the control panel.
  const cookies = (await context.cookies()).filter((c) => c.name.includes("superadmin"));
  const other = await newContext({ locale: "en-US" });
  await other.addCookies(cookies);
  const op = await other.newPage();
  await op.goto("/_/");
  await op.getByRole("heading", { level: 1, name: "Yleiskuva" }).waitFor();
  await other.close();
  await context.close();
  assert.deepEqual(problems, []);
});
