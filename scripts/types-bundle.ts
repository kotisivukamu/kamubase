// The type bundle of a @kamubase/core release: everything `tsc --noEmit`
// needs to typecheck an app made from that version's template, without a
// network. A hosting platform's save check (Studio's studio-check, which has
// no egress) installs it instead of running npm, so a new core release is
// typechecked there without a line added anywhere else.
//
//   node scripts/types-bundle.ts build <template.json> --out <dir> [--platform linux-x64]... [--registry <url>]
//       from a repo template (out/base.json of the release workflow): for
//       each platform (default: linux-x64 and linux-arm64)
//       <dir>/kamubase-types-<platform>.tar.gz and its manifest
//       <dir>/kamubase-types-<platform>.json
//   node scripts/types-bundle.ts backfill <version> --out <dir> [--upload]
//       the same for a core release made before bundles existed: fetches
//       that release's base.json, builds, and with --upload attaches the
//       bundles to the release (`gh release upload`, which never replaces an
//       asset that is already there)
//
// The bundle (a gzipped ustar tar; no links, every path under 256 bytes):
//
//   manifest.json   {format: 1, core, typescript, types_node, platform}
//   node_modules/   @kamubase/core at the template's version with what its
//                   types import (hono, better-auth, ...) and @types/node,
//                   at exactly the versions the template's pnpm-lock.yaml
//                   pins, laid out flat as npm would; only declaration files
//                   (.d.ts, .d.mts, .d.cts) and package.json files are kept
//   typescript/     the lib/ folder of @typescript/typescript-<platform> at
//                   the TypeScript version the lockfile pins: the native tsc
//                   binary (TypeScript 7 is a Go program) and the lib*.d.ts
//                   it reads from beside itself
//
// An app's files written into a folder next to node_modules/ (say w/<id>/)
// find it by walking up, exactly as in the repo; `typescript/tsc --noEmit
// -p tsconfig.json` there is the release build's typecheck.
//
// The manifest asset (kamubase-types-<platform>.json) says what the bundle
// is and how to verify it: {format, core, typescript, types_node, platform,
// asset, size, sha256}, sha256 being the hex SHA-256 of the .tar.gz.

import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { createGzip } from "node:zlib";
import { DEFAULT_REGISTRY, type RepoTemplate } from "./repo-template/generate.ts";

export const FORMAT = 1;
/** Platforms built by default: what the check machines run (Fly: x64) and developers' arm64 boxes. */
export const PLATFORMS = ["linux-x64", "linux-arm64"] as const;
export const RELEASES_URL = "https://github.com/kotisivukamu/kamubase/releases/download";
export const REPO = "kotisivukamu/kamubase";

export const assetName = (platform: string) => `kamubase-types-${platform}.tar.gz`;
export const manifestName = (platform: string) => `kamubase-types-${platform}.json`;

export interface BundleManifest {
  format: number;
  core: string;
  typescript: string;
  types_node: string;
  platform: string;
}

export interface AssetManifest extends BundleManifest {
  asset: string;
  size: number;
  sha256: string;
}

/**
 * The version pnpm-lock.yaml resolved for a direct dependency of the root
 * importer, without its peer suffix ("0.6.1(@better-auth/core@...)").
 */
export function lockedVersion(lock: string, name: string): string {
  const root = lock.split(/\n(?=\S)/).find((s) => s.startsWith("importers:"));
  const quoted = name.startsWith("@") ? `'${name}'` : name;
  const m = root?.match(new RegExp(`\\n {6}${quoted.replace(/[/@.]/g, "\\$&")}:\\n {8}specifier: [^\\n]*\\n {8}version: ([^\\s(]+)`));
  if (!m) throw new Error(`pnpm-lock.yaml does not pin ${name}`);
  return m[1];
}

const DECLARATION = /\.d\.[cm]?ts$/;

/** Everything but declarations and package.json files (links too); then the empty folders. */
export function prune(dir: string): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      prune(p);
      if (readdirSync(p).length === 0) rmSync(p, { recursive: true });
    } else if (!e.isFile() || (!DECLARATION.test(e.name) && e.name !== "package.json")) {
      rmSync(p);
    }
  }
}

/**
 * node_modules for the template's types, from its own lockfile: the repo's
 * package.json cut down to @kamubase/core and @types/node (pnpm keeps the
 * locked versions of what is left), installed flat (node-linker=hoisted, so
 * no links), no scripts run. Then checked against the lockfile and pruned.
 */
