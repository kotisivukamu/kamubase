// Helpers of the release workflow (.github/workflows/publish.yml), kept here
// so they are tested (test/release.test.ts):
//
//   node scripts/release.ts packages
//       one line per published package: <dir> <name> <version> <apps>, where
//       <apps> are the repo templates released with it, comma-separated
//       (`-` for none). Only @kamubase/core is published, and every
//       template (talk, lms, news, chat, base) goes with its release.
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
  /** The repo templates (app ids, `<id>.json`) attached to its release. */
  apps: string[];
}

/** The published packages: @kamubase/core alone, with every repo template (a repo depends on core only). */
export function publishedPackages(): Published[] {
  return publishedDirs().map((dir) => {
    const pkg = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8")) as { name: string; version: string };
    if (pkg.name !== "@kamubase/core") throw new Error(`${dir}: only @kamubase/core is published; mark ${pkg.name} private`);
    return { dir, name: pkg.name, version: pkg.version, apps: Object.keys(APPS) };
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "packages") {
    for (const p of publishedPackages()) console.log(`${p.dir} ${p.name} ${p.version} ${p.apps.join(",") || "-"}`);
  } else if (command === "dist-tag") {
    if (!args[0]) throw new Error("usage: release.ts dist-tag <version> [<latest>]");
    console.log(distTag(args[0], args[1] || undefined));
  } else {
    throw new Error("usage: release.ts packages | dist-tag <version> [<latest>]");
  }
}
