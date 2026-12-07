// A throwaway npm registry for the @kamubase packages, serving `pnpm pack`
// tarballs of this workspace: the generated customer repos install from it
// exactly as they install from npmjs (same .npmrc line, same
// `pnpm install --frozen-lockfile`), without publishing anything.
//
// It runs in a child process (spawnRegistry): the test drives pnpm with
// execFileSync, which would block a server in its own event loop.
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";

export interface LocalRegistry {
  /** Ends with a slash, like npmjs's. */
  url: string;
  versions: Record<string, string>;
  close(): Promise<void>;
}

interface Packed {
  manifest: Record<string, unknown> & { name: string; version: string };
  file: string;
  bytes: Buffer;
}

/** `pnpm pack` of each package into dir (workspace: ranges become versions). */
export function packWorkspace(root: string, dir: string, packages: string[]): void {
  for (const name of packages) {
    execFileSync("pnpm", ["--filter", name, "pack", "--pack-destination", dir], { cwd: root, stdio: "ignore" });
  }
}

/** Starts `node registry.ts <tarballDir>` and waits for the URL it prints. */
export async function spawnRegistry(tarballDir: string): Promise<LocalRegistry> {
  const child = spawn(process.execPath, [new URL(import.meta.url).pathname, tarballDir], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const line = await new Promise<string>((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes("\n")) resolve(out.split("\n")[0]!);
    });
    child.once("exit", (code) => reject(new Error(`registry exited with ${code}`)));
  });
  const { url, versions } = JSON.parse(line) as { url: string; versions: Record<string, string> };
  return {
    url,
    versions,
    close: () =>
      new Promise((resolve) => {
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}

export async function startRegistry(tarballDir: string): Promise<LocalRegistry> {
  const packed: Packed[] = readdirSync(tarballDir)
    .filter((f) => f.endsWith(".tgz"))
    .map((file) => {
      const path = join(tarballDir, file);
      const manifest = JSON.parse(execFileSync("tar", ["-xzOf", path, "package/package.json"], { encoding: "utf8" }));
      return { manifest, file, bytes: readFileSync(path) };
    });
  let base = "";
  const server: Server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
    const tarball = packed.find((p) => path === `/-/${p.file}`);
    if (tarball) {
      res.writeHead(200, { "content-type": "application/octet-stream" }).end(tarball.bytes);
      return;
    }
    const versions = packed.filter((p) => `/${p.manifest.name}` === path);
    if (versions.length === 0) {
      res.writeHead(404, { "content-type": "application/json" }).end('{"error":"not found"}');
      return;
    }
    const old = "2026-01-01T00:00:00.000Z";
    const doc = {
      name: versions[0]!.manifest.name,
      "dist-tags": { latest: versions.at(-1)!.manifest.version },
      time: { created: old, modified: old, ...Object.fromEntries(versions.map((v) => [v.manifest.version, old])) },
      versions: Object.fromEntries(
        versions.map((v) => [
          v.manifest.version,
          {
            ...v.manifest,
            dist: {
              tarball: `${base}-/${v.file}`,
              integrity: `sha512-${createHash("sha512").update(v.bytes).digest("base64")}`,
              shasum: createHash("sha1").update(v.bytes).digest("hex"),
            },
          },
        ]),
      ),
    };
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(doc));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("registry has no port");
  base = `http://127.0.0.1:${address.port}/`;
  return {
    url: base,
    versions: Object.fromEntries(packed.map((p) => [p.manifest.name, p.manifest.version])),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const registry = await startRegistry(process.argv[2]!);
  process.stdout.write(JSON.stringify({ url: registry.url, versions: registry.versions }) + "\n");
}
