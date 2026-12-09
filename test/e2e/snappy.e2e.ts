// Prefetch, partial updates and page transitions in a real Chromium, through
// a logging proxy (test/e2e/proxy.ts) so a prefetch is told from a click:
//   - prefetch fires for an ordinary link on hover and focus, never for the
//     excluded ones, and a prefetched sign-in link still signs in after;
//   - kamutalk's moderation: approve, hide, delete in a row without a
//     reload, by mouse and by keyboard only (focus moves to the next row),
//     a double click posts once, back and forward after updates;
//   - the style guide's demo: validation error, server error, slow answer,
//     redirect elsewhere;
//   - the same forms without JavaScript.
// Fails on any console error, page error or CSP violation.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { createTalk, type Talk } from "../blueprint-apps.ts";
import { html } from "../../packages/kamubase/dist/index.js";
import { browser as caller, type Call, cookiesOf, linkIn, type Mail, roleHolder, superadminSignIn, userSignUp } from "../helpers.ts";
import { freePort, type Proxy, startProxy } from "./proxy.ts";

const OWNER = "omistaja@example.fi";
let app: Talk;
let proxy: Proxy;
let base: string;
let browser: Browser;
let dataDir: string;
let call: Call;
const mail: Mail[] = [];
const problems: string[] = [];
let verifyLink = "";

