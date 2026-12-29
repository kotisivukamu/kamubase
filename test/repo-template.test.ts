// The customer repo's file set (scripts/repo-template/generate.ts), without a
// registry: what it holds and leaves out. test/repo/ installs and boots it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { type App, APPS, BLUEPRINTS, DEFAULT_REGISTRY, generateFiles, renderTemplate } from "../scripts/repo-template/generate.ts";

const version = (JSON.parse(readFileSync(new URL("../packages/kamubase/package.json", import.meta.url), "utf8")) as { version: string }).version;

for (const app of Object.keys(APPS) as App[]) {
  test(`the ${app} repo template is standalone, with no workflow and no Dockerfile`, () => {
    const files = generateFiles(app, "1.2.3");
    const names = Object.keys(files);
    for (const required of ["package.json", "pnpm-workspace.yaml", ".npmrc", "tsconfig.json", "src/server.ts", "src/routes.ts", "src/ui/site.css", "src/ui/basecoat/VERSION", "src/ui/basecoat/LICENSE.md", "src/ui/basecoat/css/base/base.css", "src/ui/basecoat/js/dropdown-menu.js", "migrations/app/.gitkeep", "dev/seed.sql", "kamubase.json", "test/boot.test.ts", "AGENTS.md", "README.md", ".gitignore"]) {
      assert.ok(names.includes(required), `${app}: ${required}`);
    }
    // Only the platform's publish builds and deploys (build/build.sh): a
    // workflow or a Dockerfile in the repo would be a second path.
    assert.ok(!names.some((n) => n.startsWith(".forgejo/") || n.startsWith(".github/")), "no workflow");
    assert.ok(!names.some((n) => /(^|\/)Dockerfile$|\.dockerignore$/.test(n)), "no Dockerfile");
    assert.ok(!names.includes("fly.toml"), "the platform configures the machine");

    const pkg = JSON.parse(files["package.json"]!);
    // The repo depends on the library alone, pinned exactly: the blueprints are files here, not packages.
    assert.deepEqual(pkg.dependencies, { "@kamubase/core": "1.2.3" });
    assert.equal(pkg.name, "{{repoName}}");
    for (const [path, content] of Object.entries(files)) {
      if (path.startsWith("vendor/")) continue;
      assert.doesNotMatch(content, /workspace:/, path);
      assert.doesNotMatch(content, /%%[A-Z_]+%%/, path);
      assert.doesNotMatch(content, /_authToken|KAMU_NPM_TOKEN/, `${path}: no registry token`);
      assert.doesNotMatch(content, /@kamubase\/(comments|courses|newsletter|assistant)\b/, `${path}: no blueprint as a package`);
    }
    assert.match(files[".npmrc"]!, new RegExp(`^@kamubase:registry=${DEFAULT_REGISTRY.replace(/[.]/g, "\\.")}$`, "m"));
    assert.match(files["pnpm-workspace.yaml"]!, /minimumReleaseAgeExclude:\n {2}- "@kamubase\/\*"/);
    assert.match(files["pnpm-workspace.yaml"]!, /allowBuilds:\n {2}"@parcel\/watcher": false/);
    // Tailwind, exact, and the CSS built before the tests (public/site.css is build output, not in git).
    assert.match(pkg.devDependencies.tailwindcss, /^4\.\d+\.\d+$/);
    assert.equal(pkg.devDependencies["@tailwindcss/cli"], pkg.devDependencies.tailwindcss);
    assert.equal(pkg.scripts.build, "tailwindcss -i src/ui/site.css -o public/site.css --minify");
    assert.match(pkg.scripts.test, /^pnpm run build && /);
    assert.match(files[".gitignore"]!, /^public\/site\.css$/m);
    assert.ok(!names.includes("public/site.css"), "public/site.css is built");
    assert.equal(files["src/ui/basecoat/css/base/base.css"], readFileSync(new URL("../ui/basecoat/css/base/base.css", import.meta.url), "utf8"));
    assert.match(files["AGENTS.md"]!, /does not undo migrations/);
    assert.match(files["AGENTS.md"]!, /app\.secrets\.get/);
    assert.match(files["AGENTS.md"]!, /\{\{siteName\}\}/);

    // The blueprint's code, migrations and files, each in a folder of its name; kamubase.json says where they came from.
    const blueprints = APPS[app].blueprints as readonly string[];
    assert.deepEqual(JSON.parse(files["kamubase.json"]!), { blueprints: blueprints.map((name) => ({ name, from: "1.2.3" })) });
    for (const name of blueprints) {
      assert.ok(names.includes(`src/${name}/index.ts`), `${app}: src/${name}/index.ts`);
      assert.ok(names.includes(`src/${name}/README.md`), `${app}: src/${name}/README.md`);
      assert.ok(names.some((n) => n.startsWith(`migrations/${name}/`) && n.endsWith(".sql")), `${app}: migrations/${name}/`);
      assert.match(files["src/server.ts"]!, new RegExp(`from "\\./${name}/index\\.ts"`));
      assert.match(files["src/server.ts"]!, new RegExp(`blueprints: \\[${name}\\(`));
      assert.match(files["src/server.ts"]!, new RegExp(`appType: "${app}"`));
    }
    for (const n of names) {
      const top = n.split("/");
      if (["src", "migrations", "public", "vendor"].includes(top[0]!) && top.length > 2) {
        assert.ok(["app", ...blueprints].includes(top[1]!) || n.startsWith("src/ui/") || n.startsWith("src/site/") || n.startsWith("public/site/"), `${n} is in the folder of a blueprint, of the app, of the look (src/ui/) or of the public pages (src/site/, public/site/)`);
      }
    }
    assert.match(files["src/server.ts"]!, /migrations: new URL\("\.\.\/migrations\/app", import\.meta\.url\)/);
    // The public pages are the repo's own: every app wires them, the blueprints' apps too.
    assert.ok(names.includes("src/site/front.ts") && names.includes("src/site/shell.ts") && names.includes("public/site/sign-in.js"), `${app}: src/site/, public/site/`);
    assert.match(files["src/server.ts"]!, /^  publicShell,$/m);
    assert.match(files["src/server.ts"]!, /^await addPublicPages\(app\);$/m);
  });
}

test("the newsletter's repo carries its prebuilt email editor outside src/", () => {
  const files = generateFiles("news", "1.2.3");
  for (const f of ["vendor/newsletter/editor/editor.js", "vendor/newsletter/render/render.js", "vendor/newsletter/render/render.d.ts"]) assert.ok(f in files, f);
  assert.ok(!Object.keys(files).some((n) => n.startsWith("src/") && n.includes("render.js")));
});

test("each blueprint is the repo of one app id", () => {
  assert.deepEqual(Object.entries(APPS).flatMap(([, a]) => a.blueprints).sort(), Object.keys(BLUEPRINTS).sort());
});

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
