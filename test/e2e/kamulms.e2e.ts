// Drives the kamulms pages in a real Chromium: anonymous browsing, magic-link
// sign-in, a teacher given the role in the control plane signing in like a student, course building in the admin shell with a real
// video upload, a YouTube link and a lesson file, a buy button, an invite, and a student working through a sequential course
// to its certificate. Fails on any console error,
// page error or CSP violation.
//   pnpm test:e2e   (screenshots go to $KAMULMS_E2E_SHOTS, default <tmp>/kamulms-e2e)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpsServer, type Server as HttpsServer } from "node:https";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { after, before, test } from "node:test";
import { type Browser, type BrowserContext, chromium, type Page } from "playwright-core";
import { createLms, type Lms } from "../blueprint-apps.ts";
import { selfSigned } from "../smtp-helpers.ts";

interface Mail {
  to: string;
  subject: string;
  text: string;
}

const shots = process.env.KAMULMS_E2E_SHOTS || join(tmpdir(), "kamulms-e2e");
mkdirSync(shots, { recursive: true });

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

let app: Lms;
let base: string;
let browser: Browser;
let youtube: HttpsServer;
const mail: Mail[] = [];
const problems: string[] = [];
const temp: string[] = [];

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  app = await createLms({
    config: {
      dataDir: temp[temp.push(mkdtempSync(join(tmpdir(), "kamulms-e2e-"))) - 1]!,
      port,
      baseUrl: base,
      authSecret: "",
      trustedOrigins: [],
      instanceId: "",
      // The superadmin, named by the platform; the teacher is a user it gives the role to.
      ownerEmails: ["omistaja@example.fi"],
    },
    env: { KAMUBASE_SITE_NAME: "Leipomokoulu" },
    sendEmail: async (m) => void mail.push(m),
  });
  app.listen();
  // The embedded player never reaches YouTube: www.youtube-nocookie.com
  // resolves to a stand-in page here. (Not page.route: intercepting requests
  // makes Chromium abort the pages' view transitions.)
  const pair = selfSigned("www.youtube-nocookie.com", "DNS:www.youtube-nocookie.com");
  youtube = createHttpsServer(pair, (_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    res.end("<!doctype html><title>stub</title><p>stub player</p>");
  });
  const ytPort = await freePort();
  await new Promise<void>((resolve) => youtube.listen(ytPort, "127.0.0.1", resolve));
  browser = await chromium.launch({ args: [`--host-resolver-rules=MAP www.youtube-nocookie.com 127.0.0.1:${ytPort}`] });
});

after(async () => {
  await browser?.close();
  app?.close();
  youtube?.close();
  for (const dir of temp) rmSync(dir, { recursive: true, force: true });
});

/** A browser context that records console errors, page errors and CSP violations. */
async function newContext(options: Parameters<Browser["newContext"]>[0] = {}): Promise<BrowserContext> {
  // The stand-in YouTube has a throwaway certificate (see before()).
  // Finnish pages: Chromium's own Accept-Language (en-US) would pick English, which the switch test below covers.
  const context = await browser.newContext({ baseURL: base, ignoreHTTPSErrors: true, locale: "fi-FI", ...options });
  await context.exposeFunction("__cspViolation", (text: string) => problems.push(`CSP: ${text}`));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) =>
      (window as unknown as { __cspViolation(t: string): void }).__cspViolation(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  context.on("page", watch);
  return context;
}

function watch(page: Page) {
  page.on("console", (msg) => {
    if (msg.type() === "error") problems.push(`console: ${msg.text()} (${page.url()})`);
  });
  // A view transition the browser gave up (a resize mid-navigation) is not a fault of the page.
    page.on("pageerror", (err) => {
      if (/Transition was (aborted|skipped)/.test(err.message)) return;
      problems.push(`pageerror: ${err.message} (${page.url()})`);
    });
  page.on("dialog", (dialog) => void dialog.accept());
}

const VIEWS = [
  { name: "desktop", viewport: { width: 1280, height: 860 } },
  { name: "phone", viewport: { width: 360, height: 780 } },
] as const;

/**
 * The public header (the repo's src/site/shell.ts) is one row, and its inner
 * width is the site width on every page. A course page's column is that
 * width; a narrower page (the account page) has its column centred inside it.
 */
