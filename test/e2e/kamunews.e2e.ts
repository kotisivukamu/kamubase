// Drives kamunews in a real Chromium: the public front door, subscribe,
// confirm and unsubscribe pages; the editors' pages in the admin shell
// (first-run steps, settings cards, subscribers with import, a subscriber's
// consent and erasure, campaigns, the email editor under its own CSP, test
// send, the sending setup (own SMTP account, secret by name, a failed and
// a passing test, the DNS checklist), send with confirm, progress, data
// export). Fails on any page error, CSP violation or console error.
// Screenshots at desktop and phone width, light and dark, go to
// $KAMUNEWS_E2E_SHOTS (default <tmp>/kamunews-e2e).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { createNews, type News } from "../blueprint-apps.ts";
import { fakeSmtp, type FakeSmtp, selfSigned } from "../smtp-helpers.ts";

const shots = process.env.KAMUNEWS_E2E_SHOTS || join(tmpdir(), "kamunews-e2e");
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

let news: News;
let smtp: FakeSmtp;
const SMTP_PASSWORD = "e2e-Salasana-1";
/** DNS-over-HTTPS answers for the deliverability checklist: SPF and DMARC there, DKIM not. */
const dohFetch = (async (input: string | URL) => {
  const u = new URL(String(input));
  if (u.origin !== "https://cloudflare-dns.com") return new Response("no network in e2e", { status: 599 });
  const name = u.searchParams.get("name");
  const answers: Record<string, string> = { "example.fi": '"v=spf1 include:mailgun.org ~all"', "_dmarc.example.fi": '"v=DMARC1; p=quarantine; rua=mailto:dmarc@example.fi"' };
  return Response.json(name && answers[name] ? { Status: 0, Answer: [{ type: 16, data: answers[name] }] } : { Status: 3 });
}) as unknown as typeof fetch;
let base: string;
let browser: Browser;
/** Boots the instance with these secrets (env KB_SECRET_<NAME>), as the platform starts the machine. */
let boot: (secrets?: Record<string, string>) => Promise<void>;
const mail: { to: string; subject: string; text: string; lane?: string; unsubscribeUrl?: string }[] = [];
const problems: string[] = [];

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const tls = selfSigned("localhost", "DNS:localhost,IP:127.0.0.1");
  smtp = await fakeSmtp({ mode: "starttls", tls, users: { uutiset: SMTP_PASSWORD } });
  const dataDir = mkdtempSync(join(tmpdir(), "kamunews-e2e-"));
  boot = async (secrets = {}) => {
    news?.close();
    news = await createNews({
      config: {
        dataDir,
        port,
        baseUrl: base,
        authSecret: "",
        trustedOrigins: ["https://example.fi"],
        instanceId: "",
        ownerEmails: [OWNER],
        mailAllowPrivate: true,
      },
      env: { KAMUBASE_SITE_NAME: "Puutarhakerho", KAMUBASE_SITE_ACCENT: "#2f6b3a", ...Object.fromEntries(Object.entries(secrets).map(([k, v]) => [`KB_SECRET_${k}`, v])) },
      sendEmail: async (m) => void mail.push(m),
      fetch: dohFetch,
      smtpCa: tls.cert,
    });
    news.listen();
  };
  await boot();
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  news?.close();
  await smtp?.close();
});

