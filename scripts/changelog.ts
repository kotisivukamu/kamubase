// Changelogs and release notes of the published packages (Changesets).
//
// A package's CHANGELOG.md has one section per version, and the GitHub
// release of that version (tag `<name>@<version>`) has that section as its
// notes, verbatim. A hosting platform reads the `### Breaking` and
// `### Security` headings of the notes to flag an update, so every section
// is grouped under these headings, in this order:
//
//   ### Breaking   what a customer repo must change (a major, or a 0.x minor
//                  whose changeset says so)
//   ### Security   a fix for a vulnerability
//   ### New        features (a minor changeset with a plain summary)
//   ### Fixes      everything else (a patch changeset with a plain summary)
//
// A changeset's summary is either plain text (one line, or a line and more
// lines), which goes under the heading of its bump type, or starts with one
// of the headings above and is taken as it is, e.g.
//
//   ---
//   "@kamubase/core": minor
//   ---
//
//   ### Breaking
//
//   - `createApp` takes `roles` as objects with a `label`; plain strings are refused.
//
// Three uses:
//   - `.changeset/config.json` names this file as the changelog generator
//     (the default export), so `changeset version` writes the lines.
//   - `node scripts/changelog.ts version` (`pnpm version-packages`) runs
//     `changeset version` after a check, then merges each new section's
//     headings into the order above (Changesets puts its own "### Minor
//     Changes" etc. around the lines).
//   - `node scripts/changelog.ts notes <package dir> <version>` prints the
//     section of that version, the release notes (.github/workflows/publish.yml).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

type Bump = "major" | "minor" | "patch";

export const GROUPS = ["Breaking", "Security", "New", "Fixes"] as const;
const BY_BUMP: Record<Bump, (typeof GROUPS)[number]> = { major: "Breaking", minor: "New", patch: "Fixes" };

/** One changeset as markdown under its heading. */
export function releaseLine(summary: string, type: Bump): string {
  const text = summary.trim();
  if (/^### /.test(text)) return `\n\n${text}\n\n`;
  const [first, ...rest] = text.split("\n").map((l) => l.trimEnd());
  const item = first!.startsWith("- ") ? [first, ...rest].join("\n") : [`- ${first}`, ...rest.map((l) => (l ? `  ${l}` : l))].join("\n");
  return `\n\n### ${BY_BUMP[type]}\n\n${item}\n\n`;
}

/** The line Changesets adds when a dependency in the workspace moves within the range. */
export function dependencyLine(deps: { name: string; newVersion: string }[]): string {
  if (deps.length === 0) return "";
  return `\n\n### Fixes\n\n${deps.map((d) => `- Requires \`${d.name}\` ^${d.newVersion}.`).join("\n")}\n\n`;
}

export default {
  getReleaseLine: async (changeset: { summary: string }, type: Bump) => releaseLine(changeset.summary, type),
  getDependencyReleaseLine: async (_changesets: unknown[], deps: { name: string; newVersion: string }[]) => dependencyLine(deps),
};

const CHANGESETS_HEADING = /^### (Major|Minor|Patch) Changes$/;

/**
 * A section as Changesets writes it ("## x.y.z", its "### Minor Changes"
 * headings, our headings inside) with one heading per group, in GROUPS
 * order. A section without Changesets' headings is returned as it is.
 */
export function regroup(section: string): string {
  const lines = section.replace(/\s+$/, "").split("\n");
  const title = lines.shift()!;
  if (!lines.some((l) => CHANGESETS_HEADING.test(l))) return section;
  const groups = new Map<string, string[]>();
  let current = "";
  for (const line of lines) {
    if (CHANGESETS_HEADING.test(line)) continue;
    const heading = /^### (.+)$/.exec(line);
    if (heading) {
      current = heading[1]!.trim();
      continue;
    }
    if (!groups.has(current)) groups.set(current, []);
    groups.get(current)!.push(line);
  }
  const order = [...new Set(["", ...GROUPS, ...groups.keys()])];
  const parts = [title];
  for (const name of order) {
    // Items of several changesets under one heading make one tight list.
    const body = (groups.get(name) ?? []).join("\n").replace(/\n{3,}/g, "\n\n").replace(/\n\n(?=- )/g, "\n").trim();
    if (!body) continue;
    parts.push(name ? `### ${name}\n\n${body}` : body);
  }
  return parts.join("\n\n") + "\n";
}

