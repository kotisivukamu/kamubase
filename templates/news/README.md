# Customer backend: newsletter (`@kamubase/newsletter`)

A customer's own repo for a newsletter backend. The repo is
thin: all of kamunews comes from the `@kamubase/newsletter` package, and the repo holds
only this customer's settings and additions.

| File | What it is |
| --- | --- |
| `package.json` | Depends on `@kamubase/newsletter` only. It re-exports `@kamubase/core`, so routes import `HTTPException`, `Context` and the rest from `@kamubase/newsletter`. |
| `src/server.ts` | Creates the app with this repo's migrations, adds the routes, listens. |
| `src/routes.ts` | This customer's own routes: `/site.css` from `public/`, and one example, `GET /api/issues`. |
| `public/site.css` | This site's look, loaded last on every page of the instance (the public subscribe, confirm and unsubscribe pages too). |
| `migrations/` | This customer's own SQL, applied after kamunews's. Name files `custom_NNN_*.sql`. |
| `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `.npmrc` | `@kamubase/newsletter` pinned to one version, from the public npm registry. |
| `test/boot.test.ts` | `pnpm test`: boots the server on an empty database and checks it answers. |
| `AGENTS.md` | The rules for a coding agent working in this repo. |

## Packages and builds

`@kamubase/newsletter` (which brings `@kamubase/core`) comes from the public npm
registry, pinned to one exact version in `package.json` and
`pnpm-lock.yaml`. A newer version is taken by changing both together
(`pnpm add @kamubase/newsletter@x.y.z --save-exact`) and publishing; the dashboard says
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

The email editor (`@kontakto/email-template-editor`, React) is not a
dependency of the customer repo: `@kamubase/newsletter` ships it prebuilt in
`dist/editor/` (the browser editor) and `dist/render/` (its server-side renderer).

App code (`src/`) must not import `node:*` modules or read `process.env`.
Read variables from `news.env`, and use `@kamubase/newsletter`'s re-exported helpers.

## Who runs it

The owner (`KAMUBASE_OWNER_EMAILS`, set by the platform) is the instance's
superadmin: they sign in to the control panel at `/_/` by emailed link and
invite editors by address in Users and roles (their own address too, to
edit themselves). The newsletter's user accounts are invite-only: there is
no sign-up anywhere, and an editor signs in at `/sign-in` (the front door's
"Editor sign-in" button) by a link to the invited address. An editor finds
first steps on `/admin` until done, and:

- **Newsletters** (`/admin/campaigns`): new draft, the email editor (saves as
  you type), a test to yourself, preview, send to every subscriber, progress
  and counts. A stopped send (the provider refused: wrong password, rate
  limit, settings changed since the test) shows the reason and a button to
  go on. A recipient whose message may have arrived when the connection
  broke is "uncertain" and is never sent twice.
- **Subscribers** (`/admin/subscribers`): the list by status with search
  and pages, paste or CSV import; each subscriber's page shows the consent
  evidence (sign-up page, IPs, confirmation time, who vouched for an
  import) and delivery reports (bounces, spam reports), with unsubscribe and
  erase (a salted hash stays so an import never re-adds the address).
- **Sending** (`/admin/sending`): the customer's own sending account. Choose
  SMTP (host, port, STARTTLS or TLS, user name) or Amazon SES (region, SNS
  topic for bounces), or Kamumail where the platform accepts bulk mail for
  this sender; the From address on the customer's domain; the sending rate.
  Then a test mail to yourself: campaigns go out only after a test went
  through with the settings as they are, and any change needs a new test.
  The secrets are entered in the Kotisivukamu dashboard (backend secrets),
  by these names: `SMTP_PASSWORD` for SMTP; `SES_ACCESS_KEY_ID` and
  `SES_SECRET_ACCESS_KEY` for SES. The page shows which are set, never a
  value, and a DNS checklist (SPF, DKIM, DMARC) of the From domain.
- **Settings** (`/admin/settings`): sender name, reply-to, the sender's
  details and postal address for the footer (required before the first
  send), the confirmation mail's own subject and text, and the subscribe
  form for the site as a snippet to paste.

In the control panel: the CSV export (subscribers, newsletters, the audit
trail), who sent and changed what, usage (messages sent per day), backups.

## Public addresses

| Path | What |
| --- | --- |
| `GET /subscribe` | A hosted subscribe page. |
| `POST /subscribe` | `email` as a form post (answered with a page) or JSON from a trusted origin (answered `{ ok: true }`). Always the same answer; a confirmation mail goes out when one is due. 10 an hour per client and 30 per network, then 429. |
| `GET`/`POST /confirm/<token>` | Double opt-in: the page asks, the POST confirms. The token is the confirmation mail's own, works once and for 30 days. |
| `POST /hooks/ses` | Amazon SNS deliveries of SES bounces and complaints, for the topic saved on the sending page only (signatures verified). |
| `GET`/`POST /u/<token>` | Unsubscribe: the page asks, the POST unsubscribes and offers to subscribe again, which sends a new confirmation mail. `List-Unsubscribe=One-Click` (RFC 8058) is accepted too. |

A GET never changes anything, so mail scanners that open links do no harm.
A token that matches nobody gets exactly the same pages.

## Connect your agent

End users never use MCP: editors and subscribers connect no agent. A
superadmin can run the newsletter from their own agent (Claude Code,
claude.ai). The agent acts for the superadmin within the access approved
for it (everything, view only, or a level per area: Subscribers,
Campaigns and the library's areas), and every change is in the audit
trail as theirs, marked "agent: <name>".

    claude mcp add --transport http newsletter https://<this instance's host>/mcp

Then run `/mcp` in Claude Code (or `claude mcp login newsletter`): a
browser opens this instance's control panel sign-in; sign in and approve.
claude.ai: Settings, Connectors, Add custom connector, the same URL.

The tools: the library's, and `subscriber_*` (list, get with consent
details, import with the owners' consent confirmed, unsubscribe, erase),
`campaign_*` (list, get, create, update the draft, a test to your own
address only, delete a draft, resume a stopped send) and `sending_status`
(read only: how mail goes out is changed on the Sending page). Sending to
every subscriber takes two calls: `campaign_send_prepare` shows the subject,
the recipient count and a preview and gives a token for ten minutes;
`campaign_send` with that token sends, once, and refuses if the campaign or
the subscribers changed in between. Connected agents are listed on
`/_/account`, where access is removed.

## Run

    pnpm install
    pnpm typecheck
    pnpm test
    PORT=19103 KAMUBASE_DATA_DIR=$(mktemp -d) KAMUBASE_URL=http://localhost:19103 node src/server.ts
    curl http://localhost:19103/api/issues
