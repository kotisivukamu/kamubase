# kamubase

kamubase is a small backend library for Node 26 and TypeScript. An app built
on it is one process with one SQLite database and gets, without writing them:

- user accounts (sign-in by emailed link or password) and roles
- an admin panel at `/_/` for superadmins: data, users and roles, read-only
  SQL, audit log, usage, files, scheduled jobs, backups and settings
- SQL migrations, mail, file storage (on the volume or in an S3 bucket),
  scheduled jobs, rate limits and optional continuous backup with Litestream
- an MCP endpoint at `/mcp`, so superadmins can run the app from their own
  agents (Claude Code, claude.ai), with the access per area they approve
  (none, read or write), every change audited;
  end users never use it

The repository holds the library, four blueprints and the empty app:

| Directory | What |
| --- | --- |
| `packages/kamubase` | The library, `@kamubase/core` on npm: the only published package |
| `blueprints/comments` | Comment sections for a website |
| `blueprints/courses` | Courses, with certificates and optional enrolment from shop orders |
| `blueprints/newsletter` | A newsletter: double opt-in, campaigns, unsubscribe |
| `blueprints/assistant` | An AI assistant for a website: a chat widget that answers from the business's own content |
| `templates/base` | The empty app: the shape of every customer repo |

A blueprint is a starting point, not a dependency: when an app is made
from one, its code is copied into the app's repo and is the app's own from
then on, to change freely. Several can be mounted on one app
(`createApp({ blueprints: [comments(), courses()] })`). Only
`@kamubase/core` is updated afterwards, and it holds everything
security-critical: accounts, roles, sessions, the admin panel, the origin
checks, rate limits, secrets.

## Quick start

Needs Node 26 and pnpm 11.

    pnpm install
    pnpm build
    cd templates/base
    PORT=19102 KAMUBASE_DATA_DIR=$(mktemp -d) KAMUBASE_URL=http://localhost:19102 \
      KAMUBASE_OWNER_EMAILS=you@example.com node src/server.ts

Open http://localhost:19102/. With no mail service configured, an
`http://` instance prints every email, sign-in links included, to the
console. `you@example.com` is a superadmin and can sign in to the admin
panel at http://localhost:19102/_/.

Tests: `pnpm test`, `pnpm test:e2e` (needs Chromium for Playwright) and
`pnpm test:repo` (generates a customer repo for each blueprint and the
empty app, and builds them; needs the network and about 3 GB of disk).

## Documentation

[AGENTS.md](AGENTS.md) is the full contract: the rules for app code, every
setting, the security model, the admin panel, agents (MCP), scheduled jobs,
backups, blueprints, and what a hosting platform sets and calls. Each
blueprint's README (`blueprints/<name>/src/<name>/README.md`) describes it.

## Security model in short

- Superadmins and users are two separate account pools; app code never sees a superadmin.
- Each instance answers on one hostname only; writes need that exact origin, and admin panel writes also a form token.
- Access checks are code: a route starts with `requireRole` or `requireUser`; there is no rule language.
- Secrets come only from the environment (`KB_SECRET_<NAME>`), are read by name and never shown or stored.
- HTML written by people is shown only in sandboxed frames with an opaque origin, never as live markup on the app's origin.

How to report a vulnerability: [SECURITY.md](SECURITY.md).

## Licence and hosting

MIT, see [LICENSE](LICENSE). Hosted instances are offered by
[Kotisivukamu](https://kotisivukamu.fi).
