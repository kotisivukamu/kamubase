# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately, not in a public issue:

- through GitHub: the repository's Security tab, "Report a vulnerability"
  (a private security advisory), or
- by email to security@kamu.build.

Say what is affected (package and version, or commit), how to reproduce it,
and what an attacker gains. We confirm receipt within 5 working days, keep
you informed while we work on a fix, and credit you in the advisory unless
you prefer otherwise. Please give us reasonable time to release a fix before
you publish details.

## Supported versions

Only the latest minor release of the `@kamubase/*` packages gets security
fixes. Before 1.0 that means the latest `0.x` release.

## Scope

In scope: the code in this repository, that is the packages `@kamubase/core`,
`@kamubase/comments`, `@kamubase/courses` and `@kamubase/newsletter`, the customer repo
templates and their generator, and the build and runtime images defined in
`build/` and the root `Dockerfile`.

Out of scope: hosted services that run this code (report those to their
operator), vulnerabilities in third-party dependencies that do not affect
kamubase in practice (report them upstream), and findings that need a
superadmin or the host's own access to begin with. The security model the
code is meant to uphold is described in `AGENTS.md`.
