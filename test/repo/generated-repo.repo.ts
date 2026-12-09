// A generated customer repo, outside the workspace, against the packages of
// this workspace as they would be published (`pnpm pack` tarballs on a local
// registry, named in .npmrc as npmjs is in a real repo), in two ways:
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
  packWorkspace(root, tarballs, [...new Set(["@kamubase/core", ...Object.values(APPS).map((a) => a.pkg)])]);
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
    const version = registry!.versions[APPS[app].pkg]!;
    const template = buildTemplate(app, version, registry!.url);
    templates.set(app, template);
    assert.match(template.files["pnpm-lock.yaml"]!, new RegExp(`'?${APPS[app].pkg}'?: *\\n *specifier: ${version.replace(/\./g, "\\.")}`));

    const dir = join(work, "local", app);
    writeRepo(dir, renderTemplate(template.files, { siteName: "Testisivu", repoName: repoName(app) }));
    assert.equal(JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name, repoName(app));
    run(dir, "pnpm", ["install", "--frozen-lockfile"]);
    run(dir, "pnpm", ["typecheck"]);
    run(dir, "pnpm", ["test"]);
  });
}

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
      if (tamper && p.name !== "@kamubase/core") bytes[bytes.length - 1] ^= 1;
      return { ...p, tarball: bytes.toString("base64") };
    }),
  };
}

/** The repo at its commit as a git host archives it: one top directory. */
function sourceArchive(app: App, name: string): void {
  const src = join(work, "archive", app);
  const top = `${repoName(app)}-0123456`;
  writeRepo(join(src, top), renderTemplate(templates.get(app)!.files, { siteName: "Testisivu", repoName: repoName(app) }));
  execFileSync("tar", ["-czf", join(bucketDir, name), "-C", src, top]);
  rmSync(src, { recursive: true, force: true });
}

interface BuildResult {
  ok: boolean;
  step?: string;
  output?: string;
}

/** Runs build/build.sh as the build machine does; returns result.json. */
function publishBuild(app: App, id: string, opts: { tamper?: boolean } = {}): { result: BuildResult; layer: string } {
  sourceArchive(app, `${id}-source.tar.gz`);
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
    const { result, layer } = publishBuild(app, `${app}-ok`);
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
      assert.equal((await fetch(`http://localhost:${port}/site.css`)).status, 200);
    } finally {
      child.kill();
      rmSync(rootfs, { recursive: true, force: true });
    }
  });
}

test("a bundle whose tarball does not match pnpm-lock.yaml fails the build at install", () => {
  const { result } = publishBuild("talk", "talk-tampered", { tamper: true });
  assert.equal(result.ok, false);
  assert.equal(result.step, "install");
  assert.match(result.output ?? "", /@kamubase\/comments@[\d.]+: the provided tarball does not match the integrity in pnpm-lock.yaml/);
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
