// App code must run on Node now and in the browser later (the editor preview
// with SQLite WASM), so only @kamubase/core may touch Node. This fails on any
// Node-only API in the source of an app or a template. The rule itself is
// build/platform-rule.mjs, which the publish build of a customer repo runs
// too.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { CORE_RULE_HELP, coreProblemsIn, problemsIn, RULE_HELP, sourceFiles } from "../build/platform-rule.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));

// Files allowed to use Node anyway, each with the reason. Keep it empty if at all possible.
const ALLOWED: Record<string, string> = {};

function appSourceDirs(): string[] {
  const dirs: string[] = [];
  for (const group of ["blueprints", "templates"]) {
    for (const entry of readdirSync(join(root, group), { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(join(root, group, entry.name, "src"));
    }
  }
  return dirs;
}

test("blueprint and template code uses no Node APIs; only @kamubase/core does", () => {
  const dirs = appSourceDirs();
  assert.ok(dirs.length >= 4, `expected the blueprints and the template, found ${dirs.join(", ")}`);
  const problems: string[] = [];
  for (const dir of dirs) {
    for (const file of sourceFiles(dir)) {
      const name = relative(root, file);
      if (name in ALLOWED) continue;
      problems.push(...problemsIn(file, name));
    }
  }
  assert.deepEqual(problems, [], `${RULE_HELP}\n${problems.join("\n")}`);
});

test("@kamubase/core uses Node only in its Node host (src/node/), so its browser build cannot break unseen", () => {
  const src = join(root, "packages/kamubase/src");
  const files = sourceFiles(src).filter((f) => !relative(src, f).startsWith("node/"));
  assert.ok(files.length > 40, `expected the library's sources, found ${files.length}`);
  const problems = files.flatMap((f) => coreProblemsIn(f, relative(root, f)));
  assert.deepEqual(problems, [], `${CORE_RULE_HELP}\n${problems.join("\n")}`);
});

test("the core rule catches what it is for", () => {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-core-rule-"));
  const file = join(dir, "x.ts");
  writeFileSync(
    file,
    [
      'import { readFileSync } from "node:fs";',
      'import type { DatabaseSync } from "node:sqlite";',
      "import {",
      "  serve,",
      '} from "@hono/node-server";',
      'import "node:path";',
      'const os = await import("os");',
      "// process.env in a comment is fine",
      "const env = process.env;",
      'const b = Buffer.from("x");',
    ].join("\n"),
  );
  const problems = coreProblemsIn(file, "x.ts");
  assert.deepEqual(
    problems.map((p) => p.split(" ").slice(0, 3).join(" ")),
    ["x.ts:1 imports node:fs", "x.ts:3 imports @hono/node-server", "x.ts:6 imports node:path", "x.ts:7 imports os", "x.ts:9 uses process.*", "x.ts:10 uses Buffer:"],
  );
});
