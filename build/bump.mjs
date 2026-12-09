// The update's bump: sets @kamubase/core in a customer repo's package.json
// to one exact version, in place. build.sh's update mode runs it before the
// lockfile is resolved again.
//
//   node bump.mjs <package.json> <x.y.z>
//
// A customer repo depends on @kamubase/core alone (its blueprints are its
// own code), so an update is always a core update. Fails when the version is
// not x.y.z or the repo does not depend on @kamubase/core: an update that
// changes nothing is a mistake on the platform's side.
import { readFileSync, writeFileSync } from "node:fs";

const CORE = "@kamubase/core";
const FIELDS = ["dependencies", "devDependencies", "optionalDependencies"];

/** The package.json text with @kamubase/core set to version. */
export function bump(text, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must be x.y.z, got ${version}`);
  const pkg = JSON.parse(text);
  const fields = FIELDS.filter((field) => pkg[field] && typeof pkg[field] === "object" && CORE in pkg[field]);
  if (!fields.length) throw new Error(`package.json does not depend on ${CORE}`);
  for (const field of fields) pkg[field][CORE] = version;
  return JSON.stringify(pkg, null, 2) + "\n";
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, version] = process.argv.slice(2);
  if (!file || !version) throw new Error("usage: node bump.mjs <package.json> <x.y.z>");
  writeFileSync(file, bump(readFileSync(file, "utf8"), version));
  console.log(`${CORE} -> ${version}`);
}
