// The repo's own public pages (templates/base/src/site/ and its
// public/site/sign-in.js) in a real Chromium, on the library's API only: a
// visitor signs in with the emailed code (typed, after a reload on the code
// step), accepts the terms, lands where ?next= said, renames themself on
// the account page and signs out. Fails on any console error, page error
// or CSP violation.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, chromium } from "playwright-core";
import { type App, createApp } from "../../packages/kamubase/dist/index.js";
import { addRoutes } from "../../templates/base/src/routes.ts";
import { addPublicPages, publicShell } from "../../templates/base/src/site/index.ts";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

let app: App;
let base: string;
let browser: Browser;
let dataDir: string;
const mail: { to: string; subject: string; text: string }[] = [];
const problems: string[] = [];

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  dataDir = mkdtempSync(join(tmpdir(), "kamubase-site-e2e-"));
  app = await createApp({
    appType: "base",
    config: { dataDir, port, baseUrl: base, authSecret: "", trustedOrigins: [], instanceId: "" },
    env: { KAMUBASE_SITE_NAME: "Kahvila", KAMUBASE_SITE_INTRO: "Kahvilan oma palvelu." },
    sendEmail: async (m) => void mail.push(m),
    publicShell,
  });
  await addRoutes(app);
  await addPublicPages(app);
  // A page of the app's own that needs a signed-in person, as ?next= target.
  app.routes.get("/oma", async (c) => {
    const user = await app.getUser(c);
    if (!user) return c.redirect("/sign-in?next=%2Foma", 303);
    return app.renderPage(c, { main: `<h1>Hei ${user.email}</h1>` });
  });
  app.listen();
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  app?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

test("sign in on the repo's own pages: code, reload, terms, next, account page, sign out", { timeout: 90_000 }, async () => {
  const context = await browser.newContext({ baseURL: base, locale: "fi-FI" });
  await context.exposeFunction("__cspViolation", (text: string) => problems.push(`CSP: ${text}`));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as unknown as { __cspViolation(t: string): void }).__cspViolation(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const page = await context.newPage();
  // The one refused request is the wrong code below (400), which the browser logs.
  page.on("console", (msg) => msg.type() === "error" && !/status of 400/.test(msg.text()) && problems.push(`console: ${msg.text()} (${page.url()})`));
  page.on("pageerror", (err) => problems.push(`pageerror: ${err.message} (${page.url()})`));

  await page.goto("/oma");
  await page.waitForURL(`${base}/sign-in?next=%2Foma`);
  assert.ok(await page.locator('script[src="/site/sign-in.js"]').count(), "the repo's script, not the library's");
  await page.getByLabel("Sähköpostiosoite").fill("anna@example.fi");
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.locator(".kb-code-step").waitFor({ state: "visible" });
  assert.equal(await page.locator("[data-kb-email]").textContent(), "anna@example.fi");

  // A reload keeps the code step; a wrong code says so, the right one signs in.
  await page.reload();
  await page.locator(".kb-code-step").waitFor({ state: "visible" });
  const sent = mail.filter((m) => m.to === "anna@example.fi");
  assert.equal(sent.length, 1);
  const code = /\b(\d{6})\b/.exec(sent[0]!.text)![1]!;
  await page.locator('input[name="otp"]').pressSequentially(code === "000000" ? "111111" : "000000");
  await page.locator(".kb-code-step .kb-status[data-tone=danger]").waitFor();
  await page.locator('input[name="otp"]').pressSequentially(code);

  // The first sign-in stops for the terms, then goes on to ?next=.
  await page.locator('form[data-kb="terms"]').waitFor();
  await page.locator('input[name="accept"]').check();
  await page.locator('form[data-kb="terms"] button[type=submit]').click();
  await page.waitForURL(`${base}/oma`);
  await page.getByRole("heading", { name: "Hei anna@example.fi" }).waitFor();

  // The account page: the name saved by the repo's script.
  await page.goto("/profile");
  await page.getByLabel("Nimi").fill("Anna Virtanen");
  await page.locator('form[data-kb="name"] button[type=submit]').click();
  await page.locator('form[data-kb="name"] .kb-status[data-tone=success]').waitFor();
  assert.equal(await page.locator(".kb-profile-name").textContent(), "Anna Virtanen");

  // Signed in on the front page, then out.
  await page.goto("/");
  await page.locator(".kb-profile-name", { hasText: "Anna Virtanen" }).waitFor();
  await page.locator('[data-kb="sign-out"]').click();
  await page.locator('form[data-kb="link"]').waitFor();
  await context.close();
  assert.deepEqual(problems, []);
});
