// How quick a click feels, measured in Chromium: click to the new content
// painted, with every request held 60 ms by a proxy (about one round trip
// Finland to Frankfurt). Not part of `pnpm test`; run it by hand:
//
//   node test/measure/snappy.ts [path to a checkout to compare, e.g. origin/main built]
//
// For each build (this checkout, and the other one when given), kamutalk's
// moderation page:
//   navigate  the sidebar link to /admin/comments/pages: the pointer rests
//             on it 150 ms (as a hand does before it clicks), then clicks;
//             click to the new page's first contentful paint
//   click     the same link clicked at once (no time to prefetch on hover)
//   approve   a row's Approve: on main a fetch and a reload (to the reloaded
//             page's first paint); here a partial update (to the frame after
//             the region was swapped in)
// Medians and 90th percentiles of RUNS runs after one warm-up.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type BrowserContext, chromium, type Page } from "playwright-core";
import { freePort, startProxy } from "../e2e/proxy.ts";
import { browser as caller, roleHolder, superadminSignIn, userSignUp, type Mail } from "../helpers.ts";

const RUNS = Number(process.env.RUNS ?? 12);
const DELAY = Number(process.env.DELAY_MS ?? 60);
const here = resolve(import.meta.dirname, "../..");
const builds: [string, string][] = [["this branch", here]];
if (process.argv[2]) builds.unshift(["compared", resolve(process.argv[2])]);

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const p90 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * 0.9))]!;

async function measure(label: string, root: string) {
  const { createTalk } = (await import(pathToFileURL(join(root, "apps/kamutalk/src/app.ts")).href)) as typeof import("../../apps/kamutalk/src/app.ts");
  const [appPort, proxyPort] = [await freePort(), await freePort()];
  const base = `http://127.0.0.1:${proxyPort}`;
  const dataDir = mkdtempSync(join(tmpdir(), "kamubase-measure-"));
  const mail: Mail[] = [];
  const app = await createTalk({
    config: { dataDir, port: appPort, baseUrl: base, authSecret: "", trustedOrigins: ["https://site.example"], instanceId: "", ownerEmails: ["owner@example.fi"] },
    env: {},
    sendEmail: async (m) => void mail.push(m),
  });
  const server = app.listen();
  const proxy = await startProxy(proxyPort, appPort);
  const call = caller(app, base);
  const mod = await roleHolder(call, mail, await superadminSignIn(call, mail, "owner@example.fi"), "mod@example.fi", "moderator");
  for (let i = 0; i < RUNS + 3; i++) {
    const who = await userSignUp(call, `c${i}@example.fi`);
    await call("/api/comments", { json: { page: "/a", body: `Kommentti ${i}` }, cookie: who, origin: "https://site.example" });
  }
  const browser = await chromium.launch();
  // REDUCED_MOTION=1: the page transition off (prefers-reduced-motion), to see what it costs.
  const context: BrowserContext = await browser.newContext({ baseURL: base, viewport: { width: 1280, height: 860 }, reducedMotion: process.env.REDUCED_MOTION === "1" ? "reduce" : "no-preference" });
  await context.addCookies(mod.split("; ").map((pair) => ({ name: pair.slice(0, pair.indexOf("=")), value: pair.slice(pair.indexOf("=") + 1), url: base })));
  await context.addInitScript(() => {
    const now = () => performance.timeOrigin + performance.now();
    document.addEventListener("click", () => sessionStorage.setItem("clickAt", String(now())), true);
    document.addEventListener("kb:updated", () => requestAnimationFrame(() => ((window as unknown as { swappedAt: number }).swappedAt = now())));
  });
  const page: Page = await context.newPage();
  proxy.delay = DELAY;

  const clickAt = () => page.evaluate(() => Number(sessionStorage.getItem("clickAt")));
  const painted = () =>
    page.evaluate(
      () =>
        new Promise<number>((done) => {
          const read = () => {
            const fcp = performance.getEntriesByName("first-contentful-paint")[0];
            if (fcp) done(performance.timeOrigin + fcp.startTime);
            else setTimeout(read, 20);
          };
          read();
        }),
    );
  const navigate = async (rest: number) => {
    await page.goto("/admin/comments");
    await page.waitForLoadState("load");
    const link = page.locator('.kb-nav-link[href="/admin/comments/pages"]');
    if (rest > 0) {
      await link.hover();
      await page.waitForTimeout(rest);
    }
    await link.click();
    await page.waitForURL("**/admin/comments/pages");
    await page.waitForLoadState("load");
    return (await painted()) - (await clickAt());
  };
  const approve = async () => {
    await page.goto("/admin/comments");
    await page.waitForLoadState("load");
    await page.evaluate(() => ((window as unknown as { swappedAt?: number }).swappedAt = undefined));
    const before = page.url();
    await page.locator("tbody tr").first().getByRole("button", { name: "Hyväksy" }).click();
    // Main reloads the page; this branch swaps the region.
    const swapped = await page
      .waitForFunction(() => (window as unknown as { swappedAt?: number }).swappedAt, undefined, { timeout: 3000 })
      .then((h) => h.jsonValue() as Promise<number>)
      .catch(() => null);
    if (swapped) return swapped - (await clickAt());
    await page.waitForLoadState("load");
    void before;
    return (await painted()) - (await clickAt());
  };

  const results: Record<string, number[]> = { "navigate (hover 150 ms, click)": [], "navigate (click at once)": [], "approve a row": [] };
  await navigate(150);
  await approve();
  for (let i = 0; i < RUNS; i++) {
    results["navigate (hover 150 ms, click)"]!.push(await navigate(150));
    results["navigate (click at once)"]!.push(await navigate(0));
    results["approve a row"]!.push(await approve());
  }
  const prefetches = proxy.log.filter((r) => r.purpose === "prefetch").length;
  await browser.close();
  await proxy.close();
  server.close();
  app.close();
  rmSync(dataDir, { recursive: true, force: true });
  console.log(`\n${label} (${root})${process.env.REDUCED_MOTION === "1" ? ", reduced motion" : ""}, ${DELAY} ms per request, ${RUNS} runs, ${prefetches} prefetch requests seen`);
  for (const [name, xs] of Object.entries(results)) console.log(`  ${name.padEnd(32)} median ${median(xs).toFixed(0).padStart(4)} ms   p90 ${p90(xs).toFixed(0).padStart(4)} ms`);
}

for (const [label, root] of builds) await measure(label, root);
process.exit(0);
