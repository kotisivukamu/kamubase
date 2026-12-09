// The one published package, @kamubase/core: what npm gets from its
// package.json and the licence its tarball carries (a copy of the root
// LICENSE, which npm does not take from the workspace root). The blueprints
// and the template are private: their code reaches a customer repo as
// files, never as a package.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("@kamubase/core is publishable to the public registry", () => {
  const dir = "packages/kamubase";
  const pkg = JSON.parse(read(`${dir}/package.json`));
  assert.equal(pkg.name, "@kamubase/core");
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
});

test("the blueprints are private and depend on the workspace's core alone", () => {
  const names = readdirSync(new URL("../blueprints/", import.meta.url));
  assert.deepEqual(names.sort(), ["comments", "courses", "newsletter"]);
  for (const name of names) {
    const pkg = JSON.parse(read(`blueprints/${name}/package.json`));
    assert.equal(pkg.private, true, name);
    assert.equal(pkg.publishConfig, undefined, name);
    assert.deepEqual(pkg.dependencies, { "@kamubase/core": "workspace:*" }, name);
  }
});

test("the workspace root and the base template stay private, the template on the workspace's core", () => {
  for (const path of ["package.json", "templates/base/package.json"]) assert.equal(JSON.parse(read(path)).private, true, path);
  assert.deepEqual(JSON.parse(read("templates/base/package.json")).dependencies, { "@kamubase/core": "workspace:^" });
});
