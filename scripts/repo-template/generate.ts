// The file set of a new customer backend repo, made from templates/<app>/.
// This is the one place that says what a customer repo is: the release
// workflow turns it into a JSON template per app (with a lockfile resolved
// against the registry) and attaches it to the GitHub release, and a hosting
// platform fetches that JSON when it creates a repo and fills in the two
// placeholders.
//
//   node scripts/repo-template/generate.ts template --app talk --version 0.2.0 --out talk.json
//       the JSON template: files with {{siteName}} and {{repoName}} left in,
//       plus pnpm-lock.yaml (runs `pnpm install --lockfile-only` against the
//       registry)
//   node scripts/repo-template/generate.ts render talk.json <dir> --site-name "Blogi" --repo-name acme-talk
//       writes a repo from a JSON template, the same substitution a platform does
//
// --registry <url> replaces the public npm registry (tests run a local one).
//
// Not in the file set, on purpose: no workflow (.github/, .forgejo/) and no
// Dockerfile. Nothing in a customer repo builds or deploys it: the
// platform's publish builds main with build/build.sh in a throwaway machine
// and assembles the image itself (runtime base + the built /app), so a
// workflow would be a second, editable path and a Dockerfile one that
// silently drifts from build/. Local work is `pnpm test` / `pnpm dev`
// (README.md). No fly.toml either: the platform configures the machine.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../..", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));

/** Where the @kamubase packages are published: the public npm registry. */
export const DEFAULT_REGISTRY = "https://registry.npmjs.org/";

export const APPS = {
  talk: { pkg: "@kamubase/comments", factory: "createTalk", handle: "talk", role: "moderator", what: "comments (kamutalk)", rolesNote: "" },
  lms: { pkg: "@kamubase/courses", factory: "createLms", handle: "lms", role: "teacher", what: "courses (kamulms)", rolesNote: "" },
  news: { pkg: "@kamubase/newsletter", factory: "createNews", handle: "news", role: "editor", what: "a newsletter (kamunews)", rolesNote: "" },
  // The empty app: accounts, the control panel, the superadmins' /mcp; no roles until the repo declares one.
  base: {
    pkg: "@kamubase/core",
    factory: "createApp",
    handle: "app",
    role: "staff",
    what: "an app built on the library itself, with no features of its own yet",
    rolesNote:
      ' This app declares no roles yet: before using one, add it in `src/server.ts` (`createApp({ roles: [{ name: "staff", label: { fi: "Henkilökunta", en: "Staff", sv: "Personal" } }] })`); a superadmin then gives it to people by address in the control panel.',
  },
} as const;
export type App = keyof typeof APPS;

/** Filled in by the platform when it creates the repo. */
export const PLACEHOLDERS = { siteName: "{{siteName}}", repoName: "{{repoName}}" } as const;

/** Copied as they are from templates/<app>/. */
const COPIED_DIRS = ["src", "migrations", "public"];
const COPIED_FILES = ["tsconfig.json", "README.md"];

export interface RepoTemplate {
  app: App;
  version: string;
  /** Path -> content (all text), placeholders still in. */
  files: Record<string, string>;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => join(e.parentPath, e.name));
}

/** Replaces %%KEY%% (generator-time values; {{...}} stays for the platform). */
function fill(text: string, values: Record<string, string>): string {
  return text.replace(/%%([A-Z_]+)%%/g, (m, key: string) => {
    const v = values[key];
    if (v === undefined) throw new Error(`no value for ${m}`);
    return v;
  });
}

/**
 * The repo's files for one app at one package version, without the lockfile
 * (which needs the registry) and with the placeholders left in.
 */
