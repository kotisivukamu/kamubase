// Helpers of the release workflow (.github/workflows/publish.yml), kept here
// so they are tested (test/release.test.ts):
//
//   node scripts/release.ts packages
//       one line per published package: <dir> <name> <version> <app>, where
//       <app> is the repo template released with it (talk, lms, news, base);
//       @kamubase/core first
//   node scripts/release.ts dist-tag <version> [<npm latest>]
//       the npm dist-tag to publish <version> under: `latest`, or for a
//       patch of an older line (a maintenance branch) `release-<major>.<minor>`
//       on 0.x and `release-<major>` from 1.0, so npm's `latest` never moves
//       back
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { publishedDirs } from "./changelog.ts";
import { APPS } from "./repo-template/generate.ts";

const root = fileURLToPath(new URL("..", import.meta.url));

function parse(version: string): [number, number, number] {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!m) throw new Error(`not x.y.z: ${version}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Negative when a < b. */
export function compare(a: string, b: string): number {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

export function distTag(version: string, latest: string | undefined): string {
  if (!latest || compare(version, latest) >= 0) return "latest";
  const [major, minor] = parse(version);
  return major === 0 ? `release-0.${minor}` : `release-${major}`;
}

export interface Published {
  dir: string;
  name: string;
  version: string;
  app: string;
}

/** Core first: the apps' published range names the core version of the workspace. */
export function publishedPackages(): Published[] {
  const all = publishedDirs().map((dir) => {
    const pkg = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")) as { name: string; version: string };
    const app = Object.entries(APPS).find(([, a]) => a.pkg === pkg.name)?.[0];
    if (!app) throw new Error(`${pkg.name} has no repo template in scripts/repo-template/generate.ts`);
    return { dir, name: pkg.name, version: pkg.version, app };
  });
  return [...all.filter((p) => p.name === "@kamubase/core"), ...all.filter((p) => p.name !== "@kamubase/core")];
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "packages") {
    for (const p of publishedPackages()) console.log(`${p.dir} ${p.name} ${p.version} ${p.app}`);
  } else if (command === "dist-tag") {
    if (!args[0]) throw new Error("usage: release.ts dist-tag <version> [<latest>]");
    console.log(distTag(args[0], args[1] || undefined));
  } else {
    throw new Error("usage: release.ts packages | dist-tag <version> [<latest>]");
  }
}
