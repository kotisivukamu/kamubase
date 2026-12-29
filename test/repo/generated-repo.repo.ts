// A generated customer repo (the empty app, or one blueprint copied in),
// outside the workspace, against @kamubase/core of this workspace as it
// would be published (a `pnpm pack` tarball on a local registry, named in
// .npmrc as npmjs is in a real repo), in two ways:
//
// 1. Local work in the repo (a developer or agent):
//    `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm test`.
// 2. The platform's publish: with the registry gone (the build does not
//    need it for the @kamubase packages), build/build.sh runs exactly the
//    steps publish runs, from the repo's archive and the @kamubase tarball bundle
//    the platform hands over, behind presigned-URL stand-ins; then the layer
//    it produced boots with `node src/server.ts` as the runtime image runs it
//    and answers /healthz. A bundle whose tarball does not match the
//    lockfile fails the build at `install`.
//
//   pnpm test:repo                         as above, on this machine
//   KAMUBASE_TEST_DOCKER=1 pnpm test:repo  also the real builder and runtime
//                                          images (build/), for one app
//
// Each repo's files are deleted once its checks are done (the disk of a
// runner is small; the newsletter's carries its editor bundle).
//
// Needs the network for third-party packages from npmjs.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { lockedKamuPackages } from "../../build/kamu-packages.mjs";
import { type App, APPS, buildTemplate, renderTemplate, type RepoTemplate, writeRepo } from "../../scripts/repo-template/generate.ts";
import { type LocalBucket, spawnBucket } from "./bucket.ts";
import { type LocalRegistry, packWorkspace, spawnRegistry } from "./registry.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const work = mkdtempSync(join(tmpdir(), "kamu-repo-test-"));
const tarballs = join(work, "tarballs");
// A store of its own: the @kamubase packages must reach it only through the
// bundle, never from an earlier install on this machine.
const store = join(work, "store");
const templates = new Map<App, RepoTemplate>();
let registry: LocalRegistry | null;
let bucket: LocalBucket;
const bucketDir = join(work, "bucket");

before(async () => {
  packWorkspace(root, tarballs, ["@kamubase/core"]);
  registry = await spawnRegistry(tarballs);
  mkdirSync(bucketDir);
  bucket = await spawnBucket(bucketDir);
});

after(async () => {
  await registry?.close();
  await bucket.close();
  rmSync(work, { recursive: true, force: true });
});

const run = (cwd: string, cmd: string, args: string[], env: Record<string, string> = {}) =>
  execFileSync(cmd, args, { cwd, stdio: ["ignore", "inherit", "inherit"], env: { ...process.env, ...env } });

const repoName = (app: App) => `test-${app}-abc123`;

for (const app of Object.keys(APPS) as App[]) {
  test(`a generated ${app} repo installs from the registry, typechecks and passes its test`, () => {
    const version = registry!.versions["@kamubase/core"]!;
    const template = buildTemplate(app, version, registry!.url);
    templates.set(app, template);
    assert.match(template.files["pnpm-lock.yaml"]!, new RegExp(`'?@kamubase/core'?: *\\n *specifier: ${version.replace(/\./g, "\\.")}`));

    const dir = join(work, "local", app);
    writeRepo(dir, renderTemplate(template.files, { siteName: "Testisivu", repoName: repoName(app) }));
    assert.equal(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name, repoName(app));
    run(dir, "pnpm", ["install", "--frozen-lockfile"]);
    run(dir, "pnpm", ["typecheck"]);
    run(dir, "pnpm", ["test"]);
    rmSync(dir, { recursive: true, force: true });
  });
}