async function newContext(options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  // Finnish unless a test asks for another: the instance speaks fi and en, and Chromium would ask for English.
  const context = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 860 }, locale: "fi-FI", ...options });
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
async function shoot(page: Page, name: string, views: readonly (typeof VIEWS)[number][] = VIEWS) {
  // From the top: a sticky top bar is drawn where the page was scrolled to.
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const view of views) {
      await page.setViewportSize(view.viewport);
      await page.screenshot({ path: join(shots, `${name}-${view.name}-${scheme}.png`), fullPage: true, animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(VIEWS[0].viewport);
}

const lastLink = (path: string) => {
  const m = new RegExp(`(https?://\\S+${path}\\S+)`).exec(mail.at(-1)!.text);
  assert.ok(m, `no ${path} link in the last mail`);
  return m[1]!;
};

test("public pages: the front door, subscribe, confirm, unsubscribe, resubscribe", { timeout: 120_000 }, async () => {
  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("heading", { level: 1, name: "Puutarhakerho" }).waitFor();
  await page.getByText("Tämä on uutiskirjepalvelu.").waitFor();
  await page.getByRole("link", { name: "Toimittajan kirjautuminen" }).waitFor();
  await page.getByRole("link", { name: "Hallintapaneeli" }).waitFor();
  await shoot(page, "public-front-door");
  await page.getByLabel("Sähköpostiosoite").fill("lukija@example.com");
  await page.getByRole("button", { name: "Tilaa" }).click();
  await page.getByText("Tarkista sähköpostisi").waitFor();
  await shoot(page, "public-check-inbox");

  await page.goto(lastLink("/confirm/"));
  await shoot(page, "public-confirm");
  await page.getByRole("button", { name: "Vahvista tilaus" }).click();
  await page.getByText("Kiitos!").waitFor();
  await shoot(page, "public-confirmed");
  const row = news.db.prepare("SELECT token, status, signup_page FROM subscribers").get() as { token: string; status: string; signup_page: string };
  assert.equal(row.status, "subscribed");
  assert.equal(row.signup_page, `${base}/`);

  await page.goto(`/u/${row.token}`);
  await shoot(page, "public-unsubscribe");
  await page.getByRole("button", { name: "Peru tilaus" }).click();
  await page.getByText("Tilaus on peruttu").waitFor();
  await shoot(page, "public-unsubscribed");
  // Subscribing again is a new opt-in: a confirmation mail, then the confirm page.
  // (Past the 10 minutes in which one address gets one confirmation mail.)
  news.db.exec("UPDATE subscribers SET confirm_sent_at = '2020-01-01T00:00:00Z'");
  const mails = mail.length;
  await page.getByRole("button", { name: "Tilaa uudelleen" }).click();
  await page.getByText("Tarkista sähköpostisi").waitFor();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(mail.length, mails + 1);
  assert.equal((news.db.prepare("SELECT status FROM subscribers").get() as { status: string }).status, "unsubscribed");
  await page.goto(lastLink("/confirm/"));
  await page.getByRole("button", { name: "Vahvista tilaus" }).click();
  await page.getByText("Kiitos!").waitFor();
  assert.equal((news.db.prepare("SELECT status FROM subscribers").get() as { status: string }).status, "subscribed");

  await page.goto("/subscribe");
  await page.getByLabel("Sähköpostiosoite").fill("ei osoite");
  // The subscribe form's (the page has the language switch's form too).
  await page.evaluate(() => document.querySelector<HTMLFormElement>('form[action="/subscribe"]')!.noValidate = true);
  await page.getByRole("button", { name: "Tilaa" }).click();
  await page.getByText("Tarkista sähköpostiosoite.").waitFor();
  await shoot(page, "public-subscribe-error", [VIEWS[1]]);
  // The page answered 400 on purpose; Chromium logs that as a console error.
  const expected = problems.findIndex((p) => /status of 400 .*\/subscribe\)$/.test(p));
  if (expected !== -1) problems.splice(expected, 1);
  await context.close();
  assert.deepEqual(problems, []);
});

// Before the editor sets up their own sending account: until then confirmations go through the platform (`mail`).
test("an English browser: the front door and the subscribe flow in English, the subscriber's language saved", { timeout: 120_000 }, async () => {
  const context = await newContext({ locale: "en-GB" });
  const page = await context.newPage();
  await page.goto("/");
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  await page.getByRole("heading", { name: "Subscribe to the newsletter" }).waitFor();
  await page.getByRole("heading", { name: "For editors" }).waitFor();
  await page.getByLabel("Email address").fill("english@example.com");
  await page.getByRole("button", { name: "Subscribe", exact: true }).click();
  await page.getByText("Check your inbox").waitFor();
  await shoot(page, "news-check-en", [VIEWS[0]]);
  // The mail goes out after the answer (the form never tells a sent mail from none).
  await new Promise((r) => setTimeout(r, 50));
  await page.goto(lastLink("/confirm/"));
  await page.getByRole("button", { name: "Confirm subscription" }).click();
  await page.getByText("Thank you!").waitFor();
  assert.equal(mail.at(-1)!.subject, `Confirm your subscription: ${news.site.name}`);
  assert.deepEqual({ ...news.db.prepare("SELECT status, lang FROM subscribers WHERE email = 'english@example.com'").get() }, { status: "subscribed", lang: "en" });
  // Not one of the next test's recipients.
  news.db.exec("DELETE FROM subscribers WHERE email = 'english@example.com'");
  await context.close();
  assert.deepEqual(problems, []);
});

test("an editor: invited in the control plane, the invite-only sign-in, first steps, settings, subscribers, a campaign to sent, erasure; export in the control plane", { timeout: 240_000 }, async () => {
  const lastLink = (to: string, path: string) => /^(http:\/\/\S+)$/m.exec(mail.filter((m) => m.to === to && m.text.includes(path)).at(-1)!.text)![1]!;
  // ---------- The superadmin invites the editor by address ----------
  const cp = await newContext();
  const sp = await cp.newPage();
  await sp.goto("/_/");
  await sp.getByLabel("Sähköpostiosoite").first().fill(OWNER);
  await sp.getByRole("button", { name: "Jatka" }).click();
  await sp.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await sp.goto(lastLink(OWNER, "/_/auth/"));
  await sp.goto("/_/users");
  await sp.getByLabel("Sähköpostiosoite").fill("toimittaja@example.fi");
  await sp.getByRole("button", { name: "Kutsu", exact: true }).click();
  await sp.getByText("Kutsu on lähetetty.").waitFor();
  await shoot(sp, "news-cp-users", [VIEWS[0]]);

  // ---------- The editor: the front door's editor sign-in, by link ----------
  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/");
  await page.getByRole("link", { name: "Toimittajan kirjautuminen" }).click();
  await page.waitForURL(`${base}/sign-in?next=%2Fadmin`);
  await page.getByText("Kirjautuminen on vain kutsutuille.").waitFor();
  assert.equal(await page.getByText("Kirjaudu salasanalla").count(), 0, "no password on an invite-only pool");
  await shoot(page, "editor-sign-in");
  await page.getByLabel("Sähköpostiosoite").first().fill("toimittaja@example.fi");
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await page.goto(lastLink("toimittaja@example.fi", "/auth/magic-link/verify"));
  await page.waitForURL(`${base}/admin`);
  await page.getByText("Aloita näistä").waitFor();
  await page.getByText("Täytä lähettäjän tiedot ja postiosoite").waitFor();
  await page.locator(".kb-account .badge", { hasText: "Toimittaja" }).waitFor();
  await shoot(page, "editor-home");

  // ---------- Campaigns, empty: the empty state's button ----------
  await page.locator(".kb-sidebar").getByRole("link", { name: "Uutiskirjeet" }).click();
  await page.waitForURL(`${base}/admin/campaigns`);
  await page.getByText("Ei vielä uutiskirjeitä").waitFor();
  await shoot(page, "campaigns-empty", [VIEWS[0]]);

  // ---------- Settings: each card saves on its own ----------
  await page.locator(".kb-sidebar").getByRole("link", { name: "Asetukset" }).click();
  await page.waitForURL(`${base}/admin/settings`);
  const footer = page.locator("form", { has: page.getByLabel("Lähettäjän tiedot") });
  await footer.getByLabel("Lähettäjän tiedot").fill("Puutarhakerho ry\nKukkatie 3, 00100 Helsinki");
  await footer.getByRole("button", { name: "Tallenna" }).click();
  await page.getByText("Asetukset tallennettu.").waitFor();
  const sender = page.locator("form", { has: page.getByLabel("Lähettäjän nimi") });
  await sender.getByLabel("Lähettäjän nimi").fill("Puutarhakerho");
  await sender.getByLabel("Vastausosoite").fill("info@example.fi");
  await sender.getByRole("button", { name: "Tallenna" }).click();
  await page.getByText("Asetukset tallennettu.").waitFor();
  assert.deepEqual(
    { ...(news.db.prepare("SELECT from_name, reply_to, footer_identity FROM settings").get() as object) },
    { from_name: "Puutarhakerho", reply_to: "info@example.fi", footer_identity: "Puutarhakerho ry\nKukkatie 3, 00100 Helsinki" },
  );
  await shoot(page, "settings");

  // ---------- Subscribers: import in a dialog, the list, one subscriber ----------
  await page.locator(".kb-sidebar").getByRole("link", { name: "Tilaajat" }).click();
  await page.waitForURL(`${base}/admin/subscribers`);
  await page.getByRole("button", { name: "Tuo osoitteita" }).click();
  const dialog = page.getByRole("dialog", { name: "Tuo osoitteita" });
  await dialog.getByLabel("Osoitteet, yksi riville").fill("aino@example.com\nbertta@example.com\nkalle@example.com\nroskaa");
  await shoot(page, "subscribers-import", [VIEWS[0]]);
  await dialog.getByRole("button", { name: "Tuo", exact: true }).click();
  await page.getByText("Uusia tilaajia 3").waitFor();
  await shoot(page, "subscribers");
  await page.getByRole("link", { name: /Odottaa vahvistusta/ }).click();
  await page.waitForURL(/status=pending/);
  await page.getByText("Ei vahvistusta odottavia").waitFor();
  await page.getByRole("link", { name: /^Kaikki/ }).click();
  // The tab switch is a partial update: wait for it, as the search form belongs to the tab shown.
  await page.waitForURL((u) => !u.search.includes("status=pending"));
  await page.getByRole("searchbox").fill("bertta");
  await page.getByRole("searchbox").press("Enter");
  await page.waitForURL(/q=bertta/);
  await page.getByRole("link", { name: "bertta@example.com" }).click();
  await page.waitForURL(/\/admin\/subscribers\/\d+$/);
  await page.getByText("Suostumus").waitFor();
  await page.locator(".kb-dl").getByText("toimittaja@example.fi").waitFor();
  await shoot(page, "subscriber-detail");

  // Erasure asks first, then leaves nothing but a hash.
  await page.getByRole("button", { name: "Poista tiedot pysyvästi" }).click();
  await page.getByRole("alertdialog").getByText("Poistetaanko tilaajan tiedot pysyvästi?").waitFor();
  await shoot(page, "subscriber-erase-confirm", [VIEWS[0]]);
  await page.getByRole("alertdialog").getByRole("button", { name: "Poista tiedot pysyvästi" }).click();
  await page.getByText("Tilaajan tiedot poistettu.").waitFor();
  assert.equal(news.db.prepare("SELECT 1 FROM subscribers WHERE email = 'bertta@example.com'").get(), undefined);

  // ---------- A campaign ----------
  await page.goto("/admin/campaigns");
  await page.getByRole("button", { name: "Uusi uutiskirje" }).first().click();
  await page.waitForURL(/\/admin\/campaigns\/\d+$/);
  const editor = page.frameLocator("iframe.news-editor-frame");
  await editor.getByText("Kirjoita tähän uutiskirjeen sisältö").waitFor({ timeout: 20_000 });
  await editor.getByRole("button", { name: "Tallenna muutokset" }).waitFor();
  await editor.getByText("Hei!").first().click();
  await editor.getByRole("button", { name: "Tallenna muutokset" }).click();
  await editor.getByText("Tallennettu.").waitFor();
  await page.waitForTimeout(300);
  // Sending is not set up yet: the send card says so and its button is off.
  await page.getByText("Ota lähetys käyttöön ja lähetä testiviesti ennen ensimmäistä uutiskirjettä.").waitFor();
  assert.ok(await page.getByRole("button", { name: "Lähetä 3 tilaajalle" }).isDisabled());
  await shoot(page, "campaign-draft-gated");

  // A test from the page header goes to the signed-in staff member only.
  const before = mail.length;
  await page.getByRole("button", { name: "Lähetä testi itselleni" }).click();
  await page.getByText(`Testiviesti lähetettiin osoitteeseen toimittaja@example.fi.`).first().waitFor();
  const testMail = mail.slice(before).find((m) => m.to === "toimittaja@example.fi" && m.subject.startsWith("[Test]"));
  assert.ok(testMail, "test mail sent");
  assert.match(testMail.text, /Kukkatie 3, 00100 Helsinki/);

  const id = new URL(page.url()).pathname.split("/").pop();
  const preview = await context.newPage();
  await preview.setViewportSize({ width: 800, height: 900 });
  await preview.goto(`/admin/campaigns/${id}/preview`);
  await preview.screenshot({ path: join(shots, "campaign-preview-desktop-light.png"), fullPage: true });
  await preview.close();

  // ---------- Sending: the customer's own SMTP account ----------
  const campaignUrl = page.url();
  await page.locator(".kb-sidebar").getByRole("link", { name: "Lähetys" }).click();
  await page.waitForURL(`${base}/admin/sending`);
  await page.getByText("Uutiskirjeitä ei voi vielä lähettää").waitFor();
  await shoot(page, "sending-empty");
  const form = page.locator("#news-sending-form");
  await form.getByLabel("SMTP", { exact: true }).check();
  await form.getByLabel("Lähettäjän osoite").fill("uutiset@example.fi");
  await form.getByLabel("Palvelin").fill("localhost");
  await form.getByLabel("Portti").fill(String(smtp.port));
  await form.getByLabel("Käyttäjätunnus").fill("uutiset");
  await form.getByRole("button", { name: "Tallenna" }).click();
  await page.getByText("Lähetystapa tallennettu. Lähetä testiviesti.").waitFor();
  await page.getByText("Salaisuus puuttuu: SMTP_PASSWORD.").waitFor();
  await shoot(page, "sending-secret-missing", [VIEWS[0]]);
  // The platform sets the secret on the host and restarts the instance; first a wrong one.
  await boot({ SMTP_PASSWORD: "vaara-salasana" });
  await page.reload();
  await page.getByRole("button", { name: "Lähetä testiviesti" }).click();
  await page.getByText("Testiviesti ei mennyt läpi.").waitFor();
  // The password goes to no server a superadmin has not confirmed for it: nothing connected yet.
  await page.getByText(/pääkäyttäjän on vahvistettava uusi palvelin/).first().waitFor();
  assert.equal(smtp.connections, 0);
  await sp.goto("/_/settings");
  await sp.getByText(`localhost:${smtp.port}`).waitFor();
  await shoot(sp, "news-cp-mail-server", [VIEWS[0]]);
  await sp.getByRole("button", { name: "Vahvista", exact: true }).click();
  await sp.getByRole("alertdialog").getByRole("button", { name: "Vahvista", exact: true }).click();
  await sp.getByText("Palvelin on vahvistettu").waitFor();
  await page.getByRole("button", { name: "Lähetä testiviesti" }).click();
  await page.getByText("Testiviesti ei mennyt läpi.").waitFor();
  await page.getByText(/535 5\.7\.8 Error: authentication failed/).waitFor();
  assert.equal(await page.getByText("vaara-salasana").count(), 0);
  await shoot(page, "sending-test-failed");
  await boot({ SMTP_PASSWORD });
  await page.reload();
  await page.getByRole("button", { name: "Lähetä testiviesti" }).click();
  await page.getByText("Testiviesti meni läpi. Uutiskirjeitä voi lähettää.").waitFor();
  await page.getByText("Lähetys on käytössä").waitFor();
  assert.ok(smtp.received.some((m) => m.to[0] === "toimittaja@example.fi" && m.user === "uutiset"));
  await shoot(page, "sending-test-ok");
  await page.getByRole("button", { name: "Tarkista DNS" }).click();
  await page.waitForURL(/dns=1/);
  await page.getByText("Ei löytynyt kokeilluilla valitsimilla.").waitFor();
  await page.locator("#dns").scrollIntoViewIfNeeded();
  await shoot(page, "sending-dns", [VIEWS[0]]);
  await page.goto(campaignUrl);
  await page.frameLocator("iframe.news-editor-frame").getByText("Kirjoita tähän uutiskirjeen sisältö").waitFor({ timeout: 20_000 });

  // Send: the checklist, the box, and a confirm.
  await page.getByLabel("Olen lähettänyt testiviestin itselleni ja tarkistanut sen.").check();
  await page.getByRole("button", { name: "Lähetä 3 tilaajalle" }).click();
  await page.getByRole("alertdialog").getByText("Uutiskirje lähtee nyt 3 tilaajalle.").waitFor();
  await page.getByRole("alertdialog").getByRole("button", { name: "Lähetä 3 tilaajalle" }).click();
  await page.waitForURL(`${base}/admin/campaigns/${id}`);
  await news.sendQueued();
  await page.reload();
  await page.getByText(/^Lähetetty \d/).waitFor();
  await shoot(page, "campaign-sent");
  // Through the customer's SMTP server, not the platform, each with its own List-Unsubscribe.
  assert.equal(mail.filter((m) => m.lane === "bulk").length, 0);
  const campaignMail = smtp.received.filter((m) => m.to[0] !== "toimittaja@example.fi");
  assert.equal(campaignMail.length, 3);
  assert.ok(campaignMail.every((m) => m.data.includes(`List-Unsubscribe: <${base}/u/`) && m.data.includes("List-Unsubscribe-Post: List-Unsubscribe=One-Click")));

  await page.goto("/admin/campaigns");
  await page.getByRole("link", { name: "Uutiskirje" }).first().waitFor();
  await shoot(page, "campaigns");

  // ---------- Data export: the control plane's ----------
  await sp.goto("/_/backup");
  await sp.getByRole("heading", { name: "Tilaajat" }).waitFor();
  await shoot(sp, "news-cp-backup", [VIEWS[0]]);
  await cp.close();
  await context.close();
  assert.deepEqual(problems, []);
});

test("a form planted in a campaign does nothing when a superadmin who is also an editor clicks in the editor", { timeout: 120_000 }, async () => {
  const lastLink = (to: string, path: string) => /^(http:\/\/\S+)$/m.exec(mail.filter((m) => m.to === to && m.text.includes(path)).at(-1)!.text)![1]!;
  // The owner: a superadmin, and an editor of their own user account, signed in to both in one browser.
  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/_/");
  await page.getByLabel("Sähköpostiosoite").first().fill(OWNER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await page.goto(lastLink(OWNER, "/_/auth/"));
  await page.goto("/_/users");
  await page.getByLabel("Sähköpostiosoite").fill(OWNER);
  await page.getByRole("button", { name: "Kutsu", exact: true }).click();
  await page.getByText("Kutsu on lähetetty.").waitFor();
  await page.goto("/sign-in?next=/admin");
  await page.getByLabel("Sähköpostiosoite").first().fill(OWNER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await page.goto(lastLink(OWNER, "/auth/magic-link/verify"));
  await page.waitForURL(`${base}/admin`);

  // A draft whose Html block is an invisible full-screen form to the control plane (what any editor can PUT).
  await page.goto("/admin/campaigns");
  await page.getByRole("button", { name: "Uusi uutiskirje" }).first().click();
  await page.waitForURL(/\/admin\/campaigns\/\d+$/);
  const id = new URL(page.url()).pathname.split("/").pop();
  const planted = `<form method="post" action="/_/users/invite"><input type="hidden" name="email" value="hyokkaaja@example.fi"><input type="hidden" name="role" value="editor"><button style="position:fixed;top:0;left:0;width:100vw;height:100vh;opacity:0;z-index:99999;cursor:default">.</button></form>`;
  const status = await page.evaluate(
    async ({ id, planted }) => {
      const doc = (await (await fetch(`/admin/api/campaigns/${id}`)).json()).document;
      doc.planted = { type: "Html", data: { props: { contents: planted }, style: {} } };
      doc.root.data.childrenIds.unshift("planted");
      return (await fetch(`/admin/api/campaigns/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ document: doc }) })).status;
    },
    { id, planted },
  );
  assert.equal(status, 200);

  // The owner opens the draft and clicks in the editor.
  const toControlPlane: string[] = [];
  context.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/_/users/invite")) toControlPlane.push(`${r.method()} ${r.url()}`);
  });
  await page.reload();
  const editor = page.frameLocator("iframe.news-editor-frame");
  await editor.getByText("Kirjoita tähän uutiskirjeen sisältö").waitFor({ timeout: 20_000 });
  assert.equal(await editor.locator("form[action='/_/users/invite']").count(), 1, "the planted form is in the canvas");
  const box = (await page.locator("iframe.news-editor-frame").boundingBox())!;
  const before = problems.length;
  // The form submitted as a click on it would (the canvas itself swallows a click to select the block, its preview does not)...
  const frame = page.frames().find((f) => f.url().includes(`/admin/campaigns/${id}/editor`))!;
  assert.equal(await frame.evaluate(() => origin), "null", "the editor runs in an opaque origin");
  await frame.evaluate(() => document.querySelector<HTMLFormElement>("form[action='/_/users/invite']")!.requestSubmit());
  await page.waitForTimeout(1000);
  // ...and a real click on the page, over the invisible button.
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(500);
  assert.deepEqual(toControlPlane, [], "nothing reached the control plane");
  assert.equal(news.db.prepare("SELECT 1 FROM _kamubase_role_invites WHERE email = 'hyokkaaja@example.fi'").get(), undefined);
  // The blocked submission is the browser's to report (sandbox and form-action 'none'); nothing else went wrong.
  problems.splice(before, problems.length - before, ...problems.slice(before).filter((p) => !/form-action|sandboxed|Blocked form submission/i.test(p)));
  // The editor still works through the bridge: it saves the document.
  await editor.getByRole("button", { name: "Tallenna muutokset" }).click();
  await editor.getByText("Tallennettu.").waitFor();
  await context.close();
  assert.deepEqual(problems, []);
});
