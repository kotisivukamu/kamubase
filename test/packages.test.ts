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
  });
}

test("the workspace root and the customer templates stay private", () => {
  for (const path of ["package.json", "templates/base/package.json", "templates/talk/package.json", "templates/lms/package.json", "templates/news/package.json"]) {
    assert.equal(JSON.parse(read(path)).private, true, path);
  }
});