export function installTypes(template: RepoTemplate, dir: string, registry = DEFAULT_REGISTRY): void {
  const lock = template.files["pnpm-lock.yaml"];
  if (!lock) throw new Error("the template has no pnpm-lock.yaml");
  const pkg = JSON.parse(template.files["package.json"]!) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  const typesNode = pkg.devDependencies["@types/node"];
  if (!typesNode) throw new Error("the template's package.json has no @types/node");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "kamubase-types", private: true, type: "module", dependencies: pkg.dependencies, devDependencies: { "@types/node": typesNode } }, null, 2) + "\n",
  );
  writeFileSync(join(dir, "pnpm-lock.yaml"), lock);
  writeFileSync(join(dir, "pnpm-workspace.yaml"), (template.files["pnpm-workspace.yaml"] ?? "") + "\nnodeLinker: hoisted\nfetchRetries: 5\n");
  writeFileSync(join(dir, ".npmrc"), `registry=${registry}\n@kamubase:registry=${registry}\n`);
  execFileSync("pnpm", ["install", "--ignore-scripts", "--no-frozen-lockfile"], {
    cwd: dir,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const modules = join(dir, "node_modules");
  for (const name of ["@kamubase/core", "@types/node"]) {
    const got = (JSON.parse(readFileSync(join(modules, name, "package.json"), "utf8")) as { version: string }).version;
    const want = lockedVersion(lock, name);
    if (got !== want) throw new Error(`installed ${name}@${got}, the lockfile pins ${want}`);
  }
  rmSync(join(modules, ".bin"), { recursive: true, force: true });
  rmSync(join(modules, ".pnpm"), { recursive: true, force: true });
  for (const f of readdirSync(modules)) if (f.startsWith(".")) rmSync(join(modules, f), { recursive: true, force: true });
  prune(modules);
}

/** Whether bytes match an npm `dist.integrity` (sha512-<base64>). */
export function matchesIntegrity(bytes: Uint8Array, integrity: string): boolean {
  const m = /^sha512-(.+)$/.exec(integrity);
  if (!m) throw new Error(`unsupported integrity ${integrity}`);
  return createHash("sha512").update(bytes).digest("base64") === m[1];
}

async function fetchRetrying(url: string, accept?: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, accept ? { headers: { accept } } : {});
      if (res.ok) return res;
      await res.body?.cancel();
      if (res.status < 500 || attempt === 5) throw new Error(`${url}: HTTP ${res.status}`);
    } catch (err) {
      if (attempt === 5 || (err instanceof Error && /HTTP 4\d\d/.test(err.message))) throw err;
    }
    await new Promise((r) => setTimeout(r, attempt * 3000));
  }
}

/**
 * TypeScript's compiler for a platform: the lib/ of
 * @typescript/typescript-<platform>@<version> from the registry, checked
 * against the registry's integrity, into `dest`.
 */
export async function fetchCompiler(version: string, platform: string, dest: string, registry = DEFAULT_REGISTRY): Promise<void> {
  const name = `@typescript/typescript-${platform}`;
  const meta = (await (await fetchRetrying(`${registry.replace(/\/$/, "")}/${name.replace("/", "%2F")}/${version}`)).json()) as {
    dist: { tarball: string; integrity: string };
  };
  const bytes = new Uint8Array(await (await fetchRetrying(meta.dist.tarball)).arrayBuffer());
  if (!matchesIntegrity(bytes, meta.dist.integrity)) throw new Error(`${name}@${version}: the tarball does not match its integrity`);
  const tmp = mkdtempSync(join(tmpdir(), "kamubase-tsc-"));
  try {
    writeFileSync(join(tmp, "pkg.tgz"), bytes);
    execFileSync("tar", ["-xzf", join(tmp, "pkg.tgz"), "-C", tmp, "package/lib"]);
    rmSync(dest, { recursive: true, force: true });
    renameSync(join(tmp, "package", "lib"), dest);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  if (!(statSync(join(dest, "tsc")).mode & 0o100)) throw new Error(`${name}@${version}: lib/tsc is not executable`);
}

/** Every path under `dir` that is neither a file nor a folder (a bundle holds no links). */
function notPlain(dir: string, at = ""): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(dir, at))) {
    const rel = at ? `${at}/${name}` : name;
    const st = lstatSync(join(dir, rel));
    if (st.isDirectory()) out.push(...notPlain(dir, rel));
    else if (!st.isFile()) out.push(rel);
  }
  return out;
}

