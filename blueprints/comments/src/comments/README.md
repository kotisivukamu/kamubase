# Comments (blueprint)

Comment sections for a website: a widget the site embeds (`/embed.js`,
`/api/comments*`), the moderators' pages (`/admin/comments`, pages,
install) and the "comments are waiting" mail. This folder was copied from
the kamubase `comments` blueprint when the repo was made (see
`kamubase.json`); it is this repo's own code now, to change as needed.

It is mounted in `src/server.ts` with `createApp({ blueprints: [comments()] })`
(`comments({ notifyEveryMinutes })` changes the mail's window). Its parts:

| Path | What |
| --- | --- |
| `src/comments/index.ts` | The blueprint (`comments()`): name, migrations, the `moderator` role, the agents' instructions, `install`. |
| `src/comments/app.ts` | `installComments(app)`: the widget's API, the shared operations, the moderators' mail. |
| `src/comments/moderator.ts`, `views.ts` | The moderators' pages in the admin shell. |
| `src/comments/tools.ts` | The agents' tools (area `comments`). |
| `src/comments/text.ts` | Its words in Finnish, English and Swedish (the moderation list's are in `moderator.ts`, the widget's in `embed.js`). |
| `migrations/comments/` | Its tables (`comments`, `moderation_notices`). |
| `public/comments/` | The widget (`embed.js`, `embed.css`) and `moderator.css`, served at `/embed.js`, `/embed.css` and `/moderator.css`. |

## Languages

The comments speak Finnish, English and Swedish (`langs: ["fi", "en", "sv"]`
in `index.ts`). `KAMUBASE_SITE_LANGS` says which of them an instance speaks
(default `fi,en`; add `sv` for Swedish) and `KAMUBASE_SITE_LANG` the
default among them. Each request is answered in one of them
(`app.lang(c)`, see AGENTS.md "Languages").

- **Moderator pages** (`/admin/comments`, pages, install) and the admin
  home's entries follow the moderator's request: their own choice in the
  language switch, their saved language, the browser's, else the default.
  Dates use the language's locale (`LANG_LOCALES`).
- **The widget** follows the page it is embedded on: a `data-lang` on the
  `#kamutalk` element or the script tag first, else the page's
  `<html lang>`:

  ```html
  <div id="kamutalk" data-lang="en"></div>
  <script src="https://<this instance's host>/embed.js" defer></script>
  ```

  It sends that as the `KB-Lang` header on every call, so the API's
  refusals (`error`) come in that language. `GET /api/comments` answers
  `lang`, the language the instance chose; the widget shows its own words
  in it. A page in a language the instance does not speak gets the
  instance's choice for the visitor (their browser's language, else the
  default), never a mix.
- **Mail**: the "comments are waiting" mail goes to each moderator in their
  own saved language (`app.userLang`), else the default.
- **Agents' tools** answer in English, as all `/mcp` tools do.
- **Not translated**: the comments themselves, names and page paths are
  shown as written. The labels the library shows (admin home, setup steps,
  export, usage, audit words, the note on `/profile`) are given in every
  language (`localized(TALK_TEXTS, ...)`) and shown in the request's.
- **Adding a language**: copy a dictionary in `text.ts`, `moderator.ts`
  (`TEXTS`) and `public/comments/embed.js` (`texts`, and its `locales`),
  translate it, and add the language to `langs` in `index.ts`. An instance
  set to speak a language the blueprint lacks stops at start, naming it.

## Shared operations

`src/comments/app.ts` holds the operations every caller uses: `moderate` (approve,
hide, delete; audited), `pendingComments`, `pageComments`, `postComment`.
The widget's API, the moderator page (`src/comments/moderator.ts`) and the agents'
tools (`src/comments/tools.ts`) all call these, so a rule changes in one place.

## Agents (MCP)

