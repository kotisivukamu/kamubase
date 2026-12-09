# Contributing

Issues are welcome: bugs, unclear docs, questions about the contract in
`AGENTS.md`.

Pull requests:

- Read `AGENTS.md` first; its rules apply (only `@kamubase/core` touches
  Node, access checks are code, applied migrations are never edited).
- Every change comes with tests. `pnpm typecheck`, `pnpm test` and, for
  pages, `pnpm test:e2e` must pass; CI runs them on every pull request.
- Keep a pull request to one topic, with commit messages in English.
- A change a user of a published package would notice comes with a
  changeset (`pnpm changeset`; "Releases" in `AGENTS.md`).

Security issues are not reported through public issues or pull requests:
see [SECURITY.md](SECURITY.md).

By contributing you agree that your contribution is licensed under the MIT
licence of this repository.
