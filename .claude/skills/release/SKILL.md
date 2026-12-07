---
name: release
description: Cut a semver release of the @kamubase packages — check CI, pick the version, bring the READMEs and AGENTS.md up to date, write the notes and create the draft GitHub release whose publishing runs the npm publish
---

## How releases ship

`.github/workflows/publish.yml` runs on **`release: published`** (or
`workflow_dispatch` with a tag, to re-run). Pushing a tag alone publishes
nothing. The workflow sets the version of all four packages from the tag
(`scripts/set-version.ts`; there is no version commit), runs the tests
including `test:repo`, publishes `@kamubase/core`, `/comments`, `/courses`
and `/newsletter` to npm with trusted publishing and provenance, then
attaches the customer repo templates (`talk.json`, `lms.json`, `news.json`,
`base.json`) to the release. A version on npm is immutable: a mistake means
a new version, never a re-publish.

## Steps

1. **Pre-flight.** Run these together:
   ```bash
   git status --short
   git rev-parse --abbrev-ref HEAD    # must be main
   git fetch --tags origin
   ```
   Stop on uncommitted changes or a branch other than `main`.

2. **Check CI on HEAD:**
   ```bash
   gh run list --commit $(git rev-parse HEAD) --json name,status,conclusion
   ```
   Wait while `ci` is running. If it failed, stop and tell the user: do not
   release on red CI. Note the SHA you checked; the release targets it.

3. **Find the last release and the commits since:**
   ```bash
   gh release list --limit 1
   git log <latest-tag>..HEAD --oneline
   ```
   Read the diffs of anything that changes a public API, a migration, a
   config option, an env var or the customer repo template, not just the
   commit messages.

4. **Pick the version** (`npm view @kamubase/core versions` is the truth):
   - **Patch** (x.y.+1): fixes, docs, dependency bumps, CI-only changes
   - **Minor** (x.+1.0): new features, options, exports, migrations — and,
     while on 0.x, anything breaking
   - **Major**: only after declaring 1.0

5. **Bring the docs up to date.** For each change a user of the packages
   would notice, find where it is described and fix what is now wrong or
   missing, checking against the code:
   - `README.md`, `packages/kamubase/README.md`, `apps/*/README.md` (these
     ship inside the npm packages)
   - `templates/*/README.md` and `scripts/repo-template/AGENTS.md` (these
     land in every new customer repo)
   - `AGENTS.md` (the repo's own contract)
   English, plain and dry, like the existing text. Run `pnpm test` (it
   checks the packages and the generated repos), commit with an English
   message and no AI attribution, push to `main`, and wait for CI on that
   commit; that commit is the release target. Nothing to update → skip.

6. **Write the notes.** One line per logical change, in a user's words, no
   internals or fluff. Groups in this order, empty ones left out:
   ```
   ### Breaking

   - `createApp` takes `roles` as objects with a `label`; plain strings are refused.

   ### New

   - `@kamubase/newsletter`: scheduled campaigns.

   ### Fixes

   - The control panel keeps the filter after a page change.
   ```
   Name the package when a line concerns only one. Anything under Breaking
   says what to change in a customer repo.

7. **Create a draft release** pinned to the commit whose CI you checked:
   ```bash
   gh release create v<version> --draft --target <checked-sha> --title "v<version>" --notes "<notes>"
   ```

8. **Show the user** the release URL, the notes and the docs you changed,
   and tell them that publishing the draft publishes to npm, which cannot be
   undone. Once they publish, offer to watch it:
   ```bash
   gh run list --workflow publish.yml --limit 1
   gh run watch <id>
   ```

## Things to not do

- Don't edit the `version` fields by hand or commit a version bump.
- Don't publish the release yourself unless the user says so.
- Don't create a second release for the same tag to retry: re-run the
  workflow (`gh run rerun <id>`, or `gh workflow run publish.yml -f tag=v<version>`).
- Don't release on red or missing CI.
