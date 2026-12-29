// Drives the website assistant in a real Chromium: the widget on a stand-in
// for the business's site (another origin, under a strict CSP), by keyboard,
// through an answer with its source, an action button and the contact form;
// then the role's pages and the preview. The model is a stub that speaks the
// provider's stream. Fails on any page error, CSP violation or console
// error. Screenshots at desktop and phone width, light and dark, go to
// $KAMUCHAT_E2E_SHOTS (default <tmp>/kamuchat-e2e).
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer, type Server } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { exampleTools } from "../../blueprints/assistant/src/assistant/example.ts";
import { createStore } from "../../blueprints/assistant/src/assistant/store.ts";
import { type Chat, createChat } from "../blueprint-apps.ts";

const shots = process.env.KAMUCHAT_E2E_SHOTS || join(tmpdir(), "kamuchat-e2e");
mkdirSync(shots, { recursive: true });
const OWNER = "omistaja@example.fi";
const KEEPER = "aino.esimerkki@example.fi";

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/** The stub model: searches first, then answers with the best passage; books and complaints go to the tools. */
function model(init: RequestInit): Response {
  const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string | null }[] };
  const last = body.messages.findLastIndex((m) => m.role === "user");
  const question = body.messages[last]!.content!;
  const tools = body.messages.slice(last + 1).filter((m) => m.role === "tool").map((m) => JSON.parse(m.content!) as { code: string; results?: { text: string }[]; result?: { bookings: { service: string; status: string }[] } });
  const call = (name: string, args: unknown) => ({ tool_calls: [{ index: 0, id: "c1", function: { name, arguments: JSON.stringify(args) } }] });
  let deltas: unknown[];
  if (/varaukseni|Peru varaus/.test(question)) {
    // The visitor's own bookings: the example tools.
    if (!tools.length) deltas = [/Peru/.test(question) ? call("cancel_booking", { booking_id: 1 }) : call("my_bookings", {})];
    else if (tools[0]!.code === "SIGN_IN_REQUIRED") deltas = [{ content: "Kirjaudu sisään alla olevalla lomakkeella." }];
    else if (tools[0]!.code === "CONFIRMATION_SHOWN") deltas = [{ content: "Vahvista peruutus alla olevasta painikkeesta." }];
    else deltas = [{ content: `Sinulla on varaus: ${tools[0]!.result!.bookings.map((b) => `${b.service} (${b.status})`).join(", ")}.` }];
  } else if (!tools.length) deltas = [/varata/.test(question) ? call("show_action", { id: "varaa-aika" }) : /valittaa/.test(question) ? call("contact_human", { message: "Haluan valittaa värjäyksestä." }) : call("search_content", { query: question })];
  else if (/varata/.test(question)) deltas = [{ content: "Voit varata ajan alla olevasta painikkeesta." }];
  else if (/valittaa/.test(question)) deltas = [{ content: "Voit jättää viestin henkilökunnalle alla olevalla lomakkeella." }];
  else if (tools[0]!.results) deltas = (`${tools[0]!.results[0]!.text} [1]`.match(/[\s\S]{1,12}/g) ?? []).map((content) => ({ content }));
  else if (tools.some((t) => t.code === "NOTED")) deltas = [{ content: "Minulla ei ole tästä tietoa. Voit ottaa yhteyttä henkilökuntaan." }];
  else deltas = [call("mark_unanswered", { reason: "missing" })];
  const lines = [...deltas.map((delta) => ({ choices: [{ delta }] })), { choices: [], usage: { prompt_tokens: 800, completion_tokens: 60 } }].map((d) => `data: ${JSON.stringify(d)}\n\n`);
  return new Response(`${lines.join("")}data: [DONE]\n\n`, { headers: { "content-type": "text/event-stream" } });
}

let app: Chat;
let site: Server;
let base: string;
let siteBase: string;
let browser: Browser;
let dataDir: string;
const mail: { to: string; subject: string; text: string; replyTo?: string }[] = [];
const problems: string[] = [];

