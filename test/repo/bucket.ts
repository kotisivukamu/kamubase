// A stand-in for the build bucket's presigned URLs: GET and PUT of plain
// files in one directory, over HTTP on 127.0.0.1, so build/build.sh runs
// exactly as in the build machine (curl against URLs it was given).
//
// It runs in a child process (spawnBucket), like registry.ts: the test runs
// build.sh with execFileSync, which would block a server in its own loop.
import { spawn } from "node:child_process";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { createServer } from "node:http";
import { basename, join } from "node:path";

export interface LocalBucket {
  /** A URL for the object `name` (GET or PUT). */
  url(name: string): string;
  close(): Promise<void>;
}

export async function spawnBucket(dir: string): Promise<LocalBucket> {
  const child = spawn(process.execPath, [new URL(import.meta.url).pathname, dir], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const base = await new Promise<string>((resolve, reject) => {
    let out = "";
    child.stdout.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      if (out.includes("\n")) resolve(out.split("\n")[0]!);
    });
    child.once("exit", (code) => reject(new Error(`bucket exited with ${code}`)));
  });
  return {
    url: (name) => `${base}${name}`,
    close: () =>
      new Promise((resolve) => {
        child.once("exit", () => resolve());
        child.kill();
      }),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const dir = process.argv[2]!;
  const server = createServer((req, res) => {
    const path = join(dir, basename(decodeURIComponent((req.url ?? "/").split("?")[0]!)));
    if (req.method === "PUT") {
      req.pipe(createWriteStream(path)).on("finish", () => res.writeHead(200).end());
    } else if (req.method === "GET" && existsSync(path)) {
      res.writeHead(200);
      createReadStream(path).pipe(res);
    } else {
      res.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    if (address && typeof address === "object") process.stdout.write(`http://127.0.0.1:${address.port}/\n`);
  });
}
