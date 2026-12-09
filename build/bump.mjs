// The update's bump: sets every @kamubase/* dependency of a customer repo's
// package.json to one exact version, in place. build.sh's update mode runs it
// before `pnpm install --lockfile-only` resolves the new lockfile.
//
//   node bump.mjs <package.json> <x.y.z>
//
// Fails when the version is not x.y.z or the file names no @kamubase package:
// an update that changes nothing is a mistake on the platform's side.
import { readFileSync, writeFileSync } from "node:fs";

/** The package.json text with every @kamubase/* set to version, and the names changed. */
export function bump(text, version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must be x.y.z, got ${version}`);
  const pkg = JSON.parse(text);
  const changed = [];
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const deps = pkg[field];
    if (!deps || typeof deps !== "object") continue;
    for (const name of Object.keys(deps)) {
      if (!name.startsWith("@kamubase/")) continue;
      deps[name] = version;
      changed.push(name);
    }
  }
  if (!changed.length) throw new Error("package.json depends on no @kamubase package");
  return { text: JSON.stringify(pkg, null, 2) + "\n", changed };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [file, version] = process.argv.slice(2);
  if (!file || !version) throw new Error("usage: node bump.mjs <package.json> <x.y.z>");
  const { text, changed } = bump(readFileSync(file, "utf8"), version);
  writeFileSync(file, text);
  console.log(`${changed.join(", ")} -> ${version}`);
}