before(async () => {
  const [appPort, proxyPort] = [await freePort(), await freePort()];
  base = `http://127.0.0.1:${proxyPort}`;
  dataDir = mkdtempSync(join(tmpdir(), "kamubase-snappy-"));
  app = await createTalk({
    config: { dataDir, port: appPort, baseUrl: base, authSecret: "", trustedOrigins: ["https://example.com"], instanceId: "", ownerEmails: [OWNER] },
    env: { KAMUBASE_SITE_NAME: "Kommentit" },
    sendEmail: async (m) => void mail.push(m),
  });
  // A page with every kind of link prefetch must leave alone, and one it may fetch.
  app.routes.get("/e2e/links", (c) =>
    app.renderPage(c, {
      title: "Links",
      main: html`<ul>
<li><a id="ok" href="/e2e/target">An ordinary page</a></li>
<li><a id="verify" href="${verifyLink}">Sign-in link</a></li>
<li><a id="export" href="/_/export/comments.csv">Export (no download attribute)</a></li>
<li><a id="download" href="/e2e/file" download>Download</a></li>
<li><a id="opt-out" href="/e2e/target?opt-out" data-no-prefetch>Opted out</a></li>
<li><span data-no-prefetch><a id="opt-out-parent" href="/e2e/target?parent">Opted out by a parent</a></span></li>
<li><a id="blank" href="/e2e/target?blank" target="_blank">New tab</a></li>
<li><a id="other" href="https://example.com/">Elsewhere</a></li>
<li><a id="hash" href="#top">This page</a></li>
</ul>`,
    }),
  );
  app.routes.get("/e2e/target", (c) => app.renderPage(c, { title: "Target", main: html`<h1>Target</h1>` }));
  app.listen();
  proxy = await startProxy(proxyPort, appPort);
  call = caller(app, base);
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await proxy?.close();
  app?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function newContext(options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  const context = await browser.newContext({ baseURL: base, ...options });
  if (options.javaScriptEnabled !== false) {
    await context.exposeFunction("__cspViolation", (text: string) => problems.push(`CSP: ${text}`));
    await context.addInitScript(() => {
      document.addEventListener("securitypolicyviolation", (e) =>
        (window as unknown as { __cspViolation(t: string): void }).__cspViolation(`${e.violatedDirective} ${e.blockedURI}`),
      );
    });
  }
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

/** A browser context signed in with a session cookie made through the API. */
async function signedIn(cookie: string, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await newContext(options);
  await context.addCookies(
    cookie.split("; ").map((pair) => {
      const i = pair.indexOf("=");
      return { name: pair.slice(0, i), value: pair.slice(i + 1), url: base };
    }),
  );
  return context;
}

/** The demo's 400 (validation) and 500 (on purpose): Chromium logs any 4xx/5xx answer as a console error. */
const expectedStatus = (p: string) => /^console: Failed to load resource: the server responded with a status of (400|500) .*\/_kamubase\/styleguide\/partial/.test(p);
const since = (from: number) => proxy.log.slice(from);
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

let commenters = 0;
async function comments(...bodies: string[]): Promise<number[]> {
  // A commenter of their own each time (kamutalk limits comments per person per hour).
  const commenter = await userSignUp(call, `kirjoittaja${++commenters}@example.fi`);
  const ids: number[] = [];
  for (const body of bodies) {
    const res = await call("/api/comments", { json: { page: "/blogi/a", body }, cookie: commenter, origin: "https://example.com" });
    ids.push(((await res.json()) as { id: number }).id);
  }
  return ids;
}
let mod = "";
const moderator = async () => (mod ||= await roleHolder(call, mail, await superadminSignIn(call, mail, OWNER), "moderaattori@example.fi", "moderator"));
/** The page stays the same document: a marker set on window survives. */
const mark = (page: Page) => page.evaluate(() => ((window as unknown as { __kept: boolean }).__kept = true));
const kept = (page: Page) => page.evaluate(() => (window as unknown as { __kept?: boolean }).__kept === true);
const pending = (page: Page) => page.locator('[data-kb-region="comments"] tbody tr');

test("prefetch: an ordinary link on hover and focus, never the excluded ones; a sign-in link is not used up", { timeout: 60_000 }, async () => {
  // A real emailed sign-in link, put on the page as a link.
  assert.equal((await call("/auth/sign-in/magic-link", { json: { email: "lukija@example.fi", callbackURL: "/", errorCallbackURL: "/" } })).status, 200);
  const link = linkIn(mail.findLast((m) => /\/auth\/magic-link\/verify/.test(m.text))!.text);
  verifyLink = link.pathname + link.search;

  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/e2e/links");
  assert.equal(await page.evaluate(() => HTMLScriptElement.supports("speculationrules")), true, "this Chromium has speculation rules");
  let from = proxy.log.length;
  for (const id of ["verify", "export", "download", "opt-out", "opt-out-parent", "blank", "other", "hash"]) {
    await page.hover(`#${id}`);
    await settle(150);
    await page.focus(`#${id}`);
  }
  await settle();
  assert.deepEqual(since(from).map((r) => r.url), [], "no request for an excluded link");
  assert.equal(await page.locator('script[type="speculationrules"]').count(), 0);

  // A short pass over a link (under 65 ms) does not fetch it either; a rest on it does.
  await page.mouse.move(0, 0);
  const box = (await page.locator("#ok").boundingBox())!;
  await page.mouse.move(box.x + 5, box.y + 5);
  await page.mouse.move(0, 0);
  await settle(200);
  assert.equal(since(from).length, 0);
  await page.hover("#ok");
  await settle();
  const prefetched = since(from).filter((r) => r.url === "/e2e/target");
  assert.equal(prefetched.length, 1);
  assert.equal(prefetched[0]!.purpose, "prefetch");
  // The click uses it: no second request for the page.
  from = proxy.log.length;
  await page.click("#ok");
  await page.getByRole("heading", { name: "Target" }).waitFor();
  assert.deepEqual(since(from).filter((r) => r.url === "/e2e/target"), []);

  // Keyboard focus prefetches too.
  await page.goto("/e2e/links");
  from = proxy.log.length;
  await page.focus("#ok");
  await settle();
  assert.equal(since(from).filter((r) => r.url === "/e2e/target" && r.purpose === "prefetch").length, 1);

  // Save-Data: nothing ahead.
  await page.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true }));
  await page.goto("/e2e/links");
  from = proxy.log.length;
  await page.hover("#ok");
  await settle();
  assert.equal(since(from).filter((r) => r.purpose === "prefetch").length, 0, "Save-Data");
  await context.close();

  // The sign-in link still works once.
  const opened = await call(verifyLink);
  assert.equal(opened.status, 302);
  assert.match(cookiesOf(opened), /session_token=/);
  assert.deepEqual(problems, []);
});

