// The file set of a new customer backend repo: the empty app
// (templates/base/) with the picked blueprint's code copied in
// (blueprints/<name>/). This is the one place that says what a customer repo
// is: the release workflow turns it into a JSON template per app id (with a
// lockfile resolved against the registry) and attaches all of them to the
// release of @kamubase/core, and a hosting platform fetches the one it needs
// when it creates a repo and fills in the two placeholders.
//
//   node scripts/repo-template/generate.ts template --app talk --version 0.3.0 --out talk.json
//       the JSON template: files with {{siteName}} and {{repoName}} left in,
//       plus pnpm-lock.yaml (runs `pnpm install --lockfile-only` against the
//       registry); --version is @kamubase/core's
//   node scripts/repo-template/generate.ts render talk.json <dir> --site-name "Blogi" --repo-name acme-talk
//       writes a repo from a JSON template, the same substitution a platform does
//
// --registry <url> replaces the public npm registry (tests run a local one).
//
// A blueprint (blueprints/<name>/) is laid out as the files it adds to a
// repo (and its dev/seed.sql, the test data, which replaces the empty app's): src/<name>/, migrations/<name>/, public/<name>/ and, for prebuilt
// bundles, vendor/<name>/, copied as they are; its server.ts becomes the
// repo's src/server.ts. Its package.json and tsconfig.json are this
// workspace's, not copied. The repo records what it was made from in
// kamubase.json: {"blueprints": [{"name": "comments", "from": "<core version>"}]}.
//
// Not in the file set, on purpose: no workflow (.github/, .forgejo/) and no
// Dockerfile. Nothing in a customer repo builds or deploys it: the
// platform's publish builds main with build/build.sh in a throwaway machine
// and assembles the image itself (runtime base + the built /app), so a
// workflow would be a second, editable path and a Dockerfile one that
// silently drifts from build/. Local work is `pnpm test` / `pnpm dev`
// (README.md). No fly.toml either: the platform configures the machine.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../..", import.meta.url));
const here = fileURLToPath(new URL(".", import.meta.url));

/** Where @kamubase/core is published: the public npm registry. */
export const DEFAULT_REGISTRY = "https://registry.npmjs.org/";

/** The blueprints of blueprints/<name>/, with what the repo's AGENTS.md says of them. */
export const BLUEPRINTS = {
  comments: { role: "moderator", what: "comment sections for the website (a widget the site embeds, moderators)" },
  courses: { role: "teacher", what: "courses (lessons with videos and files, students, certificates)" },
  newsletter: { role: "editor", what: "a newsletter (double opt-in, campaigns, unsubscribe)" },
  assistant: { role: "assistant", what: "an AI assistant for the website (a chat widget the site embeds, answers from the business's own content, kept by the owner's agent)" },
} as const;
export type BlueprintName = keyof typeof BLUEPRINTS;

/**
 * The app ids a platform creates repos by, each the asset `<id>.json` on a
 * @kamubase/core release, and the blueprints a new repo of that id gets.
 * The ids are the app types of before blueprints (`createApp({ appType })`
 * in the repo's server.ts says the same).
 */
export const APPS = {
  talk: { blueprints: ["comments"] },
  lms: { blueprints: ["courses"] },
  news: { blueprints: ["newsletter"] },
  chat: { blueprints: ["assistant"] },
  // The empty app: accounts, the control panel, the superadmins' /mcp; no roles until the repo declares one.
  base: { blueprints: [] },
} as const satisfies Record<string, { blueprints: readonly BlueprintName[] }>;
export type App = keyof typeof APPS;

/** Filled in by the platform when it creates the repo. */
export const PLACEHOLDERS = { siteName: "{{siteName}}", repoName: "{{repoName}}" } as const;

/**
 * Copied as they are from templates/base/. Its src/ui/basecoat is a link to
 * ui/basecoat, the vendored Basecoat the core's CSS is built with: the walk
 * follows it, so a repo gets the files.
 */
const BASE_DIRS = ["src", "migrations", "public", "dev"];
const BASE_FILES = ["tsconfig.json", "README.md"];
/** Copied as they are from blueprints/<name>/: each holds a folder of the blueprint's own name. */
const BLUEPRINT_DIRS = ["src", "migrations", "public", "vendor"];

export interface RepoTemplate {
  app: App;
  /** The @kamubase/core version the repo depends on (and its blueprints were copied at). */
  version: string;
  /** Path -> content (all text), placeholders still in. */
  files: Record<string, string>;
}

