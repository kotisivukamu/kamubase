---
name: release
description: Prepare a release of the @kamubase packages (independent versions, Changesets) — check CI, review the pending changesets and their headings, bring the docs up to date, run `pnpm version-packages` and push the version commit; the owner then runs the publish workflow
---

## How releases ship

Each package (`@kamubase/core`, `/comments`, `/courses`, `/newsletter`) has
its own version and is released only when it changed. The full description
is "Releases" in `AGENTS.md`; in short:

- Changes carry changesets (`.changeset/*.md`). `pnpm version-packages` turns
  them into versions and CHANGELOG.md sections, and that commit goes to the
  branch being released.
- `.github/workflows/publish.yml` runs only when the owner runs it
  (`workflow_dispatch`, on `main` or a maintenance branch `release/*`). It
  tests, publishes every package whose version is not on npm (trusted
  publishing, provenance; an older line under the dist-tag `release-x.y`,
  never `latest`), and creates one GitHub release per package version, tag
  `<name>@<version>`, notes = that CHANGELOG.md section, with the package's
  repo template attached (`talk.json` on comments, `lms.json` on courses,
  `news.json` on newsletter, `base.json` on core).
- A hosting platform flags updates by the `### Breaking` and `### Security`
  headings of the notes. A version on npm is immutable: a mistake means a
  new version.

You prepare; the owner publishes. Do not run the workflow yourself unless
the owner says so.

## Steps

1. **Pre-flight.** Run these together:
   ```bash
   git status --short
   git rev-parse --abbrev-ref HEAD    # main, or release/* for an older line
   git fetch --tags origin
   ```
   Stop on uncommitted changes or another branch.

2. **Check CI on HEAD:**
   ```bash
   gh run list --commit $(git rev-parse HEAD) --json name,status,conclusion
   ```
   Wait while `ci` is running. If it failed, stop and tell the owner: do not
   release on red CI.

3. **What is pending:**
   ```bash
   pnpm changeset status --verbose
   ls .changeset/*.md
   git log $(git describe --tags --abbrev=0 --match '@kamubase/*')..HEAD --oneline   # or since v0.2.0
   ```
   Read the diffs of anything that changes a public API, a migration, a
   config option, an env var or the customer repo template, not just the
   commit messages. For each change a user would notice without a
   changeset, write one (`.changeset/<name>.md`) and commit it.
   Check every changeset:
   - the right packages and bumps (patch: fixes; minor: features and, on
     0.x, anything breaking; major only after 1.0);
   - a breaking change starts with `### Breaking` and says what to change
     in a customer repo; a vulnerability fix starts with `### Security`;
     plain summaries are one line in a user's words, no internals;
   - a core change that app customers must get now (security): a patch
     changeset for each app too ("Requires `@kamubase/core` x.y.z, which
     ..."), otherwise core alone is fine;
   - a breaking core change: each app is either migrated (its own
     changeset, `### Breaking`) or depends on the published old range
     (`"@kamubase/core": "^0.2.0"`); see "Releases" in `AGENTS.md`.

4. **Bring the docs up to date.** For each change a user of the packages
   would notice, find where it is described and fix what is now wrong or
   missing, checking against the code:
   - `README.md`, `packages/kamubase/README.md`, `apps/*/README.md` (these
     ship inside the npm packages)
   - `templates/*/README.md` and `scripts/repo-template/AGENTS.md` (these
     land in every new customer repo)
   - `AGENTS.md` (the repo's own contract)
   English, plain and dry, like the existing text.

5. **Make the versions:**
   ```bash
   pnpm version-packages
   git diff
   ```
   It refuses an app that would be released only because core left its
   range: fix the changesets (step 3), not the script. Review the new
   versions and each new CHANGELOG.md section (they become the release
   notes verbatim). Run `pnpm test`, commit with an English message and no
   AI attribution ("Version packages: @kamubase/core 0.2.1, ..."), push, and
   wait for CI on that commit.

6. **Show the owner** the versions, the notes of each package and the docs
   you changed, and tell them the next step publishes to npm, which cannot
   be undone:
   ```bash
   gh workflow run publish.yml --ref main          # or --ref release/core-0.2
   ```
   (or Actions > publish > Run workflow, choosing the branch). Once it runs,
   offer to watch it:
   ```bash
   gh run list --workflow publish.yml --limit 1
   gh run watch <id>
   ```

## An older line (security patch)

Core is at a newer minor on `main` but an app still depends on the old range:
fix on `main` and release first; then `git switch -c release/core-0.2
@kamubase/core@0.2.<n>` (for the 0.2.0 line: the first commit on `main` after
`v0.2.0`), cherry-pick the fix, add a `"@kamubase/core": patch` changeset
starting with `### Security`, run steps 5 and 6 on that branch (push the
branch; the owner runs the workflow with `--ref release/core-0.2`). It goes
out under the npm dist-tag `release-0.2` and its GitHub release is not
marked latest. Then on `main` move the app's range to the fixed version with
a `### Security` patch changeset for the app, and release `main` as usual.
"Releases" in `AGENTS.md` has the steps.

## Things to not do

- Don't edit `version` fields or CHANGELOG.md sections of released versions
  by hand; `pnpm version-packages` makes them.
- Don't run `changeset publish`, `npm publish` or push release tags: only
  the workflow publishes (with `latest` handled for older lines).
- Don't run the workflow unless the owner says so.
- Don't create GitHub releases by hand; the workflow creates them with the
  templates. To retry, run the workflow again on the same branch.
- Don't release on red or missing CI.