/** Runs build/build.sh in update mode; returns result.json and the files it put. */
function updateRun(app: App, id: string, version: string, edit?: (dir: string) => void): { result: BuildResult; files: Record<string, string> | null } {
  sourceArchive(app, `${id}-source.tar.gz`, edit);
  const appDir = join(work, "machines", id, "app");
  try {
    execFileSync("bash", [join(root, "build/build.sh")], {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        PATH: process.env.PATH!,
        HOME: process.env.HOME!,
        CI: "true",
        KAMU_MODE: "update",
        KAMU_SOURCE_URL: bucket.url(`${id}-source.tar.gz`),
        KAMU_UPDATE_VERSION: version,
        KAMU_FILES_URL: bucket.url(`${id}-files.json`),
        KAMU_RESULT_URL: bucket.url(`${id}-result.json`),
        KAMU_BUILD_HOME: join(root, "build"),
        KAMU_APP_DIR: appDir,
        KAMU_STORE_DIR: join(work, "update-store"),
      },
    });
  } catch {
    // A failed step exits 1 after writing result.json.
  }
  rmSync(join(work, "machines", id), { recursive: true, force: true });
  const filesPath = join(bucketDir, `${id}-files.json`);
  let files: Record<string, string> | null = null;
  try {
    files = JSON.parse(readFileSync(filesPath, "utf8")) as Record<string, string>;
  } catch {
    // No files on a failed update.
  }
  return { result: JSON.parse(readFileSync(join(bucketDir, `${id}-result.json`), "utf8")) as BuildResult, files };
}

// The workspace has one version of each package, so the update starts from a
// repo whose package.json names another version and has no lockfile, as
// after a hand edit: the update must set the version and resolve a lockfile
// that a frozen install accepts.
test("update mode sets the repo's @kamubase/core and resolves a lockfile a frozen install accepts", () => {
  const pkgName = "@kamubase/core";
  const version = registry!.versions[pkgName]!;
  const { result, files } = updateRun("talk", "talk-update", version, (dir) => {
    const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    pkg.dependencies[pkgName] = "0.0.1";
    writeFileSync(join(dir, "package.json"), JSON.stringify(pkg, null, 2) + "\n");
    rmSync(join(dir, "pnpm-lock.yaml"));
  });
  assert.deepEqual(result, { ok: true });
  assert.ok(files);
  assert.deepEqual(Object.keys(files).sort(), ["package.json", "pnpm-lock.yaml"]);
  assert.equal(JSON.parse(files["package.json"]!).dependencies[pkgName], version);
  const locked = lockedKamuPackages(files["pnpm-lock.yaml"]!) as { name: string; version: string }[];
  assert.deepEqual(locked.map((p) => `${p.name}@${p.version}`), [`${pkgName}@${version}`]);

  const dir = join(work, "updated", "talk");
  writeRepo(dir, renderTemplate({ ...templates.get("talk")!.files, ...files }, { siteName: "Testisivu", repoName: repoName("talk") }));
  run(dir, "pnpm", ["install", "--frozen-lockfile"]);
  rmSync(dir, { recursive: true, force: true });
});

test("update mode fails at lock when the version is not in the registry, and at bump when it is not x.y.z", () => {
  const missing = updateRun("talk", "talk-update-missing", "9.9.9");
  assert.equal(missing.result.ok, false);
  assert.equal(missing.result.step, "lock");
  assert.equal(missing.files, null);
  const bad = updateRun("talk", "talk-update-bad", "latest");
  assert.equal(bad.result.ok, false);
  assert.equal(bad.result.step, "bump");
});

test("the registry goes away: a publish build does not need it for the @kamubase packages", async () => {
  await registry!.close();
  registry = null;
});

/** What the platform hands the build for this lockfile. */
function bundleFor(lockfile: string, tamper = false) {
  return {
    packages: lockedKamuPackages(lockfile).map((p: { name: string; version: string; integrity: string }) => {
      const file = join(tarballs, `${p.name.slice(1).replace("/", "-")}-${p.version}.tgz`);
      const bytes = readFileSync(file);
      if (tamper) bytes[bytes.length - 1] ^= 1;
      return { ...p, tarball: bytes.toString("base64") };
    }),
  };
}

/** The repo at its commit as a git host archives it: one top directory. */
function sourceArchive(app: App, name: string, edit?: (dir: string) => void): void {
  const src = join(work, "archive", app);
  const top = `${repoName(app)}-0123456`;
  writeRepo(join(src, top), renderTemplate(templates.get(app)!.files, { siteName: "Testisivu", repoName: repoName(app) }));
  edit?.(join(src, top));
  execFileSync("tar", ["-czf", join(bucketDir, name), "-C", src, top]);
  rmSync(src, { recursive: true, force: true });
}

interface BuildResult {
  ok: boolean;
  step?: string;
  output?: string;
}

