// The four published packages: what npm gets from each package.json, and the
// licence each tarball carries (a copy of the root LICENSE, which npm does not
// take from the workspace root).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const PACKAGES = {
  "packages/kamubase": "@kamubase/core",
  "apps/kamutalk": "@kamubase/comments",
  "apps/kamulms": "@kamubase/courses",
  "apps/kamunews": "@kamubase/newsletter",
};
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

for (const [dir, name] of Object.entries(PACKAGES)) {
  test(`${name} is publishable to the public registry`, () => {
    const pkg = JSON.parse(read(`${dir}/package.json`));
    assert.equal(pkg.name, name);
    assert.equal(pkg.private, undefined);
    assert.equal(pkg.license, "MIT");
    assert.deepEqual(pkg.publishConfig, { access: "public" });
    assert.equal(pkg.repository.url, "git+https://github.com/kotisivukamu/kamubase.git");
    assert.equal(pkg.repository.directory, dir);
    assert.equal(pkg.exports["."].default, "./dist/index.js");
    assert.ok(!pkg.files.some((f: string) => /test|\.env|docs/.test(f)), "no tests, env files or docs in files");
    assert.equal(read(`${dir}/LICENSE`), read("LICENSE"), `${dir}/LICENSE is a copy of the root LICENSE`);
    // Its own version (Changesets), x.y.z.
    assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
    // An app takes the library as a caret range: pnpm pack publishes
    // workspace:^ as ^<core version>. While an app is not migrated to a
    // breaking core it names the published old range itself (^0.2.0).
    for (const [dep, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies, ...pkg.peerDependencies })) {
      if (!dep.startsWith("@kamubase/")) continue;
      assert.match(range as string, /^(workspace:\^|\^\d+\.\d+\.\d+)$/, `${name}: ${dep} is workspace:^ or a published ^x.y.z range`);
    }
  });
}

test("the customer templates take their package from the workspace as workspace:^", () => {
  for (const app of ["base", "talk", "lms", "news"]) {
    const deps = JSON.parse(read(`templates/${app}/package.json`)).dependencies as Record<string, string>;
    for (const [dep, range] of Object.entries(deps)) if (dep.startsWith("@kamubase/")) assert.equal(range, "workspace:^", `templates/${app}: ${dep}`);
  }
});

test("the workspace root and the customer templates stay private", () => {
  for (const path of ["package.json", "templates/base/package.json", "templates/talk/package.json", "templates/lms/package.json", "templates/news/package.json"]) {
    assert.equal(JSON.parse(read(path)).private, true, path);
  }
});