/** What kamubase.json at the root of a customer repo holds. */
export interface KamubaseJson {
  /** The blueprints copied into the repo, and the @kamubase/core version each was copied at. */
  blueprints: { name: string; from: string }[];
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

/** The files one blueprint adds to a repo (src/<name>/, migrations/<name>/, ...), and its server.ts. */
export function blueprintFiles(name: BlueprintName): { files: Record<string, string>; server: string; seed: string | null } {
  if (!(name in BLUEPRINTS)) throw new Error(`unknown blueprint ${name}; one of ${Object.keys(BLUEPRINTS).join(", ")}`);
  const dir = join(root, "blueprints", name);
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { dependencies?: Record<string, string>; scripts?: Record<string, string> };
  // A repo depends on @kamubase/core alone; a blueprint may not need more.
  if (Object.keys(pkg.dependencies ?? {}).join() !== "@kamubase/core") throw new Error(`blueprints/${name}/package.json must depend on @kamubase/core alone`);
  // A blueprint with a build step ships what it built (vendor/<name>/), made by `pnpm build`.
  if (pkg.scripts?.build && !existsSync(join(dir, "vendor", name))) throw new Error(`blueprints/${name}/vendor/${name} is missing: run pnpm build first`);
  const files: Record<string, string> = {};
  for (const sub of BLUEPRINT_DIRS) {
    if (!existsSync(join(dir, sub))) continue;
    const top = readdirSync(join(dir, sub));
    if (top.join() !== name) throw new Error(`blueprints/${name}/${sub}/ must hold only the folder ${name}/, not ${top.join(", ")}`);
    for (const file of walk(join(dir, sub))) files[relative(dir, file)] = readFileSync(file, "utf8");
  }
  // The blueprint's test data (dev/seed.sql) replaces the empty app's: it has the same people and the blueprint's rows.
  const seed = existsSync(join(dir, "dev", "seed.sql")) ? readFileSync(join(dir, "dev", "seed.sql"), "utf8") : null;
  return { files, server: readFileSync(join(dir, "server.ts"), "utf8"), seed };
}

/**
 * The repo's files for one app at one @kamubase/core version, without the
 * lockfile (which needs the registry) and with the placeholders left in.
 */
export function generateFiles(app: App, version: string, registry = DEFAULT_REGISTRY): Record<string, string> {
  if (!(app in APPS)) throw new Error(`unknown app ${app}; one of ${Object.keys(APPS).join(", ")}`);
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`version must be x.y.z, got ${version}`);
  if (!registry.endsWith("/")) throw new Error(`registry must end with /, got ${registry}`);
  const names: readonly BlueprintName[] = APPS[app].blueprints;
  const base = join(root, "templates", "base");
  const files: Record<string, string> = {};

  for (const sub of BASE_DIRS) {
    for (const file of walk(join(base, sub))) {
      const path = relative(base, file);
      // Build output of a workspace build (git-ignored there and in the repo).
      if (path === "public/site.css") continue;
      files[path] = readFileSync(file, "utf8");
    }
  }
  for (const name of BASE_FILES) files[name] = readFileSync(join(base, name), "utf8");
  // One blueprint per new repo: its server.ts is the repo's. (Two would need theirs merged; no app id has two.)
  if (names.length > 1) throw new Error(`app ${app}: a new repo takes one blueprint`);
  for (const name of names) {
    const bp = blueprintFiles(name);
    for (const [path, content] of Object.entries(bp.files)) {
      if (path in files) throw new Error(`blueprints/${name}/${path} would replace a file of the repo`);
      files[path] = content;
    }
    files["src/server.ts"] = bp.server;
    if (bp.seed !== null) files["dev/seed.sql"] = bp.seed;
  }

  // package.json from the workspace template's, with @kamubase/core pinned
  // exactly: moving to a new version is a visible commit.
  const pkg = JSON.parse(readFileSync(join(base, "package.json"), "utf8")) as {
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
    scripts: Record<string, string>;
    engines: Record<string, string>;
  };
  if (Object.keys(pkg.dependencies).join() !== "@kamubase/core") throw new Error("templates/base/package.json must depend on @kamubase/core alone");
  files["package.json"] =
    JSON.stringify(
      {
        name: PLACEHOLDERS.repoName,
        private: true,
        type: "module",
        engines: pkg.engines,
        scripts: { ...pkg.scripts, test: "pnpm run build && node --test test/*.test.ts" },
        dependencies: { "@kamubase/core": version },
        devDependencies: pkg.devDependencies,
      },
      null,
      2,
    ) + "\n";
  const marker: KamubaseJson = { blueprints: names.map((name) => ({ name, from: version })) };
  files["kamubase.json"] = JSON.stringify(marker, null, 2) + "\n";

  files[".npmrc"] =
    `# @kamubase/core comes from the public npm registry; no token is\n` +
    `# needed. Never write a token into this file.\n` +
    `@kamubase:registry=${registry}\n`;
  files["pnpm-workspace.yaml"] =
    `# pnpm holds back packages younger than a day; the @kamubase/core\n` +
    `# release this repo pins is taken at once.\n` +
    `minimumReleaseAgeExclude:\n  - "@kamubase/*"\n` +
    `# Tailwind's CLI watches files with @parcel/watcher, whose binary comes\n` +
    `# from a platform package; its install script only falls back to\n` +
    `# compiling one, so it does not run.\n` +
    `allowBuilds:\n  "@parcel/watcher": false\n`;
  // public/site.css is built from src/ui/site.css (pnpm build).
  files[".gitignore"] = "node_modules\ndata\n.env\npublic/site.css\n";
  files["test/boot.test.ts"] = readFileSync(join(here, "boot.test.ts"), "utf8");
  const first = names[0];
  files["AGENTS.md"] = fill(readFileSync(join(here, "AGENTS.md"), "utf8"), {
    WHAT: first ? BLUEPRINTS[first].what : "an app built on the library itself, with no features of its own yet",
    ROLE: first ? BLUEPRINTS[first].role : "staff",
    BLUEPRINT_LIST: names.length ? names.map((n) => `\`${n}\` (\`src/${n}/\`, its \`README.md\` there)`).join(", ") : "none yet",
    ROLES_NOTE: first
      ? ""
      : ' This app declares no roles yet: before using one, add it in `src/server.ts` (`createApp({ roles: [{ name: "staff", label: { fi: "Henkilökunta", en: "Staff", sv: "Personal" } }] })`); a superadmin then gives it to people by address in the control panel.',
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
