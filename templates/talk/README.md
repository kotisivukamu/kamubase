# Customer backend: comments (`@kamubase/comments`)

A customer's own repo for a comment backend. The repo is thin:
all of kamutalk comes from the `@kamubase/comments` package, and the repo holds only
this customer's settings and additions.

| File | What it is |
| --- | --- |
| `package.json` | Depends on `@kamubase/comments` only. It re-exports `@kamubase/core`, so routes import `HTTPException`, `Context` and the rest from `@kamubase/comments`. |
| `src/server.ts` | Creates the app with this repo's migrations, adds the routes, listens. |
| `src/routes.ts` | This customer's own routes: `/site.css` from `public/`, and one example, `GET /api/recent`. |
| `public/site.css` | This site's look, loaded last on every page of the instance. |
| `migrations/` | This customer's own SQL, applied after kamutalk's. Name files `custom_NNN_*.sql`. |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` | `@kamubase/comments` pinned to one version, from the public npm registry. |
| `test/boot.test.ts` | `pnpm test`: boots the server on an empty database and checks it answers. |
| `AGENTS.md` | The rules for a coding agent working in this repo. |

## Packages and builds

`@kamubase/comments` (which brings `@kamubase/core`) comes from the public npm
registry, pinned to one exact version in `package.json` and
`pnpm-lock.yaml`. A newer version is taken by changing both together
(`pnpm add @kamubase/comments@x.y.z --save-exact`) and publishing; the dashboard says
when one exists. `.npmrc` names the registry; no token is needed.
`pnpm-workspace.yaml` lets pnpm
take `@kamubase/*` releases younger than a day.

Nothing in this repo builds or deploys it: there is no workflow and no
Dockerfile. A push changes nothing that runs. The backend goes live only
when its owner publishes in the Kotisivukamu dashboard ("Koodi ja
julkaisu"): the platform builds the head of `main` with fixed steps (the
platform rule on `src/`, `pnpm install --frozen-lockfile`, `tsc --noEmit`,
`pnpm run build` if present, a production install), runs
`node src/server.ts` on its own base image, and puts the previous version
back if the new one does not answer `/healthz`. An earlier published version
can be put back from the dashboard; that does not undo migrations, so a new
migration must leave the previous version working.

App code (`src/`) must not import `node:*` modules or read `process.env`: the
same code is meant to run in the browser later. Read variables from
`talk.env`, and use `@kamubase/comments`'s re-exported helpers (`randomToken`,
`sha256Hex`, `loadAssets`, ...).

## Customise

- **Settings** are the instance's environment, set by the platform, not in
  this repo. `KAMUBASE_URL` is the only hostname the instance answers on;
  `KAMUBASE_TRUSTED_ORIGINS` lists the sites that embed the widget (the
  team's site domains).
- **Front door** (`/`): the library's landing and sign-in page. Without code,
  through the instance's settings: `KAMUBASE_SITE_NAME` (default the hostname),
  `KAMUBASE_SITE_INTRO` (a short text; a blank line starts a paragraph),
  `KAMUBASE_SITE_LOGO_URL` (`https:` only), `KAMUBASE_SITE_LANG` (`fi`, `en`
  or `sv`) and `KAMUBASE_SITE_ACCENT` (`#rrggbb`). It is the commenters'
  sign-in (and, signed in, `/profile` to delete the account; a
  moderator also gets a button to `/admin`), with a quiet button to the
  control panel at `/_/`. Without `KAMUBASE_SITE_INTRO` it
  says in one sentence what the service is. The site's icon is made from
  the name and accent; `KAMUBASE_SITE_ICON_URL` (`https:`) or a route for
  `/favicon.ico` / `/icon.svg` replaces it.
- **Admin area** (`/admin`, moderators): first steps until done; Moderation
  (`/admin/comments`, the queue with why each comment waits, by page with
  `?path=`), Pages (`/admin/comments/pages`, counts per page), Install
  (`/admin/comments/install`, the two lines and the allowed sites). A
  moderator signed in on the site also sees waiting and hidden comments in
  the widget and approves, hides or deletes them there. Moderators get one
  mail when comments wait, at most one per 15 minutes
  (`createTalk({ notifyEveryMinutes })`).
- **Control panel** (`/_/`, superadmins): data, users and roles, read-only
  SQL, audit, usage, logs, files, backups and the CSV export
  (`/_/export/comments.csv`), settings.
- **Spam**: 10 comments an hour per commenter and 30 an hour per address
  (rate limit `comment post`), a bot trap field in the widget, and every
  comment with a link waits for a moderator. Reading is limited too: 120
  requests a minute per address (`comment read`). Tests change both by name
  through `config.limits`.
- **Replies and deleting**: a reply attaches only to a comment everyone
  sees (a moderator may also answer a waiting one), never under a waiting,
  hidden or deleted one. Deleting a comment others have replied to, by its
  author or a moderator, leaves a "deleted" placeholder without author or
  text so the replies stay; the placeholder goes with the last reply. A
  hidden comment hides its whole thread from the public, as before.
- **Widget API paging**: `GET /api/comments?page=/path` answers thread by
  thread (each first comment, then its replies), 50 rows by default
  (`limit`, at most 200), with `next`, the cursor for `&after=`, or null at
  the end. The widget shows a "Show more comments" button while there is
  more.
- **Look**: `public/site.css`, served at `/site.css` by `src/routes.ts`, is
  loaded last by the front door and the moderator page. Override the design
  tokens of `@kamubase/core`'s `ui.css` there (`--accent`, `--accent-text`,
  `--bg`, `--surface`, `--text`, `--muted`, `--line`, `--radius`,
  `--font`, ...) or any `.kb-*` rule; `/_kamubase/styleguide` (local, or
  with `KAMUBASE_STYLEGUIDE=1`) shows them all. The pages allow only
  same-origin styles and scripts: no inline `style=` or `<script>`, no web
  fonts from elsewhere.
- **Your own front page**: add a route for `/` in `src/routes.ts`; it wins
  over the library's. The commented example there renders your HTML in the
  library's page shell with `talk.renderPage(c, { main })` (site header,
  theme, `/site.css`, strict CSP); `routes.get("/", () => files.response("index.html")!)`
  serves a page file of your own from `public/` instead. Sign-in stays at the
  library's endpoints (`/auth/sign-in/magic-link`). Commenters and
  moderators are both the instance's user accounts (`talk.requireUser(c)`);
  a moderator holds the `moderator` role (kamutalk checks it through its own
  `requireModerator`, over `talk.requireRole(c, "moderator")`).
- **Secrets** (a third-party API key for your own integration): never in
  the repo. The customer enters it in the Kotisivukamu dashboard, which sets
  it on the server as the environment variable `KB_SECRET_<NAME>` and
  restarts it; code reads it by name with `talk.secrets`, at the point of use.
  Locally, export a test value: `KB_SECRET_WEATHER_API_KEY=test-key pnpm dev`.
  ```ts
  routes.get("/api/weather", async (c) => {
    const key = talk.secrets.get("WEATHER_API_KEY"); // throws if not set yet
    const res = await fetch(`https://api.weather.example/v1/now?key=${encodeURIComponent(key)}`);
    return c.json(await res.json());
  });
  ```
  Use `talk.secrets.find(name)` when the integration is optional.
- **Tables**: add `migrations/custom_002_*.sql`. A file that has been applied
  must never change; add a new one instead.
- **Routes**: add to `addRoutes` in `src/routes.ts`. The paths kamutalk and
  the library use are taken (`/api/comments*`, `/api/pending`, `/api/me`,
  `/admin/*`, `/embed.*`, `/auth/*`, `/auth-password/*`,
  `/profile*`, `/sign-in`, `/_/*`, `/_kamubase/*`,
  `/_files/*`, `/mcp*`, `/.well-known/*`, `/healthz`). A page for moderators goes under `/admin/` and
  starts with `await talk.requireRole(c, "moderator")`. `/`, `/site.css`, `/favicon.ico`,
  `/icon.svg` and `/apple-touch-icon.png` are defaults a route here replaces.
- **Moderators** are users with the `moderator` role. The owner
  (`KAMUBASE_OWNER_EMAILS`, set by the platform) is the superadmin: they sign
  in to the control panel at `/_/` by emailed link and give the role by
  address in Users and roles. It takes effect once that address is proven by
  a sign-in link, so a password sign-up with someone's address never
  moderates.
- **Tools for agents**: add one with `talk.tool({ area, ... })` next to the
  route that does the same thing, calling the same function (see
  `AGENTS.md`); `area` is `comments`, a library area, or one declared with
  `talk.toolArea({ name, title })`.

## Connect your agent

End users never use MCP: commenters and moderators connect no agent. A
superadmin can moderate from their own agent (Claude Code, claude.ai). The
agent acts for the superadmin within the access approved for it, and every
change is in the audit trail as theirs, marked "agent: <name>". The
approval page offers everything (the default), view only, or a level per
area (none, read, write): Comments, Data, Users and roles, Files,
Monitoring, Settings.

Claude Code:

    claude mcp add --transport http comments https://<this instance's host>/mcp

Then run `/mcp` in Claude Code (or `claude mcp login comments`). A browser
opens this instance's control panel sign-in; sign in (link or password, and
the two-step code if you use one) and approve. claude.ai: Settings, Connectors, Add
custom connector, the same URL; it signs in the same way.

The tools: the library's (`whoami`, the app's tables, users and roles, the
audit log), and `list_pending_comments`, `list_comments` (a page, a thread
or the whole site), `approve_comment`, `hide_comment`, `delete_comment` (a
comment with replies stays as a "deleted" placeholder) and
`reply_to_comment`. A reply goes out under your own account on the site:
sign in once on the front page with your superadmin address first (a reply
waits for approval like anyone's first comment). Connected agents are
listed on the control panel's account page (`/_/account`), where access is
removed. A machine-readable list of
the tools is public at `/.well-known/oauth-protected-resource/mcp`.

## Run

    pnpm install
    pnpm typecheck
    pnpm test
    PORT=19102 KAMUBASE_DATA_DIR=$(mktemp -d) KAMUBASE_URL=http://localhost:19102 node src/server.ts
    curl http://localhost:19102/api/recent