test("moderation in place: approve, hide and delete in a row without a reload; one post for a double click", { timeout: 60_000 }, async () => {
  await comments("Eka", "Toka", "Kolmas", "Neljäs", "Viides");
  const context = await signedIn(await moderator());
  const page = await context.newPage();
  await page.goto("/admin/comments");
  await mark(page);
  assert.equal(await pending(page).count(), 5);

  // Approve the first by mouse: the row goes, the count follows, the message is said.
  let from = proxy.log.length;
  await pending(page).first().getByRole("button", { name: "Hyväksy" }).click();
  await page.getByText("Kommentti hyväksytty.").first().waitFor();
  assert.equal(await pending(page).count(), 4);
  assert.match(await page.locator(".kb-tab[aria-current=page] .kb-count").innerText(), /^4$/);
  assert.match(await page.locator(".kb-tab", { hasText: "Näkyvissä" }).innerText(), /1/);
  assert.equal(await kept(page), true, "no reload");
  assert.equal(new URL(page.url()).search, "?done=approve");
  // One request: the post (the redirect back was followed on the server).
  assert.deepEqual(since(from).filter((r) => r.method !== "GET" || r.url.startsWith("/admin")).map((r) => `${r.method} ${r.url}`), ["POST /admin/comments/1/approve"]);
  // Focus went to the same button in the row that took its place.
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Hyväksy");
  assert.equal(await page.evaluate(() => document.activeElement?.closest("form")?.getAttribute("action")), "/admin/comments/2/approve");
  await page.waitForFunction(() => document.querySelector("[aria-live=polite].sr-only")?.textContent === "Kommentti hyväksytty.");

  // Keyboard only: Enter on the focused button, twice in a row.
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll('[data-kb-region="comments"] tbody tr').length === 3);
  assert.equal(await page.evaluate(() => document.activeElement?.closest("form")?.getAttribute("action")), "/admin/comments/3/approve");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll('[data-kb-region="comments"] tbody tr').length === 2);
  // Tab to the row's hide button and use it.
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Piilota");
  await page.keyboard.press("Enter");
  await page.getByText("Kommentti piilotettu.").first().waitFor();
  assert.equal(await pending(page).count(), 1);
  assert.equal(await page.evaluate(() => document.activeElement?.textContent?.trim()), "Piilota");

  // A double click posts once.
  from = proxy.log.length;
  proxy.delay = 150;
  await pending(page).first().getByRole("button", { name: "Hyväksy" }).dblclick();
  await page.getByText("Ei hyväksyttävää.").first().waitFor();
  proxy.delay = 0;
  assert.equal(since(from).filter((r) => r.method === "POST").length, 1);
  // The emptied list: focus falls back to the region.
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-kb-region")), "comments");

  // Delete asks first; cancel keeps the row, confirm deletes it in place.
  await page.locator(".kb-tab", { hasText: "Näkyvissä" }).click();
  await page.waitForURL(/status=visible/);
  const visible = await pending(page).count();
  await pending(page).first().getByRole("button", { name: "Poista" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Peruuta" }).click();
  assert.equal(await pending(page).count(), visible);
  await pending(page).first().getByRole("button", { name: "Poista" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Poista" }).click();
  await page.getByText("Kommentti poistettu.").first().waitFor();
  assert.equal(await pending(page).count(), visible - 1);
  assert.equal(await kept(page), true, "still no reload");
  assert.deepEqual(
    (app.db.prepare("SELECT action FROM _kamubase_audit WHERE action LIKE 'comment.%' ORDER BY id").all() as { action: string }[]).map((a) => a.action),
    ["comment.approve", "comment.approve", "comment.approve", "comment.hide", "comment.approve", "comment.delete"],
  );
  await context.close();
  assert.deepEqual(problems, []);
});

test("back and forward after partial updates; tabs and search keep the address", { timeout: 60_000 }, async () => {
  await comments("Kuudes", "Seitsemäs");
  const context = await signedIn(await moderator());
  const page = await context.newPage();
  await page.goto("/admin/comments");
  await mark(page);
  const current = () => page.locator(".kb-tab[aria-current=page] span").first().innerText();
  await page.locator(".kb-tab", { hasText: "Piilotetut" }).click();
  await page.waitForURL(/status=hidden/);
  assert.equal(await current(), "Piilotetut");
  await page.locator(".kb-tab", { hasText: "Näkyvissä" }).click();
  await page.waitForURL(/status=visible/);
  // Search: typed, Enter; the field keeps focus and what was typed.
  await page.getByRole("searchbox").fill("Kuudes");
  await page.getByRole("searchbox").press("Enter");
  await page.waitForURL(/q=Kuudes/);
  assert.equal(await page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.value), "Kuudes");
  await page.goBack();
  await page.waitForURL((u) => u.search === "?status=visible");
  await page.waitForFunction(() => (document.querySelector<HTMLInputElement>('input[name="q"]')?.value ?? "") === "");
  await page.goBack();
  await page.waitForURL(/status=hidden/);
  await page.waitForFunction(() => document.querySelector(".kb-tab[aria-current=page]")?.textContent?.startsWith("Piilotetut"));
  await page.goBack();
  await page.waitForURL((u) => u.pathname === "/admin/comments" && u.search === "");
  await page.waitForFunction(() => document.querySelector(".kb-tab[aria-current=page]")?.textContent?.startsWith("Odottavat"));
  assert.match(await page.locator('[data-kb-region="comments"]').innerText(), /Kuudes/);
  await page.goForward();
  await page.waitForFunction(() => document.querySelector(".kb-tab[aria-current=page]")?.textContent?.startsWith("Piilotetut"));
  assert.equal(await kept(page), true, "every step in the same document");
  // A reload of a pushed address is the same page from the server.
  await page.reload();
  assert.equal(await current(), "Piilotetut");
  await context.close();
  assert.deepEqual(problems, []);
});

test("the style guide's demo: validation error, server error, slow answer, redirect elsewhere", { timeout: 60_000 }, async () => {
  const context = await newContext();
  const page = await context.newPage();
  await page.goto("/_kamubase/styleguide/partial");
  await mark(page);
  // Validation: 400 with the region; focus on the field with the error.
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByText("Write the task first.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("name")), "title");
  assert.equal(await page.getByLabel("New task").getAttribute("aria-invalid"), "true");
  // Then right: the list and the page header change together.
  await page.getByLabel("New task").fill("Kirjoita testi");
  await page.getByLabel("New task").press("Enter");
  await page.locator(".alert section", { hasText: "Task added." }).waitFor();
  await page.getByRole("cell", { name: "Kirjoita testi" }).waitFor();
  assert.match(await page.locator(".kb-page-description").innerText(), /^3 open of 4\./);
  // Server error: a toast, the page as it was.
  const before = await page.locator('[data-kb-region="sg-tasks"]').innerHTML();
  await page.getByRole("button", { name: "Server error" }).click();
  await page.locator(".kb-toast[data-tone=danger]").waitFor();
  assert.equal(await page.locator('[data-kb-region="sg-tasks"]').innerHTML(), before);
  // A slow answer: the button is busy, a second click does nothing, the region dims.
  const slow = page.getByRole("button", { name: "Slow answer (1.5 s)" });
  await slow.click();
  assert.equal(await slow.getAttribute("aria-busy"), "true");
  await page.locator('[data-kb-region="sg-tasks"][data-kb-loading]').waitFor();
  await slow.click({ force: true });
  await page.locator(".alert section", { hasText: "Saved, slowly." }).waitFor();
  assert.equal(await kept(page), true);
  // A redirect elsewhere is a navigation.
  await page.getByRole("button", { name: "Redirect elsewhere" }).click();
  await page.waitForURL((u) => u.pathname === "/_kamubase/styleguide");
  await page.getByRole("heading", { level: 1, name: "Style guide" }).waitFor();
  await context.close();
  assert.deepEqual(problems.filter((p) => !expectedStatus(p)), []);
  problems.length = 0;
});

test("without JavaScript the same forms post and the page loads again", { timeout: 60_000 }, async () => {
  const [id] = await comments("Ilman skriptiä");
  const context = await signedIn(await moderator(), { javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto("/admin/comments");
  const from = proxy.log.length;
  await page.locator(`form[action="/admin/comments/${id}/approve"] button`).click();
  await page.waitForURL(/done=approve/);
  await page.getByText("Kommentti hyväksytty.").first().waitFor();
  assert.deepEqual(
    since(from).filter((r) => r.url.startsWith("/admin")).map((r) => `${r.method} ${r.url}`),
    [`POST /admin/comments/${id}/approve`, "GET /admin/comments?done=approve"],
  );
  // Links are plain links.
  await page.locator(".kb-tab", { hasText: "Näkyvissä" }).click();
  await page.waitForURL(/status=visible/);
  // The demo's validation error is a 400 page with the field marked.
  await page.goto("/_kamubase/styleguide/partial");
  await page.getByRole("button", { name: "Add" }).click();
  await page.getByText("Write the task first.").waitFor();
  await context.close();
  assert.deepEqual(problems.filter((p) => !expectedStatus(p)), []);
  problems.length = 0;
});

test("Basecoat's parts on a partial update, at 1280 and 390 px: a swapped-in row menu, the confirm dialog, the save bar", { timeout: 90_000 }, async () => {
  for (const viewport of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    const context = await newContext({ viewport });
    const page = await context.newPage();
    await page.goto("/_kamubase/styleguide/list");
    await mark(page);
    // A link tab updates the list region in place: the same document, the new address.
    await page.getByRole("link", { name: /Pending/ }).click();
    await page.waitForURL(/status=pending/);
    assert.equal(await kept(page), true, `${viewport.width}: no reload`);
    // The row menu came in with the region: basecoat.js started it (its MutationObserver), and it opens in full.
    const trigger = page.locator("tbody .dropdown-menu > button").first();
    await trigger.click();
    assert.equal(await trigger.getAttribute("aria-expanded"), "true");
    const item = page.getByRole("menuitem", { name: "Resend confirmation" }).first();
    await item.waitFor();
    const box = (await item.boundingBox())!;
    const atPoint = await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.closest("[role=menuitem]")?.textContent, [box.x + box.width / 2, box.y + box.height / 2]);
    assert.equal(atPoint, "Resend confirmation", `${viewport.width}: the menu is not clipped`);
    await page.keyboard.press("Escape");
    assert.equal(await trigger.getAttribute("aria-expanded"), "false");
    // The confirm flow from a menu item: Basecoat's alert dialog, Cancel goes back.
    await trigger.click();
    await page.getByRole("menuitem", { name: "Remove" }).first().click();
    const ask = page.getByRole("alertdialog");
    await ask.waitFor();
    assert.match(await ask.innerText(), /from the list\?/);
    await ask.getByRole("button", { name: "Peruuta" }).click();
    await ask.waitFor({ state: "hidden" });
    // Nothing wider than the screen.
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${viewport.width}: no sideways scroll on the list`);

    // The save bar: an edit shows it; leaving asks first.
    await page.goto("/_kamubase/styleguide/form");
    await page.getByLabel("Title").fill("Leivonnan jatkokurssi");
    await page.getByText("Unsaved changes").waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${viewport.width}: no sideways scroll on the form`);
    const asked = new Promise<string>((resolve) => page.once("dialog", (dialog) => (resolve(dialog.type()), void dialog.dismiss())));
    await page.evaluate(() => void (location.href = "/_kamubase/styleguide"));
    assert.equal(await asked, "beforeunload", `${viewport.width}: leaving with unsaved changes asks first`);
    await settle();
    assert.match(page.url(), /styleguide\/form/, `${viewport.width}: and stays when told to`);
    await context.close();
  }
  assert.deepEqual(problems, []);
});
