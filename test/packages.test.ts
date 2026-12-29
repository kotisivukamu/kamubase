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
  assert.deepEqual(names.sort(), ["assistant", "comments", "courses", "newsletter"]);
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

test("Basecoat is vendored once, patched for the CSP, and Tailwind is pinned alike in the core and the template", () => {
  assert.equal(read("ui/basecoat/VERSION").trim(), "1.4.5");
  assert.match(read("ui/basecoat/LICENSE.md"), /MIT License/);
  const css = (dir: string): string[] =>
    readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? css(`${dir}/${e.name}`) : e.name.endsWith(".css") ? [`${dir}/${e.name}`] : [],
    );
  for (const file of css("ui/basecoat/css")) assert.doesNotMatch(read(file), /url\(\s*["']?data:/, `${file}: no data: URL (img-src 'self')`);
  const base = read("ui/basecoat/css/base/base.css");
  assert.equal(base.match(/kamubase patch: same-origin file/g)?.length, 6);
  assert.match(base, /@layer theme \{\s*:root \{/);
  // The core's build carries the marks as files and loads no script with an inline handler.
  const built = read("packages/kamubase/public/ui.css");
  assert.match(built, /\.btn/);
  assert.doesNotMatch(built, /url\(\s*["']?data:/);
  for (const svg of ["check", "check-dark", "chevron-down", "chevron-down-dark", "chevron-down-50", "chevron-down-50-dark"]) {
    assert.match(read(`packages/kamubase/public/basecoat-${svg}.svg`), /^<svg/);
  }
  const core = JSON.parse(read("packages/kamubase/package.json")).devDependencies;
  const template = JSON.parse(read("templates/base/package.json")).devDependencies;
  for (const name of ["tailwindcss", "@tailwindcss/cli"]) {
    assert.match(core[name], /^4\.\d+\.\d+$/, `${name} exact`);
    assert.equal(template[name], core[name], `${name}: the same version in the template`);
  }
});
