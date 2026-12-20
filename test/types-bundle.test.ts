// scripts/types-bundle.ts, the type bundle attached to each core release
// (what a platform's offline save check typechecks an app with). The full
// build needs the registry; it runs in the publish workflow and by hand.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { assetName, lockedVersion, manifestName, matchesIntegrity, pack, prune } from "../scripts/types-bundle.ts";

const LOCK = `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@kamubase/core':
        specifier: 0.6.1
        version: 0.6.1(@better-auth/core@1.7.31(@better-auth/utils@0.5.3))(better-call@1.4.6(zod@4.6.7))
    devDependencies:
      '@types/node':
        specifier: ^26.6.11
        version: 26.6.12
      typescript:
        specifier: ^7.0.2
        version: 7.1.2

packages:

  typescript@9.9.9:
    resolution: {integrity: sha512-x}
`;

function scratch(): string {
  return mkdtempSync(join(tmpdir(), "types-bundle-test-"));
}

test("the versions come from the root importer of the lockfile, peer suffix dropped", () => {
  assert.equal(lockedVersion(LOCK, "@kamubase/core"), "0.6.1");
  assert.equal(lockedVersion(LOCK, "typescript"), "7.1.2");
  assert.equal(lockedVersion(LOCK, "@types/node"), "26.6.12");
  assert.throws(() => lockedVersion(LOCK, "hono"), /does not pin hono/);
});

test("prune keeps declarations and package.json files only, and no links or empty folders", () => {
  const dir = scratch();
  try {
    const pkg = join(dir, "hono");
    mkdirSync(join(pkg, "dist", "types"), { recursive: true });
    mkdirSync(join(pkg, "dist", "cjs"), { recursive: true });
    writeFileSync(join(pkg, "package.json"), "{}");
    writeFileSync(join(pkg, "dist", "index.js"), "");
    writeFileSync(join(pkg, "dist", "types", "index.d.ts"), "");
    writeFileSync(join(pkg, "dist", "types", "a.d.mts"), "");
    writeFileSync(join(pkg, "dist", "types", "b.d.cts"), "");
    writeFileSync(join(pkg, "dist", "cjs", "index.cjs"), "");
    writeFileSync(join(pkg, "README.md"), "");
    symlinkSync("dist/types/index.d.ts", join(pkg, "link.d.ts"));
    prune(dir);
    const left = execFileSync("find", [".", "-mindepth", "1"], { cwd: dir, encoding: "utf8" }).trim().split("\n").sort();
    assert.deepEqual(left, [
      "./hono",
      "./hono/dist",
      "./hono/dist/types",
      "./hono/dist/types/a.d.mts",
      "./hono/dist/types/b.d.cts",
      "./hono/dist/types/index.d.ts",
      "./hono/package.json",
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an npm integrity is checked against the bytes", () => {
  const bytes = new TextEncoder().encode("tarball");
  const integrity = `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
  assert.equal(matchesIntegrity(bytes, integrity), true);
  assert.equal(matchesIntegrity(new TextEncoder().encode("other"), integrity), false);
  assert.throws(() => matchesIntegrity(bytes, "sha1-abc"), /unsupported integrity/);
});

function stage(dir: string): void {
  mkdirSync(join(dir, "node_modules", "@kamubase", "core", "dist"), { recursive: true });
  writeFileSync(join(dir, "node_modules", "@kamubase", "core", "package.json"), '{"name":"@kamubase/core","version":"0.6.1"}');
  writeFileSync(join(dir, "node_modules", "@kamubase", "core", "dist", "index.d.ts"), "export {};\n");
  // pnpm hard-links identical files from its store.
  linkSync(join(dir, "node_modules", "@kamubase", "core", "dist", "index.d.ts"), join(dir, "node_modules", "@kamubase", "core", "dist", "same.d.ts"));
  mkdirSync(join(dir, "typescript"));
  writeFileSync(join(dir, "typescript", "tsc"), "#!/bin/sh\n");
  chmodSync(join(dir, "typescript", "tsc"), 0o755);
  writeFileSync(join(dir, "typescript", "lib.d.ts"), "");
}

const MANIFEST = { format: 1, core: "0.6.1", typescript: "7.1.2", types_node: "26.6.12", platform: "linux-x64" };

test("pack: a reproducible ustar tar.gz of the stage, with its manifest and checksum", async () => {
  const dir = scratch();
  try {
    stage(join(dir, "stage"));
    const file = join(dir, assetName("linux-x64"));
    const m = await pack(join(dir, "stage"), MANIFEST, file);
    const bytes = readFileSync(file);
    assert.deepEqual(m, { ...MANIFEST, asset: "kamubase-types-linux-x64.tar.gz", size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") });
    assert.equal(manifestName("linux-x64"), "kamubase-types-linux-x64.json");

    const list = execFileSync("tar", ["-tvzf", file], { encoding: "utf8" }).trim().split("\n");
    const names = list.map((l) => l.split(/\s+/).pop());
    assert.deepEqual(names, [
      "manifest.json",
      "node_modules/",
      "node_modules/@kamubase/",
      "node_modules/@kamubase/core/",
      "node_modules/@kamubase/core/dist/",
      "node_modules/@kamubase/core/dist/index.d.ts",
      "node_modules/@kamubase/core/dist/same.d.ts",
      "node_modules/@kamubase/core/package.json",
      "typescript/",
      "typescript/lib.d.ts",
      "typescript/tsc",
    ]);
    assert.match(list.find((l) => l.endsWith("typescript/tsc"))!, /^-rwx/, "tsc stays executable");
    assert.ok(list.every((l) => l.includes(" 0/0 ")), "no owner names");
    assert.ok(list.every((l) => /^[-d]/.test(l)), "files and folders only, a hard link written as its file");
    // ustar: the magic "ustar\0" + version "00" in the first header.
    const raw = execFileSync("gzip", ["-dc", file]);
    assert.equal(raw.subarray(257, 265).toString("latin1"), "ustar\u000000");
    const inner = execFileSync("tar", ["-xzOf", file, "manifest.json"], { encoding: "utf8" });
    assert.deepEqual(JSON.parse(inner), MANIFEST);

    // The same stage packs to the same bytes (a re-run's asset is identical).
    const again = await pack(join(dir, "stage"), MANIFEST, join(dir, "again.tar.gz"));
    assert.equal(again.sha256, m.sha256);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("pack refuses a link or a stage without tsc", async () => {
  const dir = scratch();
  try {
    stage(join(dir, "stage"));
    symlinkSync("/etc/passwd", join(dir, "stage", "node_modules", "x.d.ts"));
    await assert.rejects(pack(join(dir, "stage"), MANIFEST, join(dir, "a.tar.gz")), /not a plain file or folder: node_modules\/x\.d\.ts/);
    rmSync(join(dir, "stage", "node_modules", "x.d.ts"));
    rmSync(join(dir, "stage", "typescript", "tsc"));
    await assert.rejects(pack(join(dir, "stage"), MANIFEST, join(dir, "b.tar.gz")), /no typescript\/tsc/);
    assert.equal(existsSync(join(dir, "a.tar.gz")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
