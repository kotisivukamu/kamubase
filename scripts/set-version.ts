// Sets the one version of the four published packages (@kamubase/core,
// @kamubase/comments, @kamubase/courses, @kamubase/newsletter):
//   node scripts/set-version.ts 0.2.0
// The release workflow (.github/workflows/publish.yml) runs it with the
// version of the release tag before it builds; nobody commits a version.
import { readFileSync, writeFileSync } from "node:fs";

const version = process.argv[2] ?? "";
if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`usage: set-version.ts x.y.z (got "${version}")`);
for (const dir of ["packages/kamubase", "apps/kamutalk", "apps/kamulms", "apps/kamunews"]) {
  const path = new URL(`../${dir}/package.json`, import.meta.url);
  const text = readFileSync(path, "utf8");
  const next = text.replace(/^ {2}"version": "[^"]+",$/m, `  "version": "${version}",`);
  if (next === text && !text.includes(`"version": "${version}"`)) throw new Error(`no version line in ${dir}/package.json`);
  writeFileSync(path, next);
}
console.log(`version ${version}`);
