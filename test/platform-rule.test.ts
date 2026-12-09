// App code must run on Node now and in the browser later (the editor preview
// with SQLite WASM), so only @kamubase/core may touch Node. This fails on any
// Node-only API in the source of an app or a template. The rule itself is
// build/platform-rule.mjs, which the publish build of a customer repo runs
// too.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { problemsIn, RULE_HELP, sourceFiles } from "../build/platform-rule.mjs";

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