/** Splits a CHANGELOG.md into its head (the "# name" line) and "## " sections. */
function sections(changelog: string): { head: string; sections: string[] } {
  const [head, ...rest] = changelog.split(/^(?=## )/m);
  return { head: head!, sections: rest };
}

/** The changelog with its newest section regrouped. */
export function regroupNewest(changelog: string): string {
  const { head, sections: all } = sections(changelog);
  if (all.length === 0) return changelog;
  const next = regroup(all[0]!);
  if (next === all[0]) return changelog;
  all[0] = next + (all.length > 1 ? "\n" : "");
  return head + all.join("");
}

/** The notes of one version: its section without the "## x.y.z" line, or null. */
export function notesOf(changelog: string, version: string): string | null {
  const section = sections(changelog).sections.find((s) => s.split("\n")[0]!.trim() === `## ${version}`);
  if (!section) return null;
  return section.split("\n").slice(1).join("\n").trim() + "\n";
}

const root = fileURLToPath(new URL("..", import.meta.url));

/** The directories of the workspace's packages that are published. */
export function publishedDirs(): string[] {
  return ["packages", "apps"]
    .flatMap((top) => readdirSync(join(root, top)).map((d) => join(top, d)))
    .filter((dir) => {
      const file = join(root, dir, "package.json");
      return existsSync(file) && JSON.parse(readFileSync(file, "utf8")).private !== true;
    });
}

interface PlannedRelease {
  name: string;
  type: string;
  oldVersion: string;
  newVersion: string;
  changesets: string[];
}

/**
 * Releases Changesets would make without a changeset of their own: a package
 * whose dependency in the workspace moves out of its range (a breaking core
 * release). Each of those must get a changeset written by whoever migrated
 * it (a breaking one: it re-exports the library), or depend on the
 * published old range instead (AGENTS.md, "Releases").
 */
export function unexplained(releases: PlannedRelease[]): PlannedRelease[] {
  return releases.filter((r) => r.type !== "none" && r.changesets.length === 0);
}

function changeset(args: string[]): void {
  execFileSync(join(root, "node_modules/.bin/changeset"), args, { cwd: root, stdio: "inherit" });
}

function version(): void {
  const dir = mkdtempSync(join(tmpdir(), "kamu-changeset-"));
  let plan: { releases: PlannedRelease[] };
  try {
    // --output is relative to the cwd; an absolute path works too.
    changeset(["status", "--output", join(dir, "plan.json")]);
    plan = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const bad = unexplained(plan.releases);
  if (bad.length) {
    throw new Error(
      `${bad.map((r) => `${r.name} ${r.oldVersion} -> ${r.newVersion}`).join(", ")}: ` +
        "would be released only because a dependency leaves its range. Add a changeset for it " +
        "(### Breaking, since it re-exports the library) or make it depend on the published old range (AGENTS.md, Releases).",
    );
  }
  changeset(["version"]);
  for (const dir of publishedDirs()) {
    const file = join(root, dir, "CHANGELOG.md");
    if (!existsSync(file)) continue;
    const text = readFileSync(file, "utf8");
    const next = regroupNewest(text);
    if (next !== text) writeFileSync(file, next);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "version") version();
  else if (command === "notes") {
    const [dir, v] = args;
    if (!dir || !v) throw new Error("usage: changelog.ts notes <package dir> <version>");
    const file = join(dir, "CHANGELOG.md");
    const notes = existsSync(file) ? notesOf(readFileSync(file, "utf8"), v) : null;
    if (notes === null) {
      console.error(`${file} has no section for ${v}`);
      process.exit(1);
    }
    process.stdout.write(notes);
  } else throw new Error("usage: changelog.ts version | notes <package dir> <version>");
}
