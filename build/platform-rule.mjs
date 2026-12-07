// The platform rule: only @kamubase/core touches Node. App code (an app's or a
// customer repo's src/) never imports node:* or a bare built-in, never uses
// process.*, Buffer or NodeJS.*, so the same code can run in the browser
// later. One definition for both places that enforce it:
// test/platform-rule.test.ts (this repo's apps and templates) and the
// publish build (build/build.sh, a customer repo's src/ before anything of
// the repo runs).
//
// CLI: node platform-rule.mjs <dir>...  prints one line per problem and
// exits 1 when there is any.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { join } from "node:path";

// Built-ins can also be imported without the prefix ("fs", "crypto").
const bare = builtinModules
  .filter((m) => !m.startsWith("_"))
  .map((m) => m.replace(/[/]/g, "\\/"))
  .join("|");

export const RULES = [
  { pattern: /\b(from|import)\s*\(?\s*["']node:|\brequire\s*\(/, what: "a node: import or require()" },
  { pattern: new RegExp(`\\b(from|import)\\s*\\(?\\s*["'](${bare})["']`), what: "a Node built-in import" },
  { pattern: /\bprocess\s*[.[]/, what: "process.* (process.env, process.argv, ...)" },
  { pattern: /\bBuffer\b/, what: "Buffer" },
  { pattern: /\bNodeJS\./, what: "a NodeJS.* type" },
];

export const RULE_HELP =
  "App code must not use Node directly, so the same app can run in the browser later. " +
  "Go through the app package instead: app.env or readEnv() for variables, loadAssets() for files, " +
  "randomToken()/sha256Hex()/verifyHmacSha256Hex() for crypto.";

export function sourceFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|mts|cts|js|mjs|cjs|tsx|jsx)$/.test(e.name))
    .map((e) => join(e.parentPath, e.name));
}

/** "<file>:<line> uses <what>: <line text>" for every match in the file. */
export function problemsIn(file, name = file) {
  const problems = [];
  readFileSync(file, "utf8")
    .split("\n")
    .forEach((line, i) => {
      for (const { pattern, what } of RULES) {
        if (pattern.test(line)) problems.push(`${name}:${i + 1} uses ${what}: ${line.trim()}`);
      }
    });
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const problems = [];
  for (const dir of process.argv.slice(2)) {
    if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) continue;
    for (const file of sourceFiles(dir)) problems.push(...problemsIn(file));
  }
  if (problems.length > 0) {
    console.log(RULE_HELP);
    for (const p of problems) console.log(p);
    process.exit(1);
  }
  console.log("platform rule: ok");
}