Every instance serves `/mcp` (the library's, see AGENTS.md "Agents (MCP)"):
for superadmins only, never for commenters or moderators. The comments add,
on top of the library's tools, all audited as the superadmin through the agent.
They are the area `comments` ("Kommentit", `app.toolArea` in `src/comments/tools.ts`):
the approval page grants it none, read (the two list tools) or write (all six),
next to the library's areas:

| Tool | Scope | Does |
| --- | --- | --- |
| `list_pending_comments` | read | what waits, oldest first, paged by `after` |
| `list_comments` | read | a page (as the widget shows it), a thread, or the site, newest first |
| `approve_comment` | write | `moderate(..., "approve")` |
| `hide_comment` | write | `moderate(..., "hide")` |
| `delete_comment` | write | `moderate(..., "delete")`: `placeholder` when replies stay |
| `reply_to_comment` | write | `postComment` as the user-pool account with the superadmin's verified address, same rules and limits as the widget; 409 without one |

Results are JSON; `text` and `author` are what people wrote. Commenters'
addresses are never in a result.

## Customise

- **Settings** are the instance's environment, set by the platform, not in
  this repo. `KAMUBASE_URL` is the only hostname the instance answers on;
  `KAMUBASE_TRUSTED_ORIGINS` lists the sites that embed the widget (the
  team's site domains).
- **Front door** (`/`): the library's landing and sign-in page. Without code,
  through the instance's settings: `KAMUBASE_SITE_NAME` (default the hostname),
  `KAMUBASE_SITE_INTRO` (a short text; a blank line starts a paragraph),
  `KAMUBASE_SITE_LOGO_URL` (`https:` only), the languages (see Languages
  below) and `KAMUBASE_SITE_ACCENT` (`#rrggbb`). It is the commenters'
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
  (`comments({ notifyEveryMinutes })`).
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
- **Look**: `src/ui/site.css` (Tailwind and a shadcn/ui theme block), built
  by `pnpm build` into `public/site.css`, served at `/site.css` by
  `src/routes.ts` and loaded last by the front door and the moderator page. Set shadcn/ui's tokens in its
  theme block (`--background`, `--foreground`, `--primary`, `--muted`,
  `--border`, `--radius`, ...; dark ones in `.dark`) or add rules;
  `/_kamubase/styleguide` (local, or with `KAMUBASE_STYLEGUIDE=1`) shows
  every part. The pages allow only
  same-origin styles and scripts: no inline `style=` or `<script>`, no web
  fonts from elsewhere.
- **Your own front page**: add a route for `/` in `src/routes.ts`; it wins
  over the library's. `app.renderPage(c, { main })` renders your HTML in the
  library's page shell with `app.renderPage(c, { main })` (site header,
  theme, `/site.css`, strict CSP); `routes.get("/", () => files.response("index.html")!)`
  serves a page file of your own from `public/` instead. Sign-in stays at the
  library's endpoints (`/auth/sign-in/magic-link`). Commenters and
  moderators are both the instance's user accounts (`app.requireUser(c)`);
  a moderator holds the `moderator` role (`src/comments/app.ts` checks it through
  `requireModerator`, over `app.requireRole(c, "moderator")`).
- **Secrets** (a third-party API key for your own integration): never in
  the repo. The customer enters it in the Kotisivukamu dashboard, which sets
  it on the server as the environment variable `KB_SECRET_<NAME>` and
  restarts it; code reads it by name with `app.secrets`, at the point of use.
  Locally, export a test value: `KB_SECRET_WEATHER_API_KEY=test-key pnpm dev`.
  ```ts
  routes.get("/api/weather", async (c) => {
    const key = app.secrets.get("WEATHER_API_KEY"); // throws if not set yet
    const res = await fetch(`https://api.weather.example/v1/now?key=${encodeURIComponent(key)}`);
    return c.json(await res.json());
  });
  ```
  Use `app.secrets.find(name)` when the integration is optional.
- **Tables**: add `migrations/app/NNN_*.sql` (or `migrations/comments/` for a change to these tables). A file that has been applied
  must never change; add a new one instead.
- **Routes**: add to `addRoutes` in `src/routes.ts`. The paths the comments and
  the library use are taken (`/api/comments*` (the signed-in commenter is `/api/comments/me`), `/api/pending`,
  `/admin/*`, `/embed.*`, `/auth/*`, `/auth-password/*`,
  `/profile*`, `/sign-in`, `/_/*`, `/_kamubase/*`,
  `/_files/*`, `/mcp*`, `/.well-known/*`, `/healthz`). A page for moderators goes under `/admin/` and
  starts with `await app.requireRole(c, "moderator")`. `/`, `/site.css`, `/favicon.ico`,
  `/icon.svg` and `/apple-touch-icon.png` are defaults a route here replaces.
- **Moderators** are users with the `moderator` role. The owner
  (`KAMUBASE_OWNER_EMAILS`, set by the platform) is the superadmin: they sign
  in to the control panel at `/_/` by emailed link and give the role by
  address in Users and roles. It takes effect once that address is proven by
  a sign-in link, so a password sign-up with someone's address never
  moderates.
- **Tools for agents**: add one with `app.tool({ area, ... })` next to the
  route that does the same thing, calling the same function (see
  `AGENTS.md`); `area` is `comments`, a library area, or one declared with
  `app.toolArea({ name, title })`.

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
