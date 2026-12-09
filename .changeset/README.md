# Changesets

One file per change a user of a published package would notice: `pnpm changeset`
(or write it by hand), committed with the change. The summary goes into the
package's CHANGELOG.md and its GitHub release; a breaking change starts with a
`### Breaking` heading, a vulnerability fix with `### Security`. See
`scripts/changelog.ts` and "Releases" in AGENTS.md.