/** Runs build/build.sh as the build machine does; returns result.json. */
function publishBuild(app: App, id: string, opts: { tamper?: boolean; edit?: (dir: string) => void } = {}): { result: BuildResult; layer: string } {
  sourceArchive(app, `${id}-source.tar.gz`, opts.edit);
  const lockfile = templates.get(app)!.files["pnpm-lock.yaml"]!;
  writeFileSync(join(bucketDir, `${id}-packages.json`), JSON.stringify(bundleFor(lockfile, opts.tamper)));
  const appDir = join(work, "machines", id, "app");
  try {
    execFileSync("bash", [join(root, "build/build.sh")], {
      stdio: ["ignore", "inherit", "inherit"],
      env: {
        PATH: process.env.PATH!,
        HOME: process.env.HOME!,
        CI: "true",
        KAMU_SOURCE_URL: bucket.url(`${id}-source.tar.gz`),
        KAMU_PACKAGES_URL: bucket.url(`${id}-packages.json`),
        KAMU_LAYER_URL: bucket.url(`${id}-layer.tar.gz`),
        KAMU_RESULT_URL: bucket.url(`${id}-result.json`),
        KAMU_BUILD_HOME: join(root, "build"),
        KAMU_APP_DIR: appDir,
        KAMU_STORE_DIR: store,
      },
    });
  } catch {
    // A failed step exits 1 after writing result.json.
  }
  rmSync(join(work, "machines", id), { recursive: true, force: true });
  return {
    result: JSON.parse(readFileSync(join(bucketDir, `${id}-result.json`), "utf8")) as BuildResult,
    layer: join(bucketDir, `${id}-layer.tar.gz`),
  };
}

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

async function waitHealthy(url: string, exited: () => boolean): Promise<number> {
  let status = 0;
  for (let i = 0; i < 100 && status !== 200 && !exited(); i++) {
    status = await fetch(url).then((r) => r.status, () => 0);
    if (status !== 200) await new Promise((r) => setTimeout(r, 200));
  }
  return status;
}