async function headerFits(page: Page, where: string, column: "site" | "narrower" = "site") {
  const box = await page.evaluate(() => {
    const bar = document.querySelector(".kb-topbar")!.getBoundingClientRect();
    const inner = document.querySelector(".kb-topbar-inner")!.getBoundingClientRect();
    const main = document.querySelector(".kb-page-main")!.getBoundingClientRect();
    const rows = new Set([...document.querySelectorAll(".kb-topbar-inner > *")].map((el) => { const r = el.getBoundingClientRect(); return Math.round((r.top + r.bottom) / 16); }));
    return { bar: bar.height, rows: rows.size, inner: [inner.left, inner.right], main: [main.left, main.right], overflow: document.documentElement.scrollWidth - window.innerWidth };
  });
  assert.ok(box.bar <= 64 && box.rows === 1, `header in one row at ${where}: ${JSON.stringify(box)}`);
  const width = page.viewportSize()!.width;
  const inner = box.inner.map(Math.round);
  if (width >= 1100) assert.equal(inner[1]! - inner[0]!, 1024, `the header is the site width (64rem) at ${where}: ${JSON.stringify(box)}`);
  if (column === "site") assert.deepEqual(box.main.map(Math.round), inner, `header and column line up at ${where}`);
  else {
    const [left, right] = box.main.map(Math.round) as [number, number];
    assert.ok(left >= inner[0]! && right <= inner[1]! && Math.abs(left - inner[0]! - (inner[1]! - right)) <= 1, `the column sits centred under the header at ${where}: ${JSON.stringify(box)}`);
  }
  assert.ok(box.overflow <= 0, `no sideways scroll at ${where}: ${box.overflow}px`);
}

/** Opens the public header's account menu and picks an item. */
async function accountMenu(page: Page, item: string, role: "menuitem" | "menuitemradio" = "menuitem") {
  const bar = page.getByRole("banner");
  await bar.locator("#kb-account-trigger").click();
  await bar.getByRole(role, { name: item }).click();
}

/** Screenshots of the page as it is now, at both widths, light and dark. */
async function shoot(page: Page, name: string) {
  const size = page.viewportSize();
  // From the top: a sticky top bar is drawn where the page was scrolled to.
  await page.evaluate(() => window.scrollTo(0, 0));
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const view of VIEWS) {
      await page.setViewportSize(view.viewport);
      await page.screenshot({ path: join(shots, `${name}-${view.name}-${scheme}.png`), fullPage: true, animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  if (size) await page.setViewportSize(size);
}

/** Asks for a magic link on the open sign-in form and returns the link from the captured email. */
async function requestLink(page: Page, email: string): Promise<string> {
  const before = mail.length;
  await page.getByLabel("Sähköpostiosoite").fill(email);
  await page.getByRole("button", { name: "Lähetä kirjautumislinkki" }).click();
  await page.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  assert.equal(mail.length, before + 1);
  const m = mail.at(-1)!;
  assert.equal(m.to, email);
  return /^(http:\/\/\S+)$/m.exec(m.text)![1]!;
}

/** A tiny VP9 WebM made from screenshots with the ffmpeg build Playwright ships. */
async function makeVideo(): Promise<string> {
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), ".cache", "ms-playwright");
  const dir = readdirSync(cache).find((d) => d.startsWith("ffmpeg-"));
  assert.ok(dir, "no ffmpeg in the Playwright cache");
  const ffmpeg = join(cache, dir, "ffmpeg-linux");
  assert.ok(existsSync(ffmpeg), ffmpeg);
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  const frames: Buffer[] = [];
  for (const color of ["#1f3a5f", "#c0392b", "#27ae60", "#f1c40f", "#8e44ad", "#16a085"]) {
    await page.setContent(`<body style="margin:0;background:${color}"></body>`);
    frames.push(await page.screenshot({ type: "jpeg", quality: 80 }));
  }
  await page.close();
  const dir2 = mkdtempSync(join(tmpdir(), "kamulms-video-"));
  temp.push(dir2);
  const out = join(dir2, "oppitunti.webm");
  // This ffmpeg build has no pipe protocol, but image2pipe reads JPEGs concatenated in a file.
  const input = join(dir2, "frames.mjpeg");
  writeFileSync(input, Buffer.concat(frames));
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(ffmpeg, ["-loglevel", "error", "-f", "image2pipe", "-framerate", "3", "-c:v", "mjpeg", "-i", input, "-pix_fmt", "yuv420p", "-c:v", "libvpx-vp9", "-b:v", "50k", "-y", out]);
    let err = "";
    proc.stderr.on("data", (d) => (err += d));
    proc.on("error", reject);
    proc.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg ${code}: ${err}`))));
  });
  return out;
}

const LESSON_1_BODY = [
  "# Aluksi",
  "Tällä oppitunnilla käydään läpi **perusasiat** ja *välineet*.",
  "",
  "- jauhot",
  "- vesi",
  "",
  "1. Sekoita",
  "2. Leivo",
  "",
  "Lue lisää [Leipäsivulta](https://example.fi/leipa). Tämä [ei ole linkki](javascript:alert(1)).",
  "",
  "```",
  "<b>koodi ei ole HTML</b>",
  "```",
].join("\n");