export function generateFiles(app: App, version: string, registry = DEFAULT_REGISTRY): Record<string, string> {
  if (!(app in APPS)) throw new Error(`unknown app ${app}; one of ${Object.keys(APPS).join(", ")}`);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must be x.y.z, got ${version}`);
  if (!registry.endsWith("/")) throw new Error(`registry must end with /, got ${registry}`);
  const meta = APPS[app];
  const dir = join(root, "templates", app);
  const files: Record<string, string> = {};

  for (const sub of COPIED_DIRS) {
    for (const file of walk(join(dir, sub))) files[relative(dir, file)] = readFileSync(file, "utf8");
  }
  for (const name of COPIED_FILES) files[name] = readFileSync(join(dir, name), "utf8");

  // package.json from the workspace template's, with the registry version
  // pinned exactly: moving to a new version is a visible commit.
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    scripts: Record<string, string>;
    engines: Record<string, string>;
  };
  if (Object.keys(pkg.dependencies).join() !== meta.pkg) {
    throw new Error(`templates/${app}/package.json must depend on ${meta.pkg} alone`);
  }
  files["package.json"] =
    JSON.stringify(
      {
        name: PLACEHOLDERS.repoName,
        private: true,
        type: "module",
        engines: pkg.engines,
        scripts: { ...pkg.scripts, test: "node --test test/*.test.ts" },
        dependencies: { [meta.pkg]: version },
        devDependencies: pkg.devDependencies,
      },
      null,
      2,
    ) + "\n";

  files[".npmrc"] =
    `# The @kamubase packages come from the public npm registry; no token is\n` +
    `# needed. Never write a token into this file.\n` +
    `@kamubase:registry=${registry}\n`;
  files["pnpm-workspace.yaml"] =
    `# pnpm holds back packages younger than a day; the @kamubase releases\n` +
    `# this repo pins are taken at once.\n` +
    `minimumReleaseAgeExclude:\n  - "@kamubase/*"\n`;
  files[".gitignore"] = "node_modules\ndata\n.env\n";
  files["test/boot.test.ts"] = readFileSync(join(here, "boot.test.ts"), "utf8");
  files["AGENTS.md"] = fill(readFileSync(join(here, "AGENTS.md"), "utf8"), {
    APP: app,
    PKG: meta.pkg,
    FACTORY: meta.factory,
    HANDLE: meta.handle,
    ROLE: meta.role,
    WHAT: meta.what,
    ROLES_NOTE: meta.rolesNote,
    // The empty app depends on the library itself; the others re-export it.
    REEXPORT: meta.pkg === "@kamubase/core" ? " (the library)" : " (which re-exports the library `@kamubase/core`)",
    NOT_FROM: meta.pkg === "@kamubase/core" ? "`hono`" : "`@kamubase/core` or `hono`",
    THROUGH: meta.pkg === "@kamubase/core" ? "" : ` (through \`${meta.pkg}\`)`,
  });

  return Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
}

/** The platform's substitution: exactly this, so a platform that does the same is tested here. */
export function renderTemplate(files: Record<string, string>, values: { siteName: string; repoName: string }): Record<string, string> {
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(values.repoName)) throw new Error(`bad repo name ${values.repoName}`);
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    out[path] = content.replace(/\{\{(siteName|repoName)\}\}/g, (_, key: "siteName" | "repoName") => values[key]);
  }
  return out;
}

export function writeRepo(dir: string, files: Record<string, string>): void {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
}

/**
 * The JSON template: the files plus a pnpm-lock.yaml resolved against the
 * registry (the version must be published there). The lockfile does not
 * depend on the placeholders, so it is resolved on a rendered copy.
 */
export function buildTemplate(app: App, version: string, registry = DEFAULT_REGISTRY): RepoTemplate {
  const files = generateFiles(app, version, registry);
  const dir = mkdtempSync(join(tmpdir(), `kamu-repo-${app}-`));
  try {
    writeRepo(dir, renderTemplate(files, { siteName: "Lockfile", repoName: "lockfile" }));
    execFileSync("pnpm", ["install", "--lockfile-only"], { cwd: dir, stdio: ["ignore", "inherit", "inherit"] });
    files["pnpm-lock.yaml"] = readFileSync(join(dir, "pnpm-lock.yaml"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return { app, version, files };
}

function main(argv: string[]): void {
  const [command, ...rest] = argv;
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      app: { type: "string" },
      version: { type: "string" },
      registry: { type: "string" },
      out: { type: "string" },
      "site-name": { type: "string" },
      "repo-name": { type: "string" },
    },
  });
  if (command === "template") {
    if (!values.app || !values.version || !values.out) throw new Error("template needs --app, --version and --out");
    const template = buildTemplate(values.app as App, values.version, values.registry ?? DEFAULT_REGISTRY);
    writeFileSync(values.out, JSON.stringify(template, null, 2) + "\n");
  } else if (command === "render") {
    const [json, dir] = positionals;
    if (!json || !dir || !values["site-name"] || !values["repo-name"]) {
      throw new Error("render needs <template.json> <dir> --site-name --repo-name");
    }
    const template = JSON.parse(readFileSync(json, "utf8")) as RepoTemplate;
    writeRepo(dir, renderTemplate(template.files, { siteName: values["site-name"], repoName: values["repo-name"] }));
  } else {
    throw new Error("usage: generate.ts template|render ... (see the comment at the top)");
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2));
