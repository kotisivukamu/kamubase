# @kamubase/core

A small backend library for Node 26 and TypeScript. One app is one process
with one SQLite database, and comes with:

- SQL migrations, applied at every boot
- user accounts (email link or password) and roles, kept apart from the
  superadmins of the admin panel
- an admin panel at `/_/`: data, users and roles, read-only SQL, audit,
  usage, files, scheduled jobs, backups and settings
- mail, file storage (local or S3), scheduled jobs and rate limits
- an MCP endpoint at `/mcp`, so superadmins can run the app from their own
  agents, with the access per area they approve (none, read or write),
  every change audited (end users never use it); with
  `KAMUBASE_PLATFORM_JWKS_URL` and `KAMUBASE_PLATFORM_ISSUER` set, also
  for the hosting platform's agent (Kotisivukamu Studio) on a superadmin's
  behalf, within a per-app setting in the admin panel (full access by
  default, limit per area or turn off)

```ts
import { createApp } from "@kamubase/core";

const app = await createApp({ migrations: new URL("../migrations/app", import.meta.url) });
app.routes.get("/hello", (c) => c.text("hello"));
app.listen();
```

The full contract (configuration, security model, platform interface) is in
[AGENTS.md](https://github.com/kotisivukamu/kamubase/blob/main/AGENTS.md) in
the repository. Ready features to start from (comments, courses, a
newsletter) are blueprints there: code copied into an app's repo and
mounted with `createApp({ blueprints })`, not packages.

MIT licence.