test("kamulms pages in a real browser", { timeout: 180_000 }, async () => {
  const video = await makeVideo();

  // ---------- Anonymous, before any course exists ----------
  const anon = await newContext();
  const page = await anon.newPage();
  await page.goto("/");
  await page.getByText("Kursseja ei ole vielä julkaistu.").waitFor();
  assert.equal(await page.title(), "Leipomokoulu");
  assert.equal(await page.getByRole("banner").locator(".kb-brand .kb-brand-name").textContent(), "Leipomokoulu");
  // The header is the app's public shell: a sign-in link, and no teachers' door of its own.
  await page.getByRole("banner").getByRole("link", { name: "Kirjaudu" }).waitFor();
  assert.equal(await page.getByText("Opettajien kirjautuminen").count(), 0);
  assert.equal(await page.locator('a[href="/admin"]').count(), 0);
  // The watchers work: an inline style is a CSP violation, and console errors are caught.
  await page.evaluate(() => {
    const style = document.createElement("style");
    style.textContent = "body { color: red }";
    document.head.append(style);
    console.error("self-check");
  });
  await page.waitForTimeout(200);
  assert.ok(problems.some((p) => p.startsWith("CSP: style-src")), problems.join("\n"));
  assert.ok(problems.some((p) => p.includes("self-check")), problems.join("\n"));
  problems.length = 0;

  // ---------- The superadmin gives the teacher role by address in the control plane ----------
  const saCtx = await newContext();
  const cpPage = await saCtx.newPage();
  await cpPage.goto("/_/");
  await cpPage.getByLabel("Sähköpostiosoite").first().fill("omistaja@example.fi");
  await cpPage.getByRole("button", { name: "Jatka" }).click();
  await cpPage.getByRole("heading", { name: "Tarkista sähköpostisi" }).waitFor();
  await cpPage.goto(/^(http:\/\/\S+)$/m.exec(mail.filter((m) => m.to === "omistaja@example.fi").at(-1)!.text)![1]!);
  await cpPage.waitForURL(`${base}/_/`);
  await cpPage.goto("/_/users");
  await cpPage.getByLabel("Sähköpostiosoite").fill("ope@example.fi");
  await cpPage.getByLabel("Rooli").first().selectOption("teacher");
  await cpPage.getByRole("button", { name: "Kutsu", exact: true }).click();
  await cpPage.getByText("Kutsu on lähetetty.").waitFor();
  await shoot(cpPage, "lms-cp-users");

  // ---------- Teacher: the normal sign-in, back to the course pages ----------
  const teacherCtx = await newContext();
  const tp = await teacherCtx.newPage();
  await tp.goto("/admin/courses");
  await tp.waitForURL(/\/sign-in\?next=%2Fadmin%2Fcourses$/);
  await tp.getByLabel("Sähköpostiosoite").first().fill("ope@example.fi");
  await tp.getByRole("button", { name: "Lähetä kirjautumislinkki" }).click();
  await tp.getByRole("heading", { level: 2 }).first().waitFor();
  const teacherLink = /^(http:\/\/\S+)$/m.exec(mail.filter((m) => m.to === "ope@example.fi" && m.text.includes("/auth/magic-link/verify")).at(-1)!.text)![1]!;
  await tp.goto(teacherLink);
  await tp.waitForURL(`${base}/admin/courses`);
  await tp.getByText("Ei vielä kursseja").waitFor();
  await shoot(tp, "teacher-courses-empty");
  // The public pages lead a role-holder to the admin area through the account menu.
  await tp.goto("/");
  await tp.getByText("Kursseja ei ole vielä julkaistu.").waitFor();
  await headerFits(tp, "the teacher's front page");
  await tp.getByRole("banner").locator("#kb-account-trigger").click();
  await tp.getByRole("banner").getByRole("menuitem", { name: "Hallinta" }).waitFor();
  await tp.waitForTimeout(300);
  await tp.screenshot({ path: join(shots, "teacher-public-menu.png"), animations: "disabled" });
  await tp.setViewportSize({ width: 360, height: 780 });
  await tp.waitForTimeout(300);
  await tp.screenshot({ path: join(shots, "teacher-public-menu-phone.png"), animations: "disabled" });
  await tp.setViewportSize({ width: 1280, height: 720 });
  await tp.getByRole("banner").getByRole("menuitem", { name: "Hallinta" }).click();
  await tp.waitForURL(`${base}/admin`);
  await tp.getByText("Luo ensimmäinen kurssi").waitFor();
  await tp.locator(".kb-account .badge", { hasText: "Opettaja" }).waitFor();
  await shoot(tp, "teacher-home");
  // The teacher's account is a user account: the control plane is not theirs.
  await tp.goto("/_/users");
  await tp.waitForURL(`${base}/_/?next=%2F_%2Fusers`);
  await tp.goto("/admin");

  // A used link lands on the sign-in with a clear message.
  const reused = await newContext();
  const rp = await reused.newPage();
  await rp.goto(teacherLink);
  await rp.waitForURL(/\/sign-in\?/);
  await rp.getByText("Kirjautumislinkki on vanhentunut tai jo käytetty.").waitFor();
  await reused.close();
  await saCtx.close();

  // ---------- Teacher: build a course in the admin shell ----------
  await tp.locator(".kb-sidebar").getByRole("link", { name: "Kurssit" }).click();
  await tp.getByRole("link", { name: "Uusi kurssi" }).first().click();
  await tp.waitForURL(`${base}/admin/courses/new`);
  await tp.getByLabel("Nimi").fill("Leivonnan perusteet");
  await tp.getByLabel("Kuvaus").fill("Hiivataikinan perusteet kolmessa oppitunnissa.");
  await tp.getByLabel("Vain kutsutut ja ostaneet").check();
  await tp.getByLabel("Verkkokaupan tuotekoodi (SKU)").fill("LEIVONTA-1");
  await tp.getByLabel("Ostosivun osoite").fill("https://kauppa.example.fi/leivonta");
  await tp.getByLabel("Oppitunnit järjestyksessä").check();
  await tp.getByText("Tallentamattomia muutoksia").waitFor();
  await shoot(tp, "teacher-course-new");
  await tp.getByRole("button", { name: "Luo kurssi" }).click();
  await tp.waitForURL(/\/admin\/courses\/\d+\/lessons\?done=created$/);
  await tp.getByText("Kurssi luotu. Lisää seuraavaksi oppitunnit.").waitFor();
  await tp.getByText("Ei vielä oppitunteja").waitFor();
  const courseUrl = tp.url().replace(/\/lessons\?done=created$/, "");
  const lessonsUrl = `${courseUrl}/lessons`;

  for (const title of ["Taikina", "Esittely", "Uunissa"]) {
    await tp.goto(lessonsUrl);
    await tp.getByLabel("Oppitunnin nimi").fill(title);
    await tp.getByRole("button", { name: "Lisää", exact: true }).click();
    await tp.getByRole("heading", { level: 1, name: title }).waitFor();
  }
  // Reorder: Esittely first.
  await tp.goto(lessonsUrl);
  await tp.getByRole("row", { name: /Esittely/ }).getByRole("button", { name: "Siirrä ylös" }).click();
  await tp.getByText("Järjestys tallennettu.").waitFor();
  const order = await tp.locator("tbody .lms-row-link").allTextContents();
  assert.deepEqual(order, ["Esittely", "Taikina", "Uunissa"]);

  // Lesson 1: Markdown body, free preview.
  await tp.getByRole("link", { name: "Esittely", exact: true }).click();
  await tp.getByRole("heading", { level: 1, name: "Esittely" }).waitFor();
  await tp.getByLabel("Teksti").fill(LESSON_1_BODY);
  await tp.getByLabel("Ilmainen esikatselu").check();
  await tp.getByRole("button", { name: "Tallenna", exact: true }).click();
  await tp.getByText("Tallennettu.").waitFor();

  // Lesson 2: a real video, uploaded with progress, then attached.
  await tp.goto(lessonsUrl);
  await tp.getByRole("link", { name: "Taikina", exact: true }).click();
  await tp.getByRole("heading", { level: 1, name: "Taikina" }).waitFor();
  await tp.getByLabel("Teksti").fill("Taikinan teko.\nToinen rivi.");
  await tp.getByRole("button", { name: "Tallenna", exact: true }).click();
  await tp.getByText("Tallennettu.").waitFor();
  // The picker: the upload starts only once a file is chosen, and the chosen name shows.
  assert.equal(await tp.getByRole("button", { name: "Lataa video" }).isDisabled(), true);
  await tp.getByLabel("Valitse tiedosto", { exact: true }).setInputFiles(video);
  await tp.locator("#lms-video-file-name", { hasText: basename(video) }).waitFor();
  const putDone = tp.waitForResponse((r) => r.request().method() === "PUT" && r.url().includes("/_files/videos/"));
  await tp.getByRole("button", { name: "Lataa video" }).click();
  assert.equal((await putDone).status(), 200);
  await tp.getByText("Video ladattu.").waitFor();
  await tp.getByText("Oppitunnilla on video.").waitFor();
  await tp.getByRole("button", { name: "Poista video" }).waitFor();
  await shoot(tp, "teacher-lesson");

  // Lesson 3: a YouTube video by link, and a template to download.
  await tp.goto(lessonsUrl);
  await tp.getByRole("link", { name: "Uunissa", exact: true }).click();
  await tp.getByRole("heading", { level: 1, name: "Uunissa" }).waitFor();
  await tp.getByLabel("Linkki YouTube- tai Vimeo-videoon").fill("https://www.example.com/watch?v=dQw4w9WgXcQ");
  await tp.getByRole("button", { name: "Tallenna linkki" }).click();
  await tp.getByText("Linkki ei kelpaa.").waitFor();
  await tp.getByLabel("Linkki YouTube- tai Vimeo-videoon").fill("https://youtu.be/dQw4w9WgXcQ?si=abc");
  await tp.getByRole("button", { name: "Tallenna linkki" }).click();
  await tp.getByText("Videolinkki tallennettu.").waitFor();
  await tp.getByText("Video tulee palvelusta YouTube.").waitFor();
  await tp.frameLocator(".lms-embed iframe").frameLocator("iframe").getByText("stub player").waitFor();
  await tp.getByLabel("Valitse tiedostot").setInputFiles({ name: "Uunin lämpötilat.docx", mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", buffer: Buffer.from("PK pohja") });
  await tp.getByRole("button", { name: "Lisää tiedostot" }).click();
  await tp.getByText("Tiedostot lisätty.").waitFor();
  await tp.locator(".lms-files").getByText("Uunin lämpötilat.docx").waitFor();
  await shoot(tp, "teacher-lesson-embed");
  await tp.goto(lessonsUrl);
  await shoot(tp, "teacher-lessons");

  // Publish.
  await tp.goto(courseUrl);
  await tp.getByLabel("Julkaistu").check();
  await tp.getByRole("button", { name: "Tallenna", exact: true }).click();
  await tp.getByText("Tallennettu.").waitFor();
  assert.equal(await tp.getByLabel("Julkaistu").isChecked(), true);
  await shoot(tp, "teacher-course-details");

  // ---------- Anonymous: course list, free preview, locked lesson ----------
  await page.goto("/");
  await page.getByRole("link", { name: "Leivonnan perusteet" }).waitFor();
  await page.getByText("3 oppituntia").waitFor();
  await page.getByText("Kirjaudu nähdäksesi oppitunnit").waitFor();
  await page.screenshot({ path: join(shots, "course-list.png"), fullPage: true });
  await page.getByRole("link", { name: "Leivonnan perusteet" }).click();
  // For sale: one box with where to buy it; the lesson titles stay listed without repeating why.
  await page.getByText("Kurssi on myynnissä verkkokaupassa.").waitFor();
  assert.equal(await page.getByRole("link", { name: "Osta kurssi" }).getAttribute("href"), "https://kauppa.example.fi/leivonta");
  await page.locator(".lesson.locked", { hasText: "Taikina" }).waitFor();
  assert.equal(await page.locator(".lesson.locked .lock").count(), 0);
  await page.screenshot({ path: join(shots, "course-anon.png"), fullPage: true });
  await page.getByRole("link", { name: "Esittely" }).click();
  await page.getByRole("heading", { level: 1, name: "Esittely" }).waitFor();
  const prose = page.locator(".prose");
  await prose.locator("h2", { hasText: "Aluksi" }).waitFor();
  assert.equal(await prose.locator("strong").first().textContent(), "perusasiat");
  assert.equal(await prose.locator("em").first().textContent(), "välineet");
  assert.equal(await prose.locator("ul li").count(), 2);
  assert.equal(await prose.locator("ol li").count(), 2);
  assert.equal(await prose.locator("a").count(), 1);
  assert.equal(await prose.locator("a").getAttribute("href"), "https://example.fi/leipa");
  await prose.getByText("[ei ole linkki](javascript:alert(1))", { exact: false }).waitFor();
  assert.equal(await prose.locator("pre code").textContent(), "<b>koodi ei ole HTML</b>");
  assert.equal(await prose.locator("b").count(), 0);
  await page.getByText("Kirjaudu, niin voit merkitä oppitunnit tehdyiksi.").waitFor();
  // One breadcrumb line, and beside the lesson the course's lessons: this one marked, the closed ones locked.
  const trail = page.getByRole("main").getByRole("navigation", { name: "Murupolku" });
  assert.equal((await trail.innerText()).replace(/\s+/g, " ").trim(), "Leivonnan perusteet Oppitunti 1/3");
  assert.equal(await page.locator(".lesson-outline [aria-current=page]").textContent(), "Esittely");
  assert.equal(await page.locator(".lesson-outline .outline-item.locked").count(), 2);
  await page.screenshot({ path: join(shots, "lesson-preview.png"), fullPage: true });
  // The next lesson is locked for an anonymous visitor.
  await page.locator(".pager-next").getByText("Kirjaudu sisään avataksesi").waitFor();
  await page.goto(page.url().replace(/\/lessons\/\d+$/, "") + "/lessons/" + (await lessonIds())[1]);
  await page.getByText("Kurssi on myynnissä verkkokaupassa.").waitFor();
  await page.getByRole("link", { name: "Osta kurssi" }).waitFor();

  // ---------- Student: signed in but not enrolled ----------
  const studentCtx = await newContext();
  const sp = await studentCtx.newPage();
  const mediaStatuses: number[] = [];
  sp.on("response", (r) => {
    if (r.url().includes("/_files/videos/")) mediaStatuses.push(r.status());
  });
  await sp.goto("/courses/leivonnan-perusteet");
  await sp.getByRole("main").getByRole("link", { name: "Kirjaudu" }).click();
  const studentLink = await requestLink(sp, "oppilas@example.fi");
  await sp.goto(studentLink);
  await sp.waitForURL(/\/courses\/leivonnan-perusteet$/);
  await sp.getByText("Sinulla ei ole vielä tämän kurssin käyttöoikeutta.").waitFor();
  await sp.getByRole("link", { name: "Osta kurssi" }).waitFor();
  await shoot(sp, "student-course-for-sale");

  // ---------- Teacher invites the student ----------
  await tp.goto(`${courseUrl}/students`);
  await tp.getByText("Ei vielä opiskelijoita").waitFor();
  await tp.getByLabel("Sähköpostiosoite").fill("oppilas@example.fi");
  await tp.getByRole("button", { name: "Lähetä kutsu" }).click();
  await tp.getByText("Kutsu lähetetty.").waitFor();
  assert.match(mail.at(-1)!.subject, /Sinut on lisätty kurssille: Leivonnan perusteet/);
  const enrolment = tp.getByRole("row", { name: /oppilas@example\.fi/ });
  await enrolment.getByText("Kutsu").first().waitFor();
  await enrolment.getByText("0 / 3").waitFor();

  // ---------- Student works through the sequential course ----------
  await sp.reload();
  await sp.getByRole("link", { name: "Aloita kurssi" }).waitFor();
  await sp.locator(".lesson.locked", { hasText: "Taikina" }).getByText("Avautuu, kun edellinen oppitunti on tehty").waitFor();
  await sp.getByRole("link", { name: "Aloita kurssi" }).click();
  await sp.getByRole("heading", { level: 1, name: "Esittely" }).waitFor();
  await sp.locator(".pager-next").getByText("Avautuu, kun tämä oppitunti on tehty").waitFor();
  await sp.getByRole("button", { name: "Merkitse tehdyksi" }).click();
  await sp.getByText("Merkitty tehdyksi.").waitFor();
  await sp.locator(".pager-next").getByRole("link", { name: "Taikina" }).click();
  await sp.getByRole("heading", { level: 1, name: "Taikina" }).waitFor();

  // The video gets a working, gated source.
  await sp.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, undefined, { timeout: 15_000 });
  const src = await sp.locator("video").evaluate((v: HTMLVideoElement) => v.currentSrc);
  assert.match(src, /\/_files\/videos\/\d+\/\d+\/[0-9a-f]{16}\.webm\?/);
  assert.ok(!sp.url().includes("_files"), "the video URL is never in the page URL");
  assert.ok(mediaStatuses.length > 0 && mediaStatuses.every((s) => s === 200 || s === 206), JSON.stringify(mediaStatuses));
  await sp.locator("video").evaluate((v: HTMLVideoElement) => v.play());
  await sp.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) > 0.3, undefined, { timeout: 15_000 });
  await sp.screenshot({ path: join(shots, "lesson-video.png"), fullPage: true });
  // A URL that stopped working (as an expired one does): the player asks the API for a new one.
  const before = problems.length;
  await sp.locator("video").evaluate((v: HTMLVideoElement) => {
    v.src = v.currentSrc.replace(/sig=[^&]+/, "sig=expired");
  });
  await sp.waitForFunction(() => {
    const v = document.querySelector("video");
    return !!v && v.currentSrc.includes("sig=") && !v.currentSrc.includes("sig=expired") && v.readyState >= 2;
  }, undefined, { timeout: 15_000 });
  // The browser logs the refused request; that one is expected.
  const refused = problems.splice(before);
  assert.ok(refused.length > 0 && refused.every((p) => /status of 40[134]/.test(p)), refused.join("\n"));

  await sp.getByRole("button", { name: "Merkitse tehdyksi" }).click();
  await sp.getByText("Merkitty tehdyksi.").waitFor();
  await sp.locator(".pager-next").getByRole("link", { name: "Uunissa" }).waitFor();
  // Undoing locks the next lesson again.
  await sp.getByRole("button", { name: "Poista merkintä" }).click();
  await sp.locator(".pager-next").getByText("Avautuu, kun tämä oppitunti on tehty").waitFor();
  await sp.getByRole("button", { name: "Merkitse tehdyksi" }).click();
  await sp.locator(".pager-next").getByRole("link", { name: "Uunissa" }).click();
  await sp.getByRole("heading", { level: 1, name: "Uunissa" }).waitFor();
  // The YouTube video plays in the instance's player page; the template downloads.
  await sp.frameLocator(".video-embed iframe").frameLocator("iframe").getByText("stub player").waitFor();
  assert.match((await sp.frameLocator(".video-embed iframe").locator("iframe").getAttribute("src"))!, /^https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?rel=0$/);
  await sp.getByRole("heading", { level: 2, name: "Tiedostot" }).waitFor();
  const download = sp.waitForEvent("download");
  await sp.getByRole("link", { name: "Uunin lämpötilat.docx" }).click();
  assert.equal((await download).suggestedFilename(), "Uunin-lampotilat.docx");
  await shoot(sp, "lesson-embed");
  await sp.goto("/courses/leivonnan-perusteet");
  await sp.getByText("Tehty 2/3").waitFor();
  assert.equal(await sp.locator(".lesson.done").count(), 2, "done lessons carry a check");
  await shoot(sp, "student-course");
  await sp.getByRole("link", { name: "Jatka: Uunissa" }).waitFor();
  await sp.screenshot({ path: join(shots, "course-student.png"), fullPage: true });

  // The teacher sees the progress; revoke (asked first) and restore.
  await tp.reload();
  await enrolment.getByText("2 / 3").waitFor();
  await shoot(tp, "teacher-students");
  await enrolment.getByRole("button", { name: "Peru pääsy" }).click();
  await tp.getByRole("alertdialog").getByText("Perutaanko opiskelijan pääsy kurssille?").waitFor();
  await tp.getByRole("alertdialog").getByRole("button", { name: "Vahvista" }).click();
  await tp.getByText("Pääsy peruttu.").waitFor();
  await sp.reload();
  await sp.getByText("Sinulla ei ole vielä tämän kurssin käyttöoikeutta.").waitFor();
  await tp.getByRole("row", { name: /oppilas@example\.fi/ }).getByRole("button", { name: "Palauta" }).click();
  await tp.getByText("Pääsy palautettu.").waitFor();

  // The last lesson done: a certificate with the student's own name.
  await sp.goto("/courses/leivonnan-perusteet");
  await sp.getByRole("link", { name: "Jatka: Uunissa" }).click();
  await sp.getByRole("heading", { level: 1, name: "Uunissa" }).waitFor();
  await sp.getByRole("button", { name: "Merkitse tehdyksi" }).click();
  await sp.getByText("Merkitty tehdyksi.").waitFor();
  await sp.goto("/courses/leivonnan-perusteet");
  await sp.getByText("Olet tehnyt kaikki kurssin oppitunnit.").waitFor();
  await sp.getByRole("link", { name: "Todistus" }).click();
  await sp.waitForURL(/\/courses\/leivonnan-perusteet\/certificate$/);
  await sp.getByLabel("Nimi").fill("Olli Oppilas");
  await sp.getByRole("button", { name: "Tallenna nimi" }).click();
  await sp.locator(".lms-certificate-name", { hasText: "Olli Oppilas" }).waitFor();
  await shoot(sp, "student-certificate");
  await sp.emulateMedia({ media: "print" });
  await sp.screenshot({ path: join(shots, "student-certificate-print.png"), fullPage: true });
  await sp.emulateMedia({ media: "screen" });
  // The student's own account page, from the header.
  await sp.goto("/courses/leivonnan-perusteet");
  await sp.getByRole("heading", { level: 1, name: "Leivonnan perusteet" }).waitFor();
  for (const view of VIEWS) {
    await sp.setViewportSize(view.viewport);
    await headerFits(sp, `a course page, ${view.name}`);
  }
  await sp.setViewportSize({ width: 1280, height: 720 });
  assert.equal(await sp.getByRole("banner").getByRole("menuitem", { name: "Hallinta" }).count(), 0, "a student has no admin link");
  await accountMenu(sp, "Oma tili");
  await sp.waitForURL(`${base}/profile`);
  for (const view of VIEWS) {
    await sp.setViewportSize(view.viewport);
    await headerFits(sp, `the account page, ${view.name}`, "narrower");
  }
  await sp.setViewportSize({ width: 1280, height: 720 });
  await sp.getByText("Poista tili", { exact: true }).click();
  await sp.getByText("Edistymisesi poistetaan.").waitFor();
  await shoot(sp, "student-account");
  await sp.goBack();

  // Delete a lesson (confirmed in a dialog).
  await tp.goto(lessonsUrl);
  await tp.getByLabel("Oppitunnin nimi").fill("Poistettava");
  await tp.getByRole("button", { name: "Lisää", exact: true }).click();
  await tp.goto(lessonsUrl);
  await tp.getByRole("row", { name: /Poistettava/ }).getByRole("button", { name: "Poista" }).click();
  await tp.getByRole("alertdialog").getByRole("button", { name: "Vahvista" }).click();
  await tp.getByText("Oppitunti poistettu.").waitFor();
  await tp.getByRole("row", { name: /Poistettava/ }).waitFor({ state: "detached" });
  await tp.goto("/admin/courses");
  await shoot(tp, "teacher-courses");

  // ---------- Mobile width and dark mode ----------
  const mobile = await newContext({ viewport: { width: 360, height: 780 }, storageState: await studentCtx.storageState() });
  const mp = await mobile.newPage();
  await mp.goto(new URL(sp.url()).pathname);
  await mp.getByRole("heading", { level: 1, name: "Leivonnan perusteet" }).waitFor();
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `horizontal overflow ${overflow}px at 360px`);
  await mp.screenshot({ path: join(shots, "mobile-course.png"), fullPage: true });
  await mp.getByRole("link", { name: "Taikina" }).click();
  await mp.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2);
  assert.ok((await mp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
  // On a phone the course's lessons fold under the lesson.
  const fold = mp.locator(".lesson-outline details");
  assert.equal(await fold.getAttribute("open"), null);
  await fold.locator("summary").click();
  await fold.locator('[aria-current="page"]', { hasText: "Taikina" }).waitFor();
  await mp.screenshot({ path: join(shots, "mobile-lesson.png"), fullPage: true });

  const dark = await newContext({ colorScheme: "dark", storageState: await teacherCtx.storageState() });
  const dp = await dark.newPage();
  await dp.goto("/");
  await dp.getByRole("link", { name: "Leivonnan perusteet" }).waitFor();
  await dp.screenshot({ path: join(shots, "dark-course-list.png"), fullPage: true });

  // The teacher's pages on a phone: no sideways scroll.
  const phoneTeacher = await newContext({ viewport: { width: 390, height: 844 }, storageState: await teacherCtx.storageState() });
  const pt = await phoneTeacher.newPage();
  await pt.goto(lessonsUrl);
  const lessonPaths = await pt.locator("tbody .lms-row-link").evaluateAll((links) => links.map((a) => a.getAttribute("href")!));
  assert.equal(lessonPaths.length, 3);
  for (const path of [new URL(courseUrl).pathname, `${new URL(courseUrl).pathname}/lessons`, ...lessonPaths, `${new URL(courseUrl).pathname}/students`, "/admin/courses"]) {
    await pt.goto(path);
    await pt.locator("h1").waitFor();
    const over = await pt.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 0, `horizontal overflow ${over}px on ${path}`);
    // Nor anything sticking out of a card (a card's own width hides that from the page's scroll width).
    const spill = await pt.evaluate(() =>
      [...document.querySelectorAll(".card")].flatMap((card) => {
        const edge = card.getBoundingClientRect().right;
        return [...card.querySelectorAll("*")].filter((e) => e.getBoundingClientRect().right > edge + 0.5).map((e) => e.className || e.tagName);
      }),
    );
    assert.deepEqual(spill, [], `out of a card on ${path}`);
  }
  await phoneTeacher.close();

  // The languages in the account menu: the same page again in English, and back.
  const here = new URL(sp.url()).pathname;
  await accountMenu(sp, "English", "menuitemradio");
  await sp.waitForFunction(() => document.documentElement.lang === "en");
  await sp.getByRole("banner").getByRole("button", { name: /Account menu/ }).waitFor();
  assert.equal(new URL(sp.url()).pathname, here);
  await shoot(sp, "student-english");
  await accountMenu(sp, "Suomi", "menuitemradio");
  await sp.waitForFunction(() => document.documentElement.lang === "fi");
  await sp.getByRole("banner").getByRole("button", { name: /Tilivalikko/ }).waitFor();

  // Sign out from the account menu.
  await accountMenu(sp, "Kirjaudu ulos");
  await sp.getByRole("banner").getByRole("link", { name: "Kirjaudu" }).waitFor();
  await shoot(sp, "signed-out-course");

  for (const context of [anon, teacherCtx, studentCtx, mobile, dark]) await context.close();
  writeFileSync(join(shots, "problems.txt"), problems.join("\n"));
  assert.deepEqual(problems, [], "console errors, page errors or CSP violations");
  console.log(`screenshots in ${shots}`);

  async function lessonIds(): Promise<number[]> {
    const res = await fetch(`${base}/api/courses/leivonnan-perusteet`);
    return ((await res.json()) as { lessons: { id: number }[] }).lessons.map((l) => l.id);
  }
});
