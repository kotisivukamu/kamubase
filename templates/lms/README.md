# Customer backend: courses (`@kamubase/courses`)

A customer's own repo for a course platform. The repo is thin:
all of the LMS (API, student pages, the teachers' pages in the admin shell, certificates, kamucommerce sync) comes from
the `@kamubase/courses` package, and the repo holds only this customer's settings and
additions. The LMS itself is documented in `apps/kamulms/README.md`.

| File | What it is |
| --- | --- |
| `package.json` | Depends on `@kamubase/courses` only. It re-exports `@kamubase/core`, so routes import `HTTPException`, `Context` and the rest from `@kamubase/courses`. |
| `src/server.ts` | Creates the app with this repo's migrations, adds the routes, listens. |
| `src/routes.ts` | This customer's own routes: `/site.css` from `public/`, and one example, `GET /api/certificates`. |
| `public/site.css` | This site's look, loaded last by the course pages. |
| `migrations/` | This customer's own SQL, applied after the LMS's. Name files `custom_NNN_*.sql`. |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` | `@kamubase/courses` pinned to one version, from the public npm registry. |
| `test/boot.test.ts` | `pnpm test`: boots the server on an empty database and checks it answers. |
| `AGENTS.md` | The rules for a coding agent working in this repo. |

## Packages and builds

`@kamubase/courses` (which brings `@kamubase/core`) comes from the public npm
registry, pinned to one exact version in `package.json` and
`pnpm-lock.yaml`. A newer version is taken by changing both together
(`pnpm add @kamubase/courses@x.y.z --save-exact`) and publishing; the dashboard says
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
`lms.env`, and use `@kamubase/courses`'s re-exported helpers (`randomToken`,
`sha256Hex`, `loadAssets`, ...).

## Customise

- **Settings and branding** are the instance's environment, set by the
  platform, not in this repo: the library's site settings, the same for
  every app (`KAMUBASE_SITE_NAME`, `KAMUBASE_SITE_LANG` `fi`/`en`,
  `KAMUBASE_SITE_ACCENT`, `KAMUBASE_SITE_LOGO_URL`), and
  `KAMULMS_COMMERCE_API_URL`. The commerce token and webhook secret are
  secrets, set by the platform (env `KB_SECRET_<NAME>`), never in a file.
- **Look**: `public/site.css`, served at `/site.css` by `src/routes.ts`, is
  loaded last by the course pages. Override the design tokens of
  `@kamubase/core`'s `ui.css` there (`--accent`, `--accent-text`, `--bg`,
  `--surface`, `--text`, `--muted`, `--line`, `--radius`, ...); the
  library's style guide (`/_kamubase/styleguide`) shows them all. The pages allow only same-origin
  styles and scripts: no inline `style=` or `<script>`.
- **Your own front page**: the course list at `/` is the LMS's default page.
  A route for `/` in `src/routes.ts` wins over it (see the comment there);
  the courses stay at `/courses/*` and sign-in at `/sign-in`.
- **Secrets** (a third-party API key for your own integration): never in
  the repo. The customer enters it in the Kotisivukamu dashboard, which sets
  it on the server as the environment variable `KB_SECRET_<NAME>` and
  restarts it; code reads it by name with `lms.secrets`, at the point of use.
  Locally, export a test value: `KB_SECRET_WEATHER_API_KEY=test-key pnpm dev`.
  ```ts
  routes.get("/api/weather", async (c) => {
    const key = lms.secrets.get("WEATHER_API_KEY"); // throws if not set yet
    const res = await fetch(`https://api.weather.example/v1/now?key=${encodeURIComponent(key)}`);
    return c.json(await res.json());
  });
  ```
  Use `lms.secrets.find(name)` when the integration is optional.
- **Tables**: add `migrations/custom_002_*.sql`. A file that has been applied
  must never change; add a new one instead.
- **Routes**: add to `addRoutes` in `src/routes.ts`. Students and teachers
  are both user accounts (`await lms.requireUser(c)`); a teacher holds the
  `teacher` role: gate teacher-only routes with
  `await lms.requireRole(c, "teacher")`, which counts on this instance's own
  pages only. The LMS's paths are taken: `/api/*` as listed in its README,
  `/assets/*`, `/theme.css`, `/hooks/kamucommerce`, and the library's
  (`/auth/*`, `/auth-password/*`, `/profile*`, `/admin/*`, `/_/*`,
  `/_kamubase/*`, `/_files/*`, `/healthz`, `/courses/<slug>/certificate`
  and `/lessons/<id>/player`, the embedded video's player page). The page paths (`/`, `/sign-in`,
  `/courses/*`), `/site.css` and the icons are defaults a route here replaces.
- **Teachers** are users with the `teacher` role. The owner
  (`KAMUBASE_OWNER_EMAILS`) is the instance's superadmin: they sign in to the
  control panel at `/_/` by emailed link and give the role by address in
  Users and roles (their own address too, to teach themselves). The teacher
  signs in at `/sign-in` like a student (the footer's teachers' link leads
  there) and works at `/admin/courses` (courses with an optional shop
  link, lessons with an uploaded video or a YouTube/Vimeo link and files
  to download, students: invite by email, progress, revoke), with first steps on the
  admin home `/admin`. Data export, the audit trail, usage and backups are
  in the control panel.
- **Certificates**: the LMS prints a completion certificate at
  `/courses/<slug>/certificate` once every lesson is done (nothing stored).
  The example `custom_001_certificates.sql` and `GET /api/certificates` show
  how a customer would keep issued certificates of their own on top.

## Connect your agent

End users never use MCP: teachers and students connect no agent. A
superadmin can run the courses from their own agent (Claude Code,
claude.ai). The agent acts for the superadmin within the access approved
for it (everything, view only, or a level per area: Courses, Students and
the library's areas), and every change is in the audit trail as theirs,
marked "agent: <name>".

    claude mcp add --transport http courses https://<this instance's host>/mcp

Then run `/mcp` in Claude Code (or `claude mcp login courses`): a browser
opens this instance's control panel sign-in; sign in and approve.
claude.ai: Settings, Connectors, Add custom connector, the same URL.

The tools: the library's (`whoami`, the app's tables, users and roles, files,
the audit log), and the teachers' pages: `course_*` (list, get, create,
update, delete), `lesson_*` (add, update, move, delete; a video from a
YouTube or Vimeo link, or uploaded in two steps: `lesson_video_upload_url`
then `lesson_video_attach`; files the same way), `student_*` (list, add,
revoke, restore) and `student_status`, which tells why someone cannot see a
course (no account, address not proven, revoked, a refunded order, not
enrolled, the course not published). Connected agents are listed on
`/_/account`, where access is removed. A machine-readable list of the tools
is public at `/.well-known/oauth-protected-resource/mcp`.

## Run

    pnpm install
    pnpm typecheck
    pnpm test
    PORT=19103 KAMUBASE_DATA_DIR=$(mktemp -d) KAMUBASE_URL=http://localhost:19103 node src/server.ts
    curl http://localhost:19103/api/certificates