for (const app of Object.keys(APPS) as App[]) {
  test(`a generated ${app} repo builds through build/build.sh without the registry, and its layer boots`, async () => {
    // A class of the repo's own code, as an agent would add one: the build's Tailwind must pick it up.
    const { result, layer } = publishBuild(app, `${app}-ok`, {
      edit: (dir) => writeFileSync(join(dir, "src", "probe.ts"), `export const probe = '<div class="flex gap-3">';\n`),
    });
    assert.deepEqual(result, { ok: true });

    // The runtime image is node:26-slim + this layer, running
    // `node src/server.ts` in /app with NODE_ENV=production.
    const rootfs = join(work, "rootfs", app);
    mkdirSync(rootfs, { recursive: true });
    execFileSync("tar", ["-xzf", layer, "-C", rootfs]);
    const entries = execFileSync("tar", ["-tzf", layer], { encoding: "utf8" }).split("\n");
    assert.ok(entries.every((e) => e === "" || e.startsWith("app/")), "the layer holds /app only");
    assert.ok(!entries.some((e) => e.includes("node_modules/.pnpm/typescript@")), "production dependencies only");

    const port = await freePort();
    const dataDir = join(work, "data", app);
    mkdirSync(dataDir, { recursive: true });
    const child = spawn(process.execPath, ["src/server.ts"], {
      cwd: join(rootfs, "app"),
      env: { PATH: process.env.PATH!, NODE_ENV: "production", PORT: String(port), KAMUBASE_DATA_DIR: dataDir, KAMUBASE_URL: `http://localhost:${port}` },
      stdio: ["ignore", "inherit", "inherit"],
    });
    let exited = false;
    child.on("exit", () => (exited = true));
    try {
      assert.equal(await waitHealthy(`http://localhost:${port}/healthz`, () => exited), 200);
      // The CSS: the repo's build (public/site.css, its utilities and theme) and the core's (Basecoat's components).
      const site = await fetch(`http://localhost:${port}/site.css`);
      assert.equal(site.status, 200);
      const siteCss = await site.text();
      assert.match(siteCss, /\.flex\{display:flex\}/, "a utility the repo's code uses");
      assert.match(siteCss, /\.gap-3\{/);
      assert.match(siteCss, /--primary:/, "Basecoat's tokens");
      const coreCss = await (await fetch(`http://localhost:${port}/_kamubase/ui.css`)).text();
      assert.match(coreCss, /\.btn\b/, "Basecoat's components");
      const gz = await fetch(`http://localhost:${port}/_kamubase/ui.css`, { headers: { "accept-encoding": "gzip" } });
      console.log(`# ${app}: /site.css ${siteCss.length} B, /_kamubase/ui.css ${coreCss.length} B (${gz.headers.get("content-encoding")})`);
      // The blueprint's files came along and are served (the comments' widget).
      if (app === "talk") assert.equal((await fetch(`http://localhost:${port}/embed.js`)).status, 200);
      if (app === "chat") assert.equal((await fetch(`http://localhost:${port}/assistant.js`)).status, 200);
    } finally {
      child.kill();
      rmSync(rootfs, { recursive: true, force: true });
      rmSync(layer, { force: true });
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
}

test("a bundle whose tarball does not match pnpm-lock.yaml fails the build at install", () => {
  const { result } = publishBuild("talk", "talk-tampered", { tamper: true });
  assert.equal(result.ok, false);
  assert.equal(result.step, "install");
  assert.match(result.output ?? "", /@kamubase\/core@[\d.]+: the provided tarball does not match the integrity in pnpm-lock.yaml/);
});

test("a repo whose own test fails fails the build at test, and nothing is packaged", () => {
  const { result, layer } = publishBuild("talk", "talk-test-fails", {
    edit: (dir) => writeFileSync(join(dir, "test", "broken.test.ts"), `import { test } from "node:test";\nimport assert from "node:assert/strict";\ntest("the customer's check", () => assert.equal(1, 2));\n`),
  });
  assert.equal(result.ok, false);
  assert.equal(result.step, "test");
  assert.match(result.output ?? "", /the customer's check/);
  assert.throws(() => readFileSync(layer));
});

test("the builder and runtime images build the talk repo and the image answers /healthz", { skip: process.env.KAMUBASE_TEST_DOCKER !== "1" }, async () => {
  const id = "talk-docker";
  const builder = `kamu-builder-test:${process.pid}`;
  const runtime = `kamu-runtime-test:${process.pid}`;
  const image = `kamu-published-test:${process.pid}`;
  const name = `kamu-published-test-${process.pid}`;
  try {
    run(join(root, "build"), "docker", ["build", "-q", "-t", builder, "."]);
    run(join(root, "build"), "docker", ["build", "-q", "-t", runtime, "-f", "runtime.Dockerfile", "."]);
    sourceArchive("talk", `${id}-source.tar.gz`);
    writeFileSync(join(bucketDir, `${id}-packages.json`), JSON.stringify(bundleFor(templates.get("talk")!.files["pnpm-lock.yaml"]!)));
    // --network=host: the build reaches the bucket stand-in on loopback.
    execFileSync("docker", [
      "run", "--rm", "--network=host",
      "-e", `KAMU_SOURCE_URL=${bucket.url(`${id}-source.tar.gz`)}`,
      "-e", `KAMU_PACKAGES_URL=${bucket.url(`${id}-packages.json`)}`,
      "-e", `KAMU_LAYER_URL=${bucket.url(`${id}-layer.tar.gz`)}`,
      "-e", `KAMU_RESULT_URL=${bucket.url(`${id}-result.json`)}`,
      builder,
    ], { stdio: ["ignore", "inherit", "inherit"] });
    assert.deepEqual(JSON.parse(readFileSync(join(bucketDir, `${id}-result.json`), "utf8")), { ok: true });
    // The platform adds the layer to the runtime base; ADD of a .tar.gz
    // does the same here.
    const ctx = join(work, "docker-image");
    mkdirSync(ctx);
    execFileSync("cp", [join(bucketDir, `${id}-layer.tar.gz`), join(ctx, "layer.tar.gz")]);
    writeFileSync(join(ctx, "Dockerfile"), `FROM ${runtime}\nADD layer.tar.gz /\n`);
    run(ctx, "docker", ["build", "-q", "-t", image, "."]);
    run(ctx, "docker", ["run", "-d", "--rm", "--name", name, "-p", "127.0.0.1::8080", "-e", "KAMUBASE_URL=http://localhost:8080", image]);
    const port = execFileSync("docker", ["port", name, "8080"], { encoding: "utf8" }).trim().split(":").at(-1);
    assert.equal(await waitHealthy(`http://127.0.0.1:${port}/healthz`, () => false), 200);
  } finally {
    execFileSync("docker", ["rm", "-f", name], { stdio: "ignore" });
    execFileSync("docker", ["rmi", "-f", image, runtime, builder], { stdio: "ignore" });
  }
});