before(async () => {
  const [port, sitePort] = [await freePort(), await freePort()];
  base = `http://127.0.0.1:${port}`;
  // Another origin than the instance's: the widget's calls are real cross-origin requests.
  siteBase = `http://localhost:${sitePort}`;
  dataDir = mkdtempSync(join(tmpdir(), "kamuchat-e2e-"));
  app = await createChat({
    config: { dataDir, port, baseUrl: base, authSecret: "", trustedOrigins: [siteBase], instanceId: "", ownerEmails: [OWNER], limits: { "control panel link": { max: 100 }, "control panel link request": { max: 100 } } },
    env: { KAMUBASE_SITE_NAME: "Kampaamo Esimerkin avustaja", KB_SECRET_ASSISTANT_LLM_KEY: "sk-e2e" },
    sendEmail: async (m) => void mail.push(m),
    fetch: (async (_: RequestInfo | URL, init?: RequestInit) => model(init!)) as typeof fetch,
    tools: exampleTools,
  });
  const store = createStore(app.db);
  store.setConfig(1, {
    ...store.live().config,
    name: "Kampaamon avustaja",
    greeting: { fi: "Hei! Olen Kampaamo Esimerkin tekoälyavustaja. Kysy hinnoista tai aukioloajoista." },
    suggestions: { fi: ["Mitä naisten hiustenleikkaus maksaa?", "Milloin olette auki?"] },
    handoff: { email: "info@example.fi", phone: "+358 40 1234567", url: "", form: true, when: "" },
    actions: [{ id: "varaa-aika", label: { fi: "Varaa aika" }, url: `${siteBase}/ajanvaraus`, when: "booking" }],
    appearance: { color: "#0f766e", textColor: "#ffffff", logo: "", position: "right" },
    privacyUrl: `${siteBase}/tietosuoja`,
  });
  store.putDocument(1, { slug: "hinnat", title: "Hinnat", body: "# Hinnat\n\nNaisten hiustenleikkaus maksaa 45 €. Miesten hiustenleikkaus maksaa 32 €.", source_url: `${siteBase}/hinnat` });
  store.putDocument(1, { slug: "aukiolo", title: "Aukioloajat", body: "# Aukioloajat\n\nOlemme auki arkisin klo 9-18 ja lauantaisin klo 10-15." });
  // The person who looks after the assistant: a user with the role (a superadmin gives it in the control panel).
  app.db.exec(`INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('e2e-aino', 'Aino Esimerkki', '${KEEPER}', 1, '2026-01-10T09:00:00.000Z', '2026-01-10T09:00:00.000Z');
    INSERT INTO _kamubase_roles (user_id, role) VALUES ('e2e-aino', 'assistant');
    INSERT INTO assistant_example_bookings (id, user_id, service, starts_at) VALUES (1, 'e2e-aino', 'Naisten hiustenleikkaus', '2099-03-16T12:00:00.000Z');`);
  app.listen();

  // The business's site: a page with the one script tag, under a CSP that allows the instance and nothing inline.
  site = createHttpServer((req, res) => {
    res.writeHead(200, {
      "content-type": "text/html; charset=utf-8",
      "content-security-policy": `default-src 'self'; script-src ${base}; style-src 'self' ${base}; connect-src ${base}; img-src 'self' ${base}`,
    });
    res.end(
      `<!doctype html><html lang="fi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kampaamo Esimerkki</title></head>` +
        `<body><main><h1>Kampaamo Esimerkki</h1><p>Tervetuloa. <a href="/hinnat">Hinnat</a></p></main><script src="${base}/assistant.js" defer></script></body></html>`,
    );
  });
  await new Promise<void>((resolve) => site.listen(sitePort, "127.0.0.1", resolve));
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  site?.close();
  app?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

async function newContext(options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  const context = await browser.newContext({ locale: "fi-FI", ...options });
  await context.exposeFunction("__cspViolation", (text: string) => problems.push(`CSP: ${text}`));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => (window as unknown as { __cspViolation(t: string): void }).__cspViolation(`${e.violatedDirective} ${e.blockedURI}`));
  });
  context.on("page", (page: Page) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") problems.push(`console: ${msg.text()} (${page.url()})`);
    });
    page.on("pageerror", (err) => problems.push(`pageerror: ${err.message} (${page.url()})`));
  });
  return context;
}

