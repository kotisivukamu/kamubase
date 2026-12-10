// Builds the browser runtime of @kamubase/core into browser/dist/:
//
//   runtime.js          the library (src/) with the browser host (this
//                       folder) in place of src/node/, and its dependencies
//                       (hono, better-auth, kysely, ...), one ES module
//   sqlite/index.mjs    SQLite WASM (@sqlite.org/sqlite-wasm), loaded by
//   sqlite/sqlite3.wasm runtime.js at boot
//   library-files.json  the files the library reads at run time: its
//                       package.json and public/ (ui.css, basecoat.js, ...;
//                       run scripts/build-ui.ts first, as `pnpm build` does),
//                       by their path in the worker's file tree
//   manifest.json       version, and each file's size and SHA-256
//
//   node browser/build.ts [--tar <file.tar.gz>]
//
// The build fails on any node:* import (or @hono/node-server) left after
// src/node/ is cut out: the library's (the platform rule should have
// caught it) or a dependency's.

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { builtinModules, createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const lib = resolve(here, "..");
const src = join(lib, "src");
const out = join(here, "dist");
const require = createRequire(import.meta.url);

/** Where the library's files are in the worker's file tree. */
export const LIBRARY_ROOT = "/node_modules/@kamubase/core";

const builtins = new Set(builtinModules.flatMap((m) => [m, `node:${m}`]));

const browserPlatform: esbuild.Plugin = {
  name: "kamubase-browser",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.kind === "entry-point") return undefined;
      const fromLibrary = args.importer.startsWith(src + "/");
      if (fromLibrary && args.path === "./node/install.ts" && args.importer === join(src, "index.ts")) {
        // The Node host's installer: the browser host is installed at boot instead.
        return { path: "node-install", namespace: "kamubase-empty" };
      }
      if (args.path.startsWith(".") && fromLibrary && resolve(dirname(args.importer), args.path).startsWith(join(src, "node") + "/")) {
        return { errors: [{ text: `${relative(lib, args.importer)} imports ${args.path}: src/node/ is the Node host, never in the browser build` }] };
      }
      if (builtins.has(args.path) || args.path === "@hono/node-server") {
        return { errors: [{ text: `${args.path} is imported by ${relative(lib, args.importer)}: there is no ${args.path} in the browser (see src/host.ts)` }] };
      }
      return undefined;
    });
    build.onLoad({ filter: /.*/, namespace: "kamubase-empty" }, () => ({ contents: "", loader: "js" }));
    // The library's own files: import.meta.url is their place in the worker's
    // file tree, so `new URL("../public", import.meta.url)` finds public/
    // there (the host reads file: URLs from the tree).
    build.onLoad({ filter: /\/src\/.*\.ts$/ }, (args) => {
      if (!args.path.startsWith(src + "/")) return undefined;
      const url = `file://${LIBRARY_ROOT}/${relative(lib, args.path)}`;
      return { contents: readFileSync(args.path, "utf8").replaceAll("import.meta.url", JSON.stringify(url)), loader: "ts" };
    });
  },
};

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function buildBrowserRuntime(): Promise<{ dir: string; files: Record<string, { bytes: number; sha256: string }> }> {
  const pkg = JSON.parse(readFileSync(join(lib, "package.json"), "utf8")) as { version: string };
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "sqlite"), { recursive: true });

  const result = await esbuild.build({
    entryPoints: { runtime: join(here, "runtime.ts") },
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2023",
    conditions: ["browser"],
    mainFields: ["browser", "module", "main"],
    plugins: [browserPlatform],
    minify: true,
    legalComments: "linked",
    metafile: true,
    outdir: out,
    logLevel: "warning",
  });

  // SQLite WASM, next to runtime.js.
  const sqliteDir = join(dirname(require.resolve("@sqlite.org/sqlite-wasm/package.json")), "dist");
  for (const f of ["index.mjs", "sqlite3.wasm"]) copyFileSync(join(sqliteDir, f), join(out, "sqlite", f));

  // The library's files the worker's tree needs: package.json and public/.
  const files: Record<string, string> = {};
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const addTree = (from: string, to: string) => {
    for (const e of readdirSync(from, { withFileTypes: true })) {
      if (e.isDirectory()) addTree(join(from, e.name), `${to}/${e.name}`);
      else {
        try {
          files[`${to}/${e.name}`] = decoder.decode(readFileSync(join(from, e.name)));
        } catch {
          throw new Error(`${join(from, e.name)} is not UTF-8 text: library-files.json holds text only`);
        }
      }
    }
  };
  files[`${LIBRARY_ROOT}/package.json`] = readFileSync(join(lib, "package.json"), "utf8");
  if (!statSync(join(lib, "public", "ui.css"), { throwIfNoEntry: false })) throw new Error("public/ui.css is missing: run `pnpm build` (scripts/build-ui.ts) first");
  addTree(join(lib, "public"), `${LIBRARY_ROOT}/public`);
  writeFileSync(join(out, "library-files.json"), JSON.stringify(files));

  const listed: Record<string, { bytes: number; sha256: string }> = {};
  const walk = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else {
        const bytes = readFileSync(p);
        listed[relative(out, p)] = { bytes: bytes.length, sha256: sha256(bytes) };
      }
    }
  };
  walk(out);
  writeFileSync(
    join(out, "manifest.json"),
    `${JSON.stringify({ name: "@kamubase/core/browser", version: pkg.version, entry: "runtime.js", libraryRoot: LIBRARY_ROOT, files: listed }, null, 2)}\n`,
  );
  return { dir: out, files: listed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const t0 = performance.now();
  const { dir, files } = await buildBrowserRuntime();
  for (const [name, f] of Object.entries(files)) console.log(`${name.padEnd(22)} ${(f.bytes / 1024).toFixed(0).padStart(6)} KiB`);
  const tar = process.argv.indexOf("--tar");
  if (tar > 0) {
    const file = resolve(process.argv[tar + 1] ?? "kamubase-browser.tar.gz");
    execFileSync("tar", ["-czf", file, "-C", dir, "."]);
    console.log(`${file}: ${(statSync(file).size / 1024).toFixed(0)} KiB`);
  }
  console.log(`browser runtime built in ${Math.round(performance.now() - t0)} ms`);
}
