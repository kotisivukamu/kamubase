// The customer repo's file set (scripts/repo-template/generate.ts), without a
// registry: what it holds and leaves out. test/repo/ installs and boots it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type App, APPS, DEFAULT_REGISTRY, generateFiles, renderTemplate } from "../scripts/repo-template/generate.ts";

const version = (JSON.parse(readFileSync(new URL("../apps/kamutalk/package.json", import.meta.url), "utf8")) as { version: string }).version;

for (const app of Object.keys(APPS) as App[]) {
  test(`the ${app} repo template is standalone, with no workflow and no Dockerfile`, () => {
    const files = generateFiles(app, "1.2.3");
    const names = Object.keys(files);
    for (const required of ["package.json", "pnpm-workspace.yaml", ".npmrc", "tsconfig.json", "src/server.ts", "src/routes.ts", "public/site.css", "test/boot.test.ts", "AGENTS.md", "README.md", ".gitignore"]) {
      assert.ok(names.includes(required), `${app}: ${required}`);
    }
    assert.ok(names.some((n) => n.startsWith("migrations/")), `${app}: migrations`);
    // Only the platform's publish builds and deploys (build/build.sh): a
    // workflow or a Dockerfile in the repo would be a second path.
    assert.ok(!names.some((n) => n.startsWith(".forgejo/") || n.startsWith(".github/")), "no workflow");
    assert.ok(!names.some((n) => /(^|\/)Dockerfile$|\.dockerignore$/.test(n)), "no Dockerfile");
    assert.ok(!names.includes("fly.toml"), "the platform configures the machine");

    const pkg = JSON.parse(files["package.json"]!);
    assert.deepEqual(pkg.dependencies, { [APPS[app].pkg]: "1.2.3" });
    assert.equal(pkg.name, "{{repoName}}");
    for (const [path, content] of Object.entries(files)) {
      assert.doesNotMatch(content, /workspace:/, path);
      assert.doesNotMatch(content, /%%[A-Z_]+%%/, path);
      assert.doesNotMatch(content, /_authToken|KAMU_NPM_TOKEN/, `${path}: no registry token`);
    }
    assert.match(files[".npmrc"]!, new RegExp(`^@kamubase:registry=${DEFAULT_REGISTRY.replace(/[.]/g, "\\.")}$`, "m"));
    assert.match(files["pnpm-workspace.yaml"]!, /minimumReleaseAgeExclude:\n {2}- "@kamubase\/\*"/);
    assert.match(files["AGENTS.md"]!, /does not undo migrations/);
    assert.match(files["AGENTS.md"]!, new RegExp(`${APPS[app].handle}\\.secrets\\.get`));
    assert.match(files["AGENTS.md"]!, /\{\{siteName\}\}/);
  });
}

test("the platform's substitution fills both placeholders, once", () => {
  const files = renderTemplate(generateFiles("talk", version), { siteName: "Kahvila {{repoName}}", repoName: "kahvila-talk" });
  assert.equal(JSON.parse(files["package.json"]!).name, "kahvila-talk");
  assert.match(files["AGENTS.md"]!, /^# Kahvila \{\{repoName\}\}: backend/);
  assert.throws(() => renderTemplate({}, { siteName: "x", repoName: "Not A Repo" }), /bad repo name/);
});

test("an unknown app or a range instead of a version is refused", () => {
  assert.throws(() => generateFiles("shop" as App, "1.0.0"), /unknown app/);
  assert.throws(() => generateFiles("talk", "^1.0.0"), /x\.y\.z/);
});