const noProblems = () => {
  assert.deepEqual(problems, []);
};

test("a visitor asks by keyboard: the answer streams with its source, a button and the contact form follow, and the chat survives a page change", async () => {
  const context = await newContext({ viewport: { width: 1280, height: 860 } });
  const page = await context.newPage();
  await page.goto(`${siteBase}/`);

  // Closed: one button, named as an AI assistant, reachable by Tab.
  const launcher = page.getByRole("button", { name: "Kysy avustajalta" });
  await launcher.waitFor();
  assert.equal(await launcher.getAttribute("aria-expanded"), "false");
  await page.screenshot({ path: join(shots, "site-closed-desktop.png") });
  await page.keyboard.press("Tab"); // the page's own link
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  const panel = page.locator("#ka-panel");
  await panel.waitFor({ state: "visible" });
  assert.equal(await panel.getAttribute("aria-label"), "Kampaamon avustaja");
  await page.getByText("Tekoälyavustaja", { exact: true }).waitFor();
  // A new visitor starts from the home view: the greeting and the questions to start from, in a small window.
  await page.locator(".ka-home-greeting", { hasText: "Hei! Olen Kampaamo Esimerkin tekoälyavustaja." }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Takaisin" }).count(), 0, "no way back from the home view");
  const homeWidth = (await panel.boundingBox())!.width;
  await page.getByText("Vastaukset tuottaa tekoäly. Tarkista tärkeät tiedot.").waitFor();
  assert.equal(await page.getByRole("link", { name: "Tietosuoja" }).getAttribute("href"), `${siteBase}/tietosuoja`);
  // The home view has no question field: its one button into the chat has the focus.
  const input = page.getByRole("textbox", { name: "Kysymys" });
  assert.equal(await input.count(), 0, "no question field in the home view");
  const enter = page.getByRole("button", { name: "Aloita keskustelu" });
  assert.ok(await enter.evaluate((el) => (el.getRootNode() as ShadowRoot).activeElement === el), "the button into the chat is focused when the widget opens");
  // The business's colour comes from the stylesheet, not an inline style.
  assert.equal(await enter.evaluate((el) => getComputedStyle(el).backgroundColor), "rgb(15, 118, 110)");
  await page.screenshot({ path: join(shots, "site-open-desktop.png") });

  // A suggested question: the answer, its source as a link, and one announcement for a screen reader.
  await page.getByRole("button", { name: "Mitä naisten hiustenleikkaus maksaa?" }).click();
  await page.locator(".ka-bot .ka-bubble", { hasText: "Naisten hiustenleikkaus maksaa 45 €. Miesten hiustenleikkaus maksaa 32 €." }).waitFor();
  const source = page.locator(".ka-sources a");
  await source.waitFor();
  assert.deepEqual([await source.textContent(), await source.getAttribute("href")], ["Hinnat", `${siteBase}/hinnat`]);
  await page.locator(".ka-sr[aria-live=polite]", { hasText: "maksaa 45 €" }).waitFor({ state: "attached" });
  assert.equal(await page.locator(".ka-bot .ka-bubble", { hasText: "[1]" }).count(), 0, "no citation mark is shown");
  assert.equal(await page.locator(".ka-suggestions").count(), 0, "the suggestions go once a question is asked");
  // Asking moved on to the chat, in a larger window, with a way back.
  await page.waitForTimeout(400);
  assert.ok((await panel.boundingBox())!.width > homeWidth, "the chat is wider than the home view");
  await page.getByRole("button", { name: "Takaisin" }).waitFor();
  const focused = (locator: typeof input) => locator.evaluate((el) => (el.getRootNode() as ShadowRoot).activeElement === el);
  assert.ok(await focused(input), "the question field has the focus after the home view's question");

  // Typed and sent with Enter: one of the business's own buttons.
  await input.fill("Haluan varata ajan");
  await page.keyboard.press("Enter");
  const action = page.getByRole("link", { name: "Varaa aika" });
  await action.waitFor();
  assert.equal(await action.getAttribute("href"), `${siteBase}/ajanvaraus`);

  // A person is offered: the drafted message under the answer, sent only by the visitor.
  await input.fill("Värjäys epäonnistui, haluan valittaa");
  await page.keyboard.press("Enter");
  await page.locator(".ka-draft-text", { hasText: "Haluan valittaa värjäyksestä." }).waitFor();
  assert.equal(await page.locator(".ka-contact").count(), 0, "no form inside the conversation");
  await page.screenshot({ path: join(shots, "site-contact-draft.png") });
  // The message form is a view of its own, with the draft in it.
  await page.getByRole("button", { name: "Tarkista ja lähetä" }).click();
  const message = page.locator(".ka-contact textarea");
  await message.waitFor();
  assert.equal(await message.inputValue(), "Haluan valittaa värjäyksestä.");
  assert.equal(await input.count(), 0, "no question field in the message view");
  await page.getByText("Viestin käsittelee ihminen.").waitFor();
  assert.equal(mail.length, 0, "nothing is sent before the visitor sends");
  await page.screenshot({ path: join(shots, "site-contact-desktop.png") });
  await page.locator(".ka-contact input[type=email]").fill("maija.mallikas@example.fi");
  await page.locator(".ka-contact").getByRole("button", { name: "Lähetä viesti" }).click();
  // Back in the conversation, with the draft replaced by the confirmation.
  await page.getByText("Viesti on lähetetty henkilökunnalle.").first().waitFor();
  assert.equal(await page.locator(".ka-draft").count(), 0);
  assert.ok(await focused(input), "the question field has the focus after the message is sent");
  assert.deepEqual([mail[0]!.to, mail[0]!.replyTo], ["info@example.fi", "maija.mallikas@example.fi"]);
  assert.match(mail[0]!.text, /Haluan valittaa värjäyksestä\./);

  // A question the content cannot answer: said so, with the ways to reach the staff.
  await input.fill("Teettekö ripsienpidennyksiä?");
  await page.keyboard.press("Enter");
  await page.locator(".ka-bot .ka-bubble", { hasText: "Minulla ei ole tästä tietoa." }).waitFor();
  await page.locator(".ka-handoff a", { hasText: "+358 40 1234567" }).last().waitFor();

  // Another page of the site: the chat is still there.
  await page.goto(`${siteBase}/hinnat`);
  await page.locator(".ka-user .ka-bubble", { hasText: "Haluan varata ajan" }).waitFor();
  await page.locator(".ka-bot .ka-bubble", { hasText: "Naisten hiustenleikkaus maksaa 45 €." }).waitFor();

  // Escape closes it and the focus goes back to the button.
  await page.getByRole("textbox", { name: "Kysymys" }).focus();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  const reopen = page.getByRole("button", { name: "Kysy avustajalta" });
  assert.ok(await reopen.evaluate((el) => (el.getRootNode() as ShadowRoot).activeElement === el), "focus returns to the launcher");
  await context.close();
  noProblems();
});

for (const view of [
  { name: "phone-light", viewport: { width: 390, height: 844 }, colorScheme: "light" as const },
  { name: "phone-dark", viewport: { width: 390, height: 844 }, colorScheme: "dark" as const },
  { name: "desktop-dark", viewport: { width: 1280, height: 860 }, colorScheme: "dark" as const },
]) {
  test(`the widget at ${view.name}: opens, answers, nothing wider than the screen`, async () => {
    const context = await newContext({ viewport: view.viewport, colorScheme: view.colorScheme });
    const page = await context.newPage();
    await page.goto(`${siteBase}/`);
    await page.getByRole("button", { name: "Kysy avustajalta" }).click();
    await page.getByRole("button", { name: "Aloita keskustelu" }).click();
    await page.getByRole("textbox", { name: "Kysymys" }).fill("Milloin olette auki?");
    await page.getByRole("button", { name: "Lähetä" }).click();
    await page.locator(".ka-bot .ka-bubble", { hasText: "Olemme auki arkisin klo 9-18" }).waitFor();
    const box = (await page.locator("#ka-panel").boundingBox())!;
    assert.ok(box.x >= 0 && box.x + box.width <= view.viewport.width + 0.5, `the panel fits the width (${box.x} + ${box.width})`);
    assert.ok(box.y >= 0 && box.y + box.height <= view.viewport.height + 0.5, `the panel fits the height (${box.y} + ${box.height})`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false, "the page does not scroll sideways");
    await page.screenshot({ path: join(shots, `site-answer-${view.name}.png`) });
    await context.close();
    noProblems();
  });
}

test("the widget does nothing on a site that is not the business's", async () => {
  const context = await browser.newContext({ locale: "fi-FI" });
  const page = await context.newPage();
  const refused: string[] = [];
  page.on("requestfailed", (r) => void (r.url().includes("/api/assistant/") && refused.push(new URL(r.url()).pathname)));
  // The same page from an origin the instance does not trust: the browser's CORS check refuses the call.
  await page.goto(siteBase.replace("localhost", "127.0.0.1"));
  for (let i = 0; i < 50 && !refused.length; i++) await page.waitForTimeout(100);
  assert.deepEqual(refused, ["/api/assistant/config"]);
  await page.waitForTimeout(2000);
  assert.equal(await page.getByRole("button", { name: "Kysy avustajalta" }).count(), 0, "no chat button");
  assert.equal(await page.locator("kamu-assistant").isVisible(), false);
  await context.close();
});

test("the role's holder sees what was asked, the question nobody could answer and the contact request, and tries the preview", async () => {
  const context = await newContext({ viewport: { width: 1280, height: 860 }, baseURL: base });
  const page = await context.newPage();
  await page.goto("/admin/assistant");
  await page.waitForURL(`${base}/sign-in?next=%2Fadmin%2Fassistant`);
  await page.getByLabel("Sähköpostiosoite").first().fill(KEEPER);
  await page.getByRole("button", { name: "Jatka" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  const sent = [...mail].reverse().find((m) => m.to === KEEPER && m.text.includes("/auth/magic-link/verify"))!;
  await page.goto(/^(https?:\/\/\S+)$/m.exec(sent.text)![1]!);
  await page.waitForURL(`${base}/admin/assistant`);

  await page.goto("/admin/assistant");
  await page.getByRole("heading", { level: 1 }).waitFor();
  await page.screenshot({ path: join(shots, "admin-home-desktop.png"), fullPage: true });
  await page.goto("/admin/assistant/unanswered");
  await page.getByText("Teettekö ripsienpidennyksiä?").first().waitFor();
  await page.screenshot({ path: join(shots, "admin-unanswered-desktop.png"), fullPage: true });
  await page.goto("/admin/assistant/contacts");
  await page.getByText("maija.mallikas@example.fi").first().waitFor();
  await page.goto("/admin/assistant/conversations");
  // The newest conversation first: the phone-width visitor's.
  await page.locator('main a[href^="/admin/assistant/conversations/"]').first().click();
  await page.getByText("Milloin olette auki?").first().waitFor();
  await page.getByText("Olemme auki arkisin klo 9-18").first().waitFor();
  await page.screenshot({ path: join(shots, "admin-conversation-desktop.png"), fullPage: true });
  await page.goto("/admin/assistant/install");
  await page.getByText(`<script src="${base}/assistant.js" defer></script>`).waitFor();

  // The preview: the widget on the instance's own page, already open.
  await page.goto("/admin/assistant/preview");
  await page.locator("#ka-panel").waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Aloita keskustelu" }).click();
  await page.getByRole("textbox", { name: "Kysymys" }).fill("Mitä miesten hiustenleikkaus maksaa?");
  await page.keyboard.press("Enter");
  await page.locator(".ka-bot .ka-bubble", { hasText: "Miesten hiustenleikkaus maksaa 32 €." }).waitFor();
  await page.screenshot({ path: join(shots, "admin-preview-desktop.png") });
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM assistant_conversations WHERE preview = 1").get() as { n: number }).n, 1);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/admin/assistant");
  await page.screenshot({ path: join(shots, "admin-home-phone.png"), fullPage: true });
  await context.close();
  noProblems();
});

test("the instance's own page explains the assistant and opens the chat; there a visitor signs in with the mailed code, sees their own booking and cancels it with the button", async () => {
  const context = await newContext({ viewport: { width: 1280, height: 860 }, baseURL: base });
  const page = await context.newPage();
  await page.goto("/");
  // The page says what the assistant is; the chat is the widget in its corner, opened from the page's own button too.
  await page.getByRole("heading", { name: "Näin se toimii" }).waitFor();
  await page.getByRole("button", { name: "Kysy avustajalta" }).waitFor();
  await page.screenshot({ path: join(shots, "front-desktop.png") });
  await page.getByRole("button", { name: "Avaa keskustelu" }).click();
  await page.getByRole("button", { name: "Aloita keskustelu" }).click();
  const input = page.getByRole("textbox", { name: "Kysymys" });
  await input.waitFor();
  // Answers are looked for in the conversation: the hidden status region repeats a finished answer for screen readers.
  const said = page.getByRole("log", { name: "Keskustelu" });

  // Asked without an account: a button to sign in, not the bookings.
  await input.fill("Mitkä ovat varaukseni?");
  await input.press("Enter");
  await said.getByText("Kirjaudu sisään alla olevalla lomakkeella.").waitFor();
  // Signing in is a view of its own: the question field is gone while it is open.
  await page.getByRole("button", { name: "Kirjaudu sisään" }).click();
  const form = page.locator(".ka-signin-form");
  await form.waitFor();
  assert.equal(await input.count(), 0, "no question field in the sign-in view");
  await form.getByLabel("Sähköposti", { exact: true }).fill(KEEPER);
  const before = mail.length;
  await form.getByRole("button", { name: "Lähetä koodi" }).click();
  await form.getByLabel("Koodi sähköpostista").waitFor();
  await form.getByText(KEEPER).waitFor();
  await page.screenshot({ path: join(shots, "signin-code.png") });
  // The sixth digit signs in: no button to press.
  const code = /\b(\d{6})\b/.exec(mail.slice(before).find((m) => m.to === KEEPER)!.text)![1]!;
  await form.getByLabel("Koodi sähköpostista").fill(code);

  // Signed in: the same question is asked again and now answered from her own records.
  await said.getByText("Sinulla on varaus: Naisten hiustenleikkaus (booked).").waitFor();
  await page.getByText(`Kirjautunut: ${KEEPER}`).waitFor();
  assert.equal(await form.count(), 0, "the form is gone");

  // A change: the button says what will be done, and only pressing it does it.
  await input.fill("Peru varaus");
  await input.press("Enter");
  const card = page.locator(".ka-confirm").last();
  await card.getByText(/^Perutaanko varaus: Naisten hiustenleikkaus, .+\?$/).waitFor();
  const status = () => (app.db.prepare("SELECT status FROM assistant_example_bookings WHERE id = 1").get() as { status: string }).status;
  assert.equal(status(), "booked");
  await page.screenshot({ path: join(shots, "signed-in-confirm.png") });
  await card.getByRole("button", { name: "Vahvista" }).click();
  await said.getByText(/^Varaus on peruttu: Naisten hiustenleikkaus/).waitFor();
  assert.equal(status(), "cancelled");
  assert.equal(await card.getByRole("button").count(), 0, "the button is spent");
  await page.screenshot({ path: join(shots, "signed-in-done.png") });

  await page.getByRole("button", { name: "Kirjaudu ulos" }).click();
  await page.getByText(`Kirjautunut: ${KEEPER}`).waitFor({ state: "detached" });
  noProblems();
  await context.close();
});