/**
 * The stage (manifest.json, node_modules/, typescript/) as a reproducible
 * gzipped ustar tar at `file`, and the asset manifest that describes it.
 * ustar, not GNU or pax: readers with no extension support (Deno's
 * @std/tar) read it, and tar fails here rather than there on a path too
 * long for it. Hard links (pnpm links identical files from its store) are
 * written as the files they are, so a bundle holds files and folders only.
 */
export async function pack(stage: string, manifest: BundleManifest, file: string): Promise<AssetManifest> {
  writeFileSync(join(stage, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  const odd = notPlain(stage);
  if (odd.length) throw new Error(`not a plain file or folder: ${odd.slice(0, 5).join(", ")}`);
  if (!existsSync(join(stage, "typescript", "tsc"))) throw new Error("the stage has no typescript/tsc");
  const tar = spawn(
    "tar",
    ["--format=ustar", "--hard-dereference", "--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "-cf", "-", "-C", stage, "manifest.json", "node_modules", "typescript"],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = new Promise<number | null>((resolve) => tar.on("close", resolve));
  await pipeline(tar.stdout, createGzip({ level: 9 }), createWriteStream(file));
  const code = await exited;
  if (code !== 0) throw new Error(`tar exited ${code}`);
  const bytes = readFileSync(file);
  return {
    ...manifest,
    asset: file.split("/").pop()!,
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

/** The bundles of a repo template, one per platform, with their manifests, into `out`. */
export async function buildBundles(
  template: RepoTemplate,
  out: string,
  platforms: readonly string[] = PLATFORMS,
  registry = DEFAULT_REGISTRY,
): Promise<AssetManifest[]> {
  const lock = template.files["pnpm-lock.yaml"]!;
  const core = lockedVersion(lock, "@kamubase/core");
  if (core !== template.version) throw new Error(`the template is of core ${template.version}, its lockfile pins ${core}`);
  const typescript = lockedVersion(lock, "typescript");
  const typesNode = lockedVersion(lock, "@types/node");
  const stage = mkdtempSync(join(tmpdir(), "kamubase-types-"));
  const made: AssetManifest[] = [];
  try {
    installTypes(template, join(stage, "install"), registry);
    mkdirSync(join(stage, "bundle"));
    renameSync(join(stage, "install", "node_modules"), join(stage, "bundle", "node_modules"));
    mkdirSync(out, { recursive: true });
    for (const platform of platforms) {
      await fetchCompiler(typescript, platform, join(stage, "bundle", "typescript"), registry);
      const manifest = await pack(
        join(stage, "bundle"),
        { format: FORMAT, core, typescript, types_node: typesNode, platform },
        join(out, assetName(platform)),
      );
      writeFileSync(join(out, manifestName(platform)), JSON.stringify(manifest, null, 2) + "\n");
      console.log(`${manifest.asset}: core ${core}, typescript ${typescript}, ${(manifest.size / 1024 / 1024).toFixed(1)} MB`);
      made.push(manifest);
    }
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
  return made;
}

export const tagOf = (version: string) => `@kamubase/core@${version}`;

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      platform: { type: "string", multiple: true },
      registry: { type: "string" },
      upload: { type: "boolean" },
    },
  });
  if (!values.out) throw new Error("--out <dir> is required");
  const platforms = values.platform ?? PLATFORMS;
  const registry = values.registry ?? DEFAULT_REGISTRY;
  if (command === "build" && positionals[0]) {
    await buildBundles(JSON.parse(readFileSync(positionals[0], "utf8")) as RepoTemplate, values.out, platforms, registry);
  } else if (command === "backfill" && positionals[0]) {
    const version = positionals[0];
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`not x.y.z: ${version}`);
    const res = await fetchRetrying(`${RELEASES_URL}/${encodeURIComponent(tagOf(version))}/base.json`);
    const template = (await res.json()) as RepoTemplate;
    const made = await buildBundles(template, values.out, platforms, registry);
    if (values.upload) {
      const files = made.flatMap((m) => [join(values.out!, m.asset), join(values.out!, manifestName(m.platform))]);
      execFileSync("gh", ["release", "upload", tagOf(version), ...files, "--repo", REPO], { stdio: "inherit" });
    }
  } else {
    throw new Error("usage: types-bundle.ts build <template.json> --out <dir> | backfill <version> --out <dir> [--upload]");
  }
}

if (import.meta.url === `file://${process.argv[1]}`) await main(process.argv.slice(2));
