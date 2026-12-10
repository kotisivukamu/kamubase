// The platform rule: only @kamubase/core touches Node. App code (an app's or a
// customer repo's src/) never imports node:* or a bare built-in, never uses
// process.*, Buffer or NodeJS.*, so the same code can run in the browser
// later. One definition for both places that enforce it:
// test/platform-rule.test.ts (this repo's apps and templates) and the
// publish build (build/build.sh, a customer repo's src/ before anything of
// the repo runs).
//
// The same holds inside @kamubase/core itself, outside its Node host
// (packages/kamubase/src/node/): the library is built a second time for the
// browser (packages/kamubase/browser/, Studio's preview), where node:* does
// not exist. `coreProblemsIn` is that rule; test/platform-rule.test.ts runs
// it over the library's src/. Type-only imports pass there (they are erased,
// and the browser host implements node:sqlite's API).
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

export const CORE_RULE_HELP =
  "@kamubase/core runs in the browser too (browser/, the editor's preview): only its Node host, src/node/, may use Node. " +
  "Elsewhere go through host() (src/host.ts) and add what is missing to the Host interface, with both implementations.";

/** Modules only the Node host may import for their values. */
const NODE_ONLY = new RegExp(`^(node:.*|${bare}|@hono/node-server)$`);
const IMPORT = /(?:^|\n)[ \t]*(import|export)\s+(type\s+)?(?:[^;'"]*?\s+from\s*)?["']([^"']+)["']/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*["']([^"']+)["']/g;
const CORE_LINE_RULES = [
  { pattern: /\brequire\s*\(/, what: "require()" },
  { pattern: /\bprocess\s*[.[]/, what: "process.* (process.env, process.argv, ...)" },
  { pattern: /\bBuffer\b/, what: "Buffer" },
  { pattern: /\bNodeJS\./, what: "a NodeJS.* type" },
];

/** "<file>:<line> ..." for each Node use in a library file outside src/node/ (comments skipped). */
export function coreProblemsIn(file, name = file) {
  const text = readFileSync(file, "utf8");
  const lineOf = (index) => text.slice(0, index).split("\n").length;
  const problems = [];
  for (const m of text.matchAll(IMPORT)) {
    if (!m[2] && NODE_ONLY.test(m[3])) {
      const at = m.index + m[0].length - m[0].trimStart().length;
      problems.push(`${name}:${lineOf(at)} imports ${m[3]} (only src/node/ may; a type-only import is fine)`);
    }
  }
  for (const m of text.matchAll(DYNAMIC_IMPORT)) {
    if (NODE_ONLY.test(m[1])) problems.push(`${name}:${lineOf(m.index)} imports ${m[1]} (only src/node/ may)`);
  }
  text.split("\n").forEach((line, i) => {
    const code = line.trim();
    if (code.startsWith("//") || code.startsWith("*") || code.startsWith("/*")) return;
    for (const { pattern, what } of CORE_LINE_RULES) {
      if (pattern.test(code)) problems.push(`${name}:${i + 1} uses ${what}: ${code}`);
    }
  });
  return problems;
}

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
