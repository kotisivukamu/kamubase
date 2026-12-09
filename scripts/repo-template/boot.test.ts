// Boots this backend as it runs in production (node src/server.ts) on an
// empty data directory and checks that it answers: the migrations applied,
// the routes in src/routes.ts are mounted and public/ is readable, with the
// CSS `pnpm build` makes (pnpm test runs it first). Run it with `pnpm test`
// before every push; the image is built only from a repo where it passes.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => (typeof address === "object" && address ? resolve(address.port) : reject(new Error("no port"))));
    });
  });
}

test("the server boots and serves its own routes", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "kamu-boot-"));
  const port = await freePort();
  const base = `http://localhost:${port}`;
  const child = spawn(process.execPath, ["src/server.ts"], {
    env: { ...process.env, PORT: String(port), KAMUBASE_DATA_DIR: dataDir, KAMUBASE_URL: base },
    stdio: ["ignore", "inherit", "inherit"],
  });
  let exited: number | null = null;
  child.on("exit", (code) => (exited = code));
  try {
    let healthy = false;
    for (let i = 0; i < 100 && exited === null; i++) {
      try {
        if ((await fetch(`${base}/healthz`)).status === 200) {
          healthy = true;
          break;
        }
      } catch {
        // not listening yet
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.ok(healthy, exited === null ? "no answer on /healthz within 20 s" : `the server exited with ${exited}`);
    const css = await fetch(`${base}/site.css`);
    assert.equal(css.status, 200, "src/routes.ts serves public/site.css");
    assert.match(await css.text(), /--primary:/, "public/site.css is the Tailwind build of src/ui/site.css");
    assert.match(await (await fetch(`${base}/_kamubase/ui.css`)).text(), /\.btn/, "the library's CSS has Basecoat's components");
    assert.equal((await fetch(`${base}/`)).status, 200);
  } finally {
    child.kill();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
