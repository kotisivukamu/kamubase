# Customer backend on `@kamubase/core`

A customer's own repo for a backend built on the library: user accounts,
the control panel, the superadmins' MCP endpoint and a front page, plus the
features (blueprints) this repo was made with, listed in `kamubase.json`.
Each blueprint's code is in `src/<name>/` with a `README.md` of its own,
and it is this repo's code: change anything. Everything else is added
here, by the rules in `AGENTS.md`.

| File | What it is |
| --- | --- |
| `package.json` | Depends on `@kamubase/core` only. Code imports `HTTPException`, `Context`, `html` and the rest from it. |
| `src/server.ts` | Creates the app (`createApp`) with its blueprints and this repo's migrations, adds the routes, listens. |
| `src/routes.ts` | This repo's own routes: `/site.css` from `public/` (built), and whatever the site needs. |
| `src/site/`, `public/site/` | The public pages, this repo's own code: front page and sign-in (with its browser script `public/site/sign-in.js`), account page, privacy and terms, and the header and background around them. They call the library's sign-in API. |
| `src/<name>/` | A blueprint's code and its `README.md` (paths, role, settings). |
| `src/ui/site.css` | This site's look: Tailwind 4 with a shadcn/ui theme block. `pnpm build` writes it to `public/site.css` (not committed), loaded last on every page of the instance; the platform's build runs `pnpm build` too. |
| `src/ui/basecoat/` | Basecoat (MIT), the shadcn/ui-style component CSS and scripts the library's pages are made of, vendored at the version in `VERSION`. Its tokens are imported by `src/ui/site.css`. |
| `migrations/app/` | This repo's own SQL, applied in name order at every boot after the blueprints' (`migrations/<name>/`). |
| `kamubase.json` | The blueprints the repo was made from, and the core version each was copied at. |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` | `@kamubase/core` pinned to one version, from the public npm registry. |
| `test/boot.test.ts` | `pnpm test`: boots the server on an empty database and checks it answers. |
| `AGENTS.md` | The rules for a coding agent working in this repo. |

## What every app has

The same with or without blueprints (a blueprint may replace the front
page with its own):

- **Front page** (`/`, `src/site/front.ts`): the site's name and intro, whether
  the visitor is signed in, the sign-in (`/sign-in`: emailed code or link,
  or password) and, signed in, links to the account page
  (`/profile`, `src/site/profile.ts`: name, address, delete the account) and to
  `/admin` for anyone holding a role. Privacy and terms are in
  `src/site/legal.ts`. In each visitor's language, Finnish
  and English by default (`KAMUBASE_SITE_LANGS`, with a switch; Swedish
  too if listed), `KAMUBASE_SITE_LANG` the default.
- **Accounts** (`/auth`): anyone may sign up (unless `src/server.ts` says
  otherwise); `app.requireUser(c)` in a route. **Roles**: the blueprints'
  (see their READMEs), and any declared in `src/server.ts`
  (`createApp({ roles })`); superadmins give them by address in the control
  panel, and `app.requireRole(c, "<role>")` checks them. Role-holders' pages
  go under `/admin/` (`app.renderAppPage`).
- **Control panel** (`/_/`, superadmins named by the platform): data, users
  and roles, read-only SQL, audit, usage, logs, files, scheduled jobs,
  backups, agents, settings.
- **Agents** (`/mcp`): for superadmins only, never for end users. A
  superadmin connects their own agent (`claude mcp add --transport http
  <name> https://<host>/mcp`, then sign in to the control panel and
  approve, choosing per area what it may do: none, read or write); it acts
  for them within that: the app's tables
  (`db_schema`, `db_query`, `db_insert`, `db_update`, `db_delete`), users and
  roles, the audit log, and any tools the repo adds (`app.tool`). Every
  change is audited as the superadmin, marked "agent: <name>". The control
  panel's Agents page (`/_/agents`) lists every superadmin's connected
  agents, where access is removed, with how to connect one and what the
  tools are.
- **Scheduled jobs**: the blueprints', and any added with `app.cron` (see `AGENTS.md`).

## Settings

The instance's environment, set by the platform, not in this repo:
`KAMUBASE_URL` (the only hostname it answers on), `KAMUBASE_TRUSTED_ORIGINS`
(sites that may call it from the browser), and the front page's
`KAMUBASE_SITE_NAME`, `KAMUBASE_SITE_INTRO`, `KAMUBASE_SITE_LOGO_URL`,
`KAMUBASE_SITE_LANG` (the default language: `fi`, `en` or `sv`),
`KAMUBASE_SITE_LANGS` (the languages, default `fi,en`) and `KAMUBASE_SITE_ACCENT`. Secrets
come as `KB_SECRET_<NAME>`, entered in the Kotisivukamu dashboard, and are
read with `app.secrets.get("NAME")`.

## Packages and builds

`@kamubase/core` comes from the public npm registry,
pinned to one exact version in `package.json` and `pnpm-lock.yaml`; it is
the only package the platform offers updates of. Nothing
in this repo builds or deploys it: the backend goes live only when its owner
publishes in the Kotisivukamu dashboard ("Koodi ja julkaisu"), which builds
the head of `main`, runs `node src/server.ts` on the platform's base image,
and puts the previous version back if the new one does not answer `/healthz`.
A rollback does not undo migrations.
