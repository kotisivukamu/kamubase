// The update's bump: sets the repo's own @kamubase package in a customer
// repo's package.json to one exact version, in place. build.sh's update mode
// runs it before the lockfile is resolved again.
//
//   node bump.mjs <package.json> <x.y.z> [<package name>]
//
// Each @kamubase package has its own version, so the version belongs to one
// package: the one named, or else the repo's own, which is its one
// @kamubase dependency other than @kamubase/core (an app repo), or
// @kamubase/core when that is all it depends on (a base repo). Any other
// @kamubase dependency is left as it is.
//
// Fails when the version is not x.y.z, the named package is not a
// dependency, or the repo's own package is not clear: an update that
// changes nothing, or the wrong thing, is a mistake on the platform's side.
import { readFileSync, writeFileSync } from "node:fs";

const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];

/** The package.json text with the package set to version, and its name. */
export function bump(text, version, name) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must be x.y.z, got ${version}`);
  const pkg = JSON.parse(text);
  const found = [];
  for (const field of FIELDS) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object") continue;
    for (const dep of Object.keys(deps)) if (dep.startsWith("@kamubase/")) found.push({ field, dep });
  }
  if (!found.length) throw new Error("package.json depends on no @kamubase package");
  let targets;
  if (name) {
    targets = found.filter((f) => f.dep === name);
    if (!targets.length) throw new Error(`package.json does not depend on ${name}`);
  } else {
    const apps = [...new Set(found.map((f) => f.dep).filter((d) => d !== "@kamubase/core"))];
    if (apps.length > 1) throw new Error(`package.json depends on ${apps.join(", ")}: name the package to update`);
    const own = apps[0] ?? "@kamubase/core";
    targets = found.filter((f) => f.dep === own);
  }
  for (const { field, dep } of targets) pkg[field][dep] = version;
  return { text: JSON.stringify(pkg, null, 2) + "\n", changed: targets[0].dep };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, version, name] = process.argv.slice(2);
  if (!file || !version) throw new Error("usage: node bump.mjs <package.json> <x.y.z> [<package name>]");
  const { text, changed } = bump(readFileSync(file, "utf8"), version, name || undefined);
  writeFileSync(file, text);
  console.log(`${changed} -> ${version}`);
}
