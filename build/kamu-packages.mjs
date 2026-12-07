// The @kamubase packages of a publish build, provided by the platform rather
// than fetched by the build. The platform fetches the exact tarballs the
// commit's pnpm-lock.yaml names and hands them over as one JSON bundle next
// to the source (KAMU_PACKAGES_URL in build.sh):
//
//   {"packages": [{"name", "version", "integrity", "tarball": "<base64>"}]}
//
// This checks every tarball against the lockfile's integrity (sha512) and
// puts them in the pnpm store, so the following
// `pnpm install --frozen-lockfile` finds them there by integrity and never
// asks a registry for them. Every other package comes from the public npm
// registry.
//
// How they get into the store: `pnpm store add` from a registry served here
// on 127.0.0.1 for the duration of that one command, run in an empty
// directory so no file of the repo is read. It runs before any code of the
// repo.
//
// CLI: node kamu-packages.mjs <bundle.json> <pnpm-lock.yaml> <store dir>
// Exits non-zero, saying why, when a tarball is missing or does not match.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The @kamubase entries of a pnpm v9 lockfile's packages: with their integrity. */
export function lockedKamuPackages(lockfile) {
  const re =
    /^ {2}'?(@kamubase\/[a-z0-9][a-z0-9._-]*)@([0-9][^'():\s]*)'?:\n {4}resolution: \{integrity: (sha512-[A-Za-z0-9+/]+={0,2})/gm;
  const seen = new Map();
  for (const m of lockfile.matchAll(re)) seen.set(`${m[1]}@${m[2]}`, { name: m[1], version: m[2], integrity: m[3] });
  return [...seen.values()];
}

export const integrityOf = (bytes) => `sha512-${createHash("sha512").update(bytes).digest("base64")}`;

/** The verified tarballs, or throws naming the first problem. */
export function verifiedPackages(bundle, lockfile) {
  const given = new Map(bundle.packages.map((p) => [`${p.name}@${p.version}`, p]));
  return lockedKamuPackages(lockfile).map((locked) => {
    const key = `${locked.name}@${locked.version}`;
    const p = given.get(key);
    if (!p) throw new Error(`${key} is in pnpm-lock.yaml but the platform did not provide it`);
    const bytes = Buffer.from(p.tarball, "base64");
    if (integrityOf(bytes) !== locked.integrity) {
      throw new Error(`${key}: the provided tarball does not match the integrity in pnpm-lock.yaml`);
    }
    return { ...locked, bytes };
  });
}

/** Serves the packages as an npm registry on 127.0.0.1 while `fn` runs. */
async function serving(packages, fn) {
  // pnpm holds back versions younger than its minimum release age; these are
  // pinned by integrity, so their age does not matter: an old date.
  const time = "2000-01-01T00:00:00.000Z";
  let base = "";
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const tarball = packages.find((p) => path === `/-/${p.name}/${p.version}.tgz`);
    if (tarball) return void res.writeHead(200, { "content-type": "application/octet-stream" }).end(tarball.bytes);
    const versions = packages.filter((p) => path === `/${p.name}`);
    if (versions.length === 0) return void res.writeHead(404).end("{}");
    const doc = {
      name: versions[0].name,
      "dist-tags": { latest: versions.at(-1).version },
      time: { created: time, modified: time, ...Object.fromEntries(versions.map((v) => [v.version, time])) },
      versions: Object.fromEntries(
        versions.map((v) => {
          const manifest = JSON.parse(spawnSync("tar", ["-xzO", "-f", "-", "package/package.json"], { input: v.bytes }).stdout);
          return [v.version, { ...manifest, dist: { tarball: `${base}-/${v.name}/${v.version}.tgz`, integrity: v.integrity } }];
        }),
      ),
    };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(doc));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/`;
  try {
    return await fn(base);
  } finally {
    server.close();
  }
}

async function main([bundlePath, lockfilePath, storeDir]) {
  if (!bundlePath || !lockfilePath || !storeDir) throw new Error("usage: kamu-packages.mjs <bundle.json> <pnpm-lock.yaml> <store dir>");
  let lockfile;
  try {
    lockfile = readFileSync(lockfilePath, "utf8");
  } catch {
    console.log("no pnpm-lock.yaml: nothing to provide (the install will say what is missing)");
    return;
  }
  const packages = verifiedPackages(JSON.parse(readFileSync(bundlePath, "utf8")), lockfile);
  if (packages.length === 0) {
    console.log("pnpm-lock.yaml names no @kamubase packages");
    return;
  }
  const empty = mkdtempSync(join(tmpdir(), "kamu-store-add-"));
  try {
    await serving(packages, async (registry) => {
      // Not spawnSync: that would block the server in this process.
      const code = await new Promise((resolve) => {
        const child = spawn(
          "pnpm",
          ["store", "add", "--store-dir", storeDir, `--@kamubase:registry=${registry}`, ...packages.map((p) => `${p.name}@${p.version}`)],
          { cwd: empty, stdio: "inherit" },
        );
        child.on("exit", resolve);
      });
      if (code !== 0) throw new Error(`pnpm store add exited with ${code}`);
    });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
  for (const p of packages) console.log(`provided ${p.name}@${p.version} (${p.integrity.slice(0, 19)}...)`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2)).catch((err) => {
    console.log(err.message);
    process.exit(1);
  });
}
