# Customer backend: the empty app (`@kamubase/core`)

A customer's own repo for a backend built directly on the library: user
accounts, the control panel, the superadmins' MCP endpoint and a front page, and
no features of its own yet. Everything else is added here, by the rules in
`AGENTS.md`.

| File | What it is |
| --- | --- |
| `package.json` | Depends on `@kamubase/core` only. Routes import `HTTPException`, `Context`, `html` and the rest from it. |
| `src/server.ts` | Creates the app (`createApp`, `appType: "base"`) with this repo's migrations, adds the routes, listens. |
| `src/routes.ts` | This customer's own routes: the front page at `/` and `/site.css` from `public/`. |
| `public/site.css` | This site's look, loaded last on every page of the instance. |
| `migrations/` | This customer's own SQL, applied in name order at every boot. Empty to begin with; name files `custom_NNN_*.sql`. |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` | `@kamubase/core` pinned to one version, from the public npm registry. |
| `test/boot.test.ts` | `pnpm test`: boots the server on an empty database and checks it answers. |
| `AGENTS.md` | The rules for a coding agent working in this repo. |

## What it has

- **Front page** (`/`, `src/routes.ts`): the site's name and intro, whether
  the visitor is signed in, a link to sign in (`/sign-in`, the library's
  page: emailed link or password) and, signed in, to the account page
  (`/profile`: address, delete the account) and to
  `/admin` for anyone holding a role. In Finnish, English or Swedish after
  `KAMUBASE_SITE_LANG`.
- **Accounts** (`/auth`): anyone may sign up; `app.requireUser(c)` in a
  route. **Roles**: none yet. Declare them in `src/server.ts`
  (`createApp({ roles })`); superadmins give them by address in the control
  panel, and `app.requireRole(c, "<role>")` checks them. Role-holders' pages
  go under `/admin/` (`app.renderAppPage`).
- **Control panel** (`/_/`, superadmins named by the platform): data, users
  and roles, read-only SQL, audit, usage, logs, files, scheduled jobs,
  backups, settings.
- **Agents** (`/mcp`): for superadmins only, never for end users. A
  superadmin connects their own agent (`claude mcp add --transport http
  <name> https://<host>/mcp`, then sign in to the control panel and
  approve, choosing per area what it may do: none, read or write); it acts
  for them within that: the app's tables
  (`db_schema`, `db_query`, `db_insert`, `db_update`, `db_delete`), users and
  roles, the audit log, and any tools the repo adds (`app.tool`). Every
  change is audited as the superadmin, marked "agent: <name>". Connected
  agents are listed on `/_/account`, where access is removed.
- **Scheduled jobs**: none yet; `app.cron` (see `AGENTS.md`).

## Settings

The instance's environment, set by the platform, not in this repo:
`KAMUBASE_URL` (the only hostname it answers on), `KAMUBASE_TRUSTED_ORIGINS`
(sites that may call it from the browser), and the front page's
`KAMUBASE_SITE_NAME`, `KAMUBASE_SITE_INTRO`, `KAMUBASE_SITE_LOGO_URL`,
`KAMUBASE_SITE_LANG` (`fi`, `en`, `sv`) and `KAMUBASE_SITE_ACCENT`. Secrets
come as `KB_SECRET_<NAME>`, entered in the Kotisivukamu dashboard, and are
read with `app.secrets.get("NAME")`.

## Packages and builds

`@kamubase/core` comes from the public npm registry,
pinned to one exact version in `package.json` and `pnpm-lock.yaml`. Nothing
in this repo builds or deploys it: the backend goes live only when its owner
publishes in the Kotisivukamu dashboard ("Koodi ja julkaisu"), which builds
the head of `main`, runs `node src/server.ts` on the platform's base image,
and puts the previous version back if the new one does not answer `/healthz`.
A rollback does not undo migrations.
