# kamubase

Small backends for websites: one instance per site, one Node process with
SQLite on a volume. A hosting platform creates, configures and deploys
instances through the contract described here (environment, secrets, a few
public endpoints, the build images); the sections headed "Contract with the
platform" and "Publishing from a customer repo" are that contract.

- `packages/kamubase/` is `@kamubase/core`, the library every backend is built on:
  SQLite (`node:sqlite`) with SQL migrations, two separate account pools
  (superadmins of the control plane at `/_/`, users at `/auth`, some of them
  holding app roles; see "Superadmins and users"), the control plane, the
  front door at `/` (landing and the users' sign-in, see below), and the
  secrets read from env (see "Secrets"). It ships `dist` and `public` (the design system's `ui.css` and
  `ui.js`, the front door's script, the style guide's assets).
- `blueprints/` holds the blueprints: `comments/` (comment sections for a
  site), `courses/` (courses, with optional enrolment from shop orders),
  `newsletter/` (double opt-in, public unsubscribe page, campaigns in
  `@kontakto/email-template-editor`) and `assistant/` (an AI assistant for
  a website: a chat widget, answers from the business's own content in
  versions an agent keeps, the language model by the business's own key).
  A blueprint is a starting point, not
  a package: its code is copied into a customer repo when the repo is made
  and is that repo's own from then on (shadcn-style). Each is a module
  mounted on one `createApp` (several can share an app); see "Blueprints".
  They are private workspace packages, never published; their code imports
  only `@kamubase/core`, as a customer's does.
- `templates/base/` is the empty app (accounts, the control plane, `/mcp`
  with the library's tools, a plain front page in fi/en/sv, no tables or
  features): the shape of every customer repo, into which a blueprint is
  copied (see "Packages and customer repos"). It is what customers' agents
  build on, so its source stays the cleanest example of an app. To run it
  here: `pnpm build`, then in `templates/base`: `PORT=19102
  KAMUBASE_DATA_DIR=$(mktemp -d) KAMUBASE_URL=http://localhost:19102 node
  src/server.ts`. To run a blueprint, generate a repo from it
  (`scripts/repo-template/generate.ts`).
- `test/` runs against the built library and the app sources: `pnpm test`
  (builds first), `pnpm test:e2e` for each app's pages in Chromium: the LMS
  (a teacher given the role in the control plane, the admin shell, students
  to a certificate), the newsletter (an invited editor, the editor, send),
  the assistant (its widget on a stand-in site of another origin under a
  strict CSP, by keyboard; the role's pages and the preview;
  `$KAMUCHAT_E2E_SHOTS`) and the front door with every section of the control plane and a
  moderator in the admin area and in the widget (screenshots at desktop and
  phone width, light and dark, to `$KAMULMS_E2E_SHOTS`, `$KAMUNEWS_E2E_SHOTS`
  and `$KAMUBASE_E2E_SHOTS`; every run fails on a console error, page error
  or CSP violation). `test/auth-pools.test.ts` is the threat model of the
  pools, roles and control plane, one test per threat;
  `test/prepublic.test.ts` the findings of the review before the source
  went public (P1-P7: the control plane's form token, JSON-only auth
  bodies and durable password locks, agents only for superadmins, the
  Better Auth endpoint allow-list and display names, HSTS, IPv6 redirect
  origins; the SMTP server binding is in `test/kamunews-sending.test.ts`,
  the planted form in the news editor in `test/e2e/kamunews.e2e.ts`);
  `test/lang.test.ts` the languages (resolution order, the switch, mail
  in the recipient's language, dictionary key parity);
  `test/controlplane.test.ts` what each control plane section does,
  `test/agenttools.test.ts` the same through the agents' tools;
  `test/dev-seed.test.ts` the repos' `dev/seed.sql` (test data, see "Secrets"),
  `test/helpers.ts` has the sign-ins and `roleHolder` (invite, then link).
  `pnpm test:browser` builds the browser runtime and runs its smoke test
  in Chromium (`test/browser/`, see "The host seam and the browser runtime").
  `test/cron.test.ts` covers scheduled jobs on a fake clock (`createApp({ clock })`),
  `test/cron-apps.test.ts` the blueprints' jobs, `test/base-template.test.ts` the empty app.
  `test/blueprint-apps.ts` mounts each blueprint alone on an app the way
  its repo's `src/server.ts` does (`createTalk`, `createLms`, `createNews`:
  the app with the blueprint's API on it), and `test/blueprints.test.ts`
  mounts two on one app and checks that clashes stop the start.
  `test/partial.test.ts` and `test/e2e/snappy.e2e.ts` cover prefetch and
  partial updates (the e2e through a logging proxy, `test/e2e/proxy.ts`);
  `node test/measure/snappy.ts [other checkout]` prints click-to-content
  times with 60 ms per request, to compare with another build.

## Rules

- Never add Co-Authored-By, "Generated by" or any other AI attribution to commits, whichever agent or tool writes them. This overrides the tool's own default.
- Node 26 and TypeScript, run directly (`node src/server.ts`). Keep app code
  to erasable syntax: no enums, namespaces or parameter properties.
- **Only `@kamubase/core` touches Node, and inside it only its Node host
  (`src/node/`).** Blueprint and template code
  (`blueprints/*/src`, `templates/*/src`, and a customer repo's `src/`) never imports `node:*` (or a bare built-in), never uses
  `process.*`, `Buffer` or `NodeJS.*`: the same apps run in a browser
  worker on the library's browser runtime (Studio's preview, see "The host
  seam and the browser runtime"). `test/platform-rule.test.ts`
  fails on any of these, in app code and in the library outside
  `src/node/`. What apps need instead:
  - `app.env` (or `readEnv()` before the app exists): the environment as
    `Env = Readonly<Record<string, string | undefined>>`. `createApp({ env })`
    overrides it (tests), and the config is loaded from it.
  - `loadAssets(dir: string | URL): Promise<Assets>`: reads the files
    directly in a folder once, usually `new URL("../public", import.meta.url)`
    (which resolves next to `dist/` in a published package).
    `assets.names`, `assets.text(name)` (throws if missing), and
    `assets.response(name, headers?)`: a 200 with the content type from the
    extension and `cache-control: public, max-age=300` (headers win), or null.
    An unknown extension stops the boot.
  - `randomToken(bytes = 24, "base64url" | "hex")`,
    `sha256Hex(data): Promise<string>`, and
    `verifyHmacSha256Hex(secret, body, signature): Promise<boolean>` (lowercase
    hex HMAC-SHA256, constant-time, as kamucommerce signs webhooks). All Web
    Crypto.
  - Operator CLIs stay Node entry points but boot the app and call its API;
    they never open the database themselves.
- App code is plain async route handlers. Access checks are code: the first
  line of a route is `await app.requireRole(c, "moderator")` (through the
  app's one helper, see below) or `await app.requireUser(c)` (anyone signed
  in), then queries scoped to what that caller may see. There is no rule
  language. App code never sees a superadmin: the control plane is the
  library's.
- Schema changes are new files in a migration folder (`migrations/app/` for
  an app's own, `migrations/<blueprint>/` for a blueprint's). An applied
  file must never be edited: the boot fails on a changed checksum.
- Tables whose name starts with `_` (the library's: the whole superadmin
  pool `_kamubase_superadmin*`, roles, audit, usage), `sqlite_*`, and the
  user pool's Better Auth tables (`user`, `session`, `account`,
  `verification` and any a Better Auth plugin adds) are hidden from the
  control plane's table browser and unreadable from its SQL box. Keep it
  that way: they hold password hashes and session tokens.
- **Secrets come from the platform as env `KB_SECRET_<NAME>`, never from
  files.** App code reads them by name: `app.secrets.get("NAME")`, never
  through `app.env`. Agents writing app code deal in secret names only and
  never see, write or log a value.
- `/healthz` answers at any host (the platform checks a new instance at the
  host's own address before its hostname points anywhere). Everything else
  answers on the hostname in `KAMUBASE_URL` only. There is no platform API
  in the instance: the platform acts through the host (env, restarts,
  deploys) and through the control plane like any superadmin; it wakes a
  sleeping instance for its scheduled jobs through the public
  `POST /_cron/tick`, which can only run what is due (see "Scheduled jobs").
- Instances of different customers are sibling subdomains of one domain, so
  treat a sibling as hostile. On https the session cookies are `__Host-`
  cookies (a sibling cannot set those for this host), and writes are checked
  against the exact origin, not the site. Never set a cookie with a `Domain`.
  The customer's own site may be the same site as the instance
  (`example.fi` and `talk.example.fi`), so SameSite is never the defence: a
  superadmin session counts only on requests from the instance's own pages,
  and so does a role unless it is declared `crossSite` (see "Superadmins and
  users").
- **Every write under `/_/` carries the control plane's form token** (CSRF,
  `src/csrf.ts`), on top of the exact-Origin check: HTML that lands on the
  instance's own origin (an app page showing author HTML) has the Origin
  and the cookie, never the token. See "The control plane's form token".
- **Author HTML never renders on the app origin as live markup.** Where an
  app must show HTML people wrote (the newsletter's campaigns), it goes in a
  sandboxed frame with an opaque origin (`sandbox` without
  `allow-same-origin`, `allow-forms`, popups or top navigation), with
  `form-action 'none'`; the newsletter's editor reaches its API through the
  framing page (see its README). Everything else is escaped or built with
  `textContent`.
- One volume means one machine. Never scale an instance out.
- **The database is SQLite and stays SQLite** (`node:sqlite`, synchronous;
  SQLite WASM with the same API in the browser runtime).
  Decided because it is built into Node (no driver, no dependency), the
  whole instance is one file to back up, copy or hand over, and an instance
  that sleeps starts instantly (no connection to wait for). A customer who
  outgrows it is moved to Postgres as a one-off project, not supported by
  the library in general.
- Each instance gets its own private network, so no other customer's
  instance can reach it (on Fly.io: `fly apps create <app> --network <app>`).

## Secrets

The hosting platform is the source of truth for an instance's secrets: it
stores them encrypted and sets them as the instance's environment variables,
Doppler style, then restarts it. Both the platform's own (mail token, bucket
keys) and the customer's (a third-party API key their code uses, entered in
the platform's dashboard) arrive this way. Nothing in the
instance writes a secret, and no value is ever on the volume.

- App code: `app.secrets.get(name): string` throws
  `Secret NAME is not set. It is the environment variable KB_SECRET_NAME, set from the Kotisivukamu dashboard.`
  when missing (fail fast at the point of use, not at boot);
  `app.secrets.find(name): string | undefined` for optional ones;
  `app.secrets.names(): string[]`. There is no write method. The values are
  read once when the app is made (`createApp({ env })` in tests), so the
  set is fixed for the life of the process.
- Only `@kamubase/core` reads the environment (`src/env.ts`, the platform rule).
  App code that reads `app.env.KB_SECRET_...` itself breaks nothing today
  but is wrong: always `app.secrets`.
- The library's own secrets (`KAMUBASE_MAIL_TOKEN`, `AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`) and the blueprints' (the courses' `KAMULMS_COMMERCE_TOKEN`
  and `KAMULMS_COMMERCE_WEBHOOK_SECRET`) are read the same way, from
  `KB_SECRET_<NAME>` only; a plain env variable of the same name is not
  read. Non-secret settings (`KAMUBASE_MAIL_URL`, `BUCKET_NAME`,
  `AWS_ENDPOINT_URL_S3`, `AWS_REGION`, `KAMULMS_COMMERCE_API_URL`) are
  plain env.
- The control plane shows the names (Settings, `/_/api/describe`) and the
  env variable each comes from, never a value; the newsletter's sending page shows
  whether each of its secrets is set.
- Locally and in tests: export the variable (`KB_SECRET_SMTP_PASSWORD=test
  pnpm dev`, as the other settings are given) or pass it in
  `createApp({ env })`. A made-up value, never a real one.

### Contract with the platform

- Secret `NAME` is the env variable `KB_SECRET_NAME`, set as a secret of
  the host (never in configuration the instance can read back, such as a
  machine's plain env on some hosts). Names match `^[A-Z][A-Z0-9_]{0,63}$`; a variable with
  the prefix whose rest does not match, or whose value is empty, is not a
  secret. The prefix keeps a customer's secret from ever shadowing a
  variable the platform or the library reads (`KAMUBASE_URL`, `PORT`, ...).
- A change takes effect at the next start of the machine: set the
  variables, then restart (or update the machine, which restarts it).
- The platform's own secrets go the same way: `KB_SECRET_KAMUBASE_MAIL_TOKEN`,
  and with a bucket `KB_SECRET_AWS_ACCESS_KEY_ID` and
  `KB_SECRET_AWS_SECRET_ACCESS_KEY`.
- `KAMUBASE_INSTANCE_ID` (plain env) is shown in the control plane.
- `KAMUBASE_PLATFORM_JWKS_URL` and `KAMUBASE_PLATFORM_ISSUER` (plain env,
  both or neither): the platform's key set and issuer, so `/mcp` takes the
  platform's signed tokens for a superadmin (its agent, Kotisivukamu
  Studio), within the app's own setting; see "The platform's agent".
- **Test data: `KAMUBASE_DEV_SEED`** (a path to an SQL file, in a repo
  `dev/seed.sql`) is for local work and the editor's preview only. At the end
  of `createApp` (migrations and blueprints' `install` done) the file runs
  once, in one transaction, on a database not seeded before (ledger
  `_kamubase_dev_seed`); a failing file stops the boot with nothing applied.
  On Node `createApp` refuses it when `KAMUBASE_URL` is not `localhost`,
  `127.0.0.1` or `[::1]`, so it can never reach an instance; the browser
  host (only ever a preview, on the preview's own origin) takes it as is. The seeds are the repo
  template's: `templates/base/dev/seed.sql` (people to sign in as: Aino
  Esimerkki, Eero Testinen, Maija Mallikas, Ville Näyte, Helmi Koe, all
  `@example.fi`, and the superadmin `owner@example.fi` as an `invite` row)
  and `blueprints/<name>/dev/seed.sql` (the same people plus the blueprint's
  rows and one role holder; it replaces the base's in a repo made from the
  blueprint). Nobody has a password; sign-in is by link or code, which a
  preview shows in its outbox. A blueprint's migration that adds a table or
  column gets sample rows in its seed in the same change;
  `test/dev-seed.test.ts` applies each repo's seed to a booted app.
  `pnpm dev` in a repo sets the variable; `pnpm db:reset` deletes `data/`.

## Superadmins and users (two account pools)

Every instance has two pools of accounts that never mix, so no bug in app
code can turn a user account into someone who sees the whole instance:

| | Superadmins (the control plane) | Users (`app.requireUser`, `app.requireRole`) |
| --- | --- | --- |
| Who | Those who look into and operate the instance: the platform-named owner and any superadmin they add | The audience (commenters, students) and the role-holders who do the app's daily work (moderators, teachers, editors) |
| Levels / roles | one level | app roles (`createApp({ roles })`), granted by superadmins only |
| Sign-in | `/_/` (Better Auth at `/_/auth`): an emailed link and code, optional password afterwards, optional two-step sign-in (TOTP) on top; never a sign-up | `/` or `/sign-in` (Better Auth at `/auth`): link and/or password as the app allows; `users: "invite-only"` has no sign-up at all |
| Where they work | the control plane at `/_/` | role-holders: the admin area at `/admin` (`app.renderAppPage`) and the app's own role routes |
| Tables | `_kamubase_superadmins` (members), `_kamubase_superadmin_user`, `_session`, `_account`, `_verification`, `_two_factor`, `_second_factor` | `user`, `session`, `account`, `verification`; `_kamubase_roles`, `_kamubase_role_invites`, `_kamubase_user_state` |
| Cookie (https) | `__Host-kamubase-superadmin.session_token`, SameSite=Lax | `__Host-kamubase.session_token` |
| Signing secret | its own, derived from the instance secret | the instance secret |
| Counts on | this instance's own pages only, writes with the session's form token; no CORS on `/_/*` | any trusted origin for plain user routes; roles: own pages, or also `KAMUBASE_TRUSTED_ORIGINS` for a `crossSite` role (never under `/admin`) |
| Session | ends 12 h after sign-in; 15 min counts as fresh | Better Auth's 7 days; role powers need a sign-in at most 7 days old (`ROLE_SESSION_SECONDS`) |
| Type | `Superadmin` (library only) | `User` |

Words: in code the person is a **superadmin** and the place is the
**control plane**; on screen the place is "Hallintapaneeli" / "Control
panel" / "Kontrollpanel" and the people "pääkäyttäjät" / "superadmins" /
"superadministratörer". `KAMUBASE_OWNER_EMAILS` keeps its name: the
platform's word for the instance's owner, who is its first superadmin.

The same address may be in both pools as two unrelated accounts. **A
superadmin session never doubles as an app role**: to work in the app, a
superadmin gives a role to their own user account in the control plane and
signs in on the front page like anyone. Decided so, rather than an "act in
the app" switch, because the two principals then never blur: every app
action is a user's, audited as that user, and a stolen control plane
session alone does not act in the app. An app without users passes
`createApp({ users: false })`: no `/auth` routes, no roles.

**App code, by default:**

```ts
const app = await createApp({
  roles: [{ name: "moderator", label: { fi: "Moderaattori", en: "Moderator" }, crossSite: true }],
});
const requireModerator = (c: Context) => app.requireRole(c, "moderator");

routes.get("/admin/things", async (c) => {
  await requireModerator(c);                  // a page: a browser without the role is sent to sign in, or gets a 403 page
  return app.renderAppPage(c, { title, main });
});
routes.post("/api/things/:id/delete", async (c) => {
  const user = await requireModerator(c);     // JSON: 401 signed out, 403 without the role or from the wrong site
  ...;
  app.audit(user, "thing.delete", id);        // the audit trail, read in the control plane
});
routes.post("/api/comments", async (c) => {
  const user = await app.requireUser(c);      // anyone signed in
});
```

**One access helper per app for its day-to-day work.** `requireModerator`
(`blueprints/comments/src/comments/app.ts`), `requireTeacher` (`blueprints/courses/src/courses/app.ts`)
and `requireEditor` (`blueprints/newsletter/src/newsletter/app.ts`), each over
`app.requireRole`. Route handlers call that helper, so who holds the power
is said in one place.

- `getUser(c)` / `getUserWithRole(c, role)` are the nullable forms.
  `app.roles.has(user, role)`, `app.roles.of(user)`, `app.roles.holders(role)`
  (a digest's recipients), `app.roles.definitions()`. They take a `User`
  only; a plain object or a superadmin does not compile.
- What a role may do from where, per app (decided): the comments' `moderator`
  is `crossSite` (the comment widget moderates in place on the customer's
  own site; approve, hide and delete comments are the most a compromised
  customer page could do with it); the courses' `teacher` and the newsletter's
  `editor` are this instance's own pages only (course content, enrolments
  that send mail, and campaigns to every subscriber are too much to lend to
  another site). `/admin/*` is own-origin for every role (no CORS, writes
  need the exact Origin); a `crossSite` role's routes live under `/api/`.
- `app.addPlace({ label, href?, text?, code?, icon?, roles?, show? })` adds to
  the admin home at `/admin` and the admin shell's sidebar; `roles` says
  which roles see it (default every role-holder), `show(user)` checks more.
- The newsletter's sender settings and erasing a subscriber on request are the
  editors' work (audited); exporting everything is the control plane's.

**Rules the library enforces (decisions):**

- **A role is granted only by a superadmin, only to a proven address.** In
  the control plane's Users and roles, by address and declared role. It
  lands on the account only when that address is proven by an emailed
  sign-in link: at once for an account verified before, else at that
  address's next link sign-in (invites lapse after 14 days). A password
  sign-up never verifies an address, so it can never hold or receive a role,
  and `has` checks `emailVerified` at every call, so even a grant row on an
  unverified account counts for nothing. Someone who pre-registers an
  invited address with a password gets nothing; when the mailbox's owner
  opens a link, Better Auth strips that account's password and sessions
  first (`revokeUnprovenAccountAccess`) and the role is the owner's. The
  invite mail carries no secret, only where to sign in. There is no other
  way to a role: no codes, no address lists, no self-service.
- **Roles never reach the control plane.** It is another pool; its links go
  only to superadmins' addresses and its accounts are made only by them.
- **Role sessions**: role powers count only for a sign-in at most 7 days
  old; an older session that tries a role is ended (so the sign-in page it
  is sent to asks for a fresh link), and until then it serves ordinary use
  as before; revoking a role or
  disabling the account acts at the next request (both are read from the
  database each time); disabling also ends every session and refuses new
  ones. A role-holder's password sign-in mails the address and is audited;
  so are their sign-ins in general (`user.sign_in`), not an ordinary user's.
- **Superadmins come from the platform.** `KAMUBASE_OWNER_EMAILS` is synced
  at every boot: each address is a superadmin (`source: env`); an address
  the platform no longer names stops being one at once (account and sessions
  deleted, audited `superadmin.platform_remove`). Superadmins may add others
  in the control plane's Settings; the platform's cannot be removed there,
  nor the last one. An empty list with nobody else keeps the current ones.
- **Superadmin links** are valid 5 minutes, work once, are stored hashed,
  are sent only to members (the form answers the same for anyone, unawaited)
  and at most 5 per address per 15 minutes. The door's mail carries a
  six-digit **code** too (Better Auth's email-otp plugin, as on the users'
  door: hashed, 5 minutes, 3 tries per code, once), made with the link, so
  one request is one mail; a confirmation link (`/_/reauth`) goes alone.
  A sign-in by the link or the code deletes every link and code still out
  to that address. `POST /_/auth/sign-in/email-otp` answers every refusal
  alike (400 `INVALID_OTP`: wrong, expired, used up, never sent, not a
  member), so it tells nothing about membership; link requests and password
  sign-ins are limited per client and wrong passwords per address (see
  "Rate limits"). **Passwords** are optional (at least 10
  characters), set after a fresh link sign-in, changed with the current one
  (ending the other sessions); a password sign-in and a change are mailed.
- **Fresh sign-in** (15 minutes) for what hands out power or takes the
  data away: giving a role, adding or removing a superadmin, a first
  password, downloading a snapshot, and every change to two-step sign-in
  (turning it on or off, new backup codes, turning it off for another). Otherwise the page offers a
  confirmation link to the superadmin's own address (`POST /_/reauth`).
- **Audit**: one trail, `_kamubase_audit` (pool, actor, action, target,
  detail; last 20 000), read in the control plane. Superadmins' acts (sign-
  ins, two-step sign-in passed, turned on or off, new backup codes and
  another's reset, role invites and revokes, user disable/delete, every data insert,
  update and delete with column names, SQL queries, downloads, file
  deletes), role-holders' acts (`app.audit(user, ...)`: comments approved,
  hidden, deleted; courses, lessons, invites, revokes; newsletter sends,
  imports, unsubscribes, erasures, settings; names with
  `app.addAuditLabels`), the platform's owner sync and the library's own
  (role grants taking effect, the migration). Never a value that is secret.

### Two-step sign-in (superadmins)

Optional per superadmin (recommended on the Settings page, which also shows
who has it on): a TOTP code from an authenticator app on top of the link,
the emailed code or the password. Better Auth's two-factor plugin (`twoFactor()` in
`src/superadmin.ts`) keeps the secret and the backup codes and checks the
codes; the library decides when a session counts.

- **What the plugin does on each path** (better-auth 1.7.29,
  `dist/plugins/two-factor/index.mjs`): its after-hook matches only
  `/sign-in/email` (and `/sign-in/username`, `/sign-in/phone-number`, not
  in this pool). There it deletes the session the password made, sets a
  signed `two_factor` challenge cookie (10 minutes; 5 tries per challenge,
  and its own lock after 10 wrong codes in a row for 15 minutes) and
  answers `{ twoFactorRedirect: true }`; `/two-factor/verify-totp` or
  `/verify-backup-code` then makes the session. A magic link
  (`/magic-link/verify`) and the emailed code (`/sign-in/email-otp`) are
  not on its list: their session is made at once, with two-factor on or not.
- **So the library enforces it on the session**, whatever made it:
  `identify()` (behind every `/_/` route) counts the session of a
  superadmin with two-factor on only if `_kamubase_superadmin_second_factor`
  has a row for that session id. Only `twoFactor.verify` writes one, after
  the plugin accepted a code (for the link's session as it is; for the
  password's, the session the plugin made), and `confirm` when the setup
  is confirmed with a code. A password change carries the mark to the
  session it starts. "On" is the plugin's flag or a confirmed secret (either
  is enough, so a half-written state fails closed). Until then every page
  goes to `/_/two-factor` (the step page: the code, or a backup code; sign
  out), every API answers 401, and a confirmation link (fresh sign-in) is
  a sign-in like any: the code again.
- **Better Auth's own endpoints** under `/_/auth` answer over HTTP only
  what the pages call (`SUPERADMIN_AUTH_OPEN` in `src/authsurface.ts`: link
  request, link verify, password sign-in, sign-out); everything else, the
  plugin's enable, disable, backup codes and verify included, is 404 and is
  called by the library on the server after its own checks. Otherwise a
  link's pending session could call `/_/auth/two-factor/disable` itself.
  See "Better Auth endpoints (allow-list)".
- **Turning it on** (`/_/account`): a fresh sign-in, plus the password if
  the account has one (the plugin asks for it; with `allowPasswordless`
  it asks nothing of a link-only account, which is why the library's fresh
  sign-in is required). The page shows a QR code (inline SVG from
  `src/qr.ts`, no dependency, nothing leaves the instance), the key as
  text and the otpauth URI; it is in force once a code confirms it, and
  then the 10 backup codes are shown once, on that answer only. New backup
  codes and turning it off: fresh sign-in (and the password if any).
  On, off and resets are mailed to the superadmin.
- **Codes**: 6 digits, 30 s, the period before and after accepted (the
  plugin); a code accepted once is refused for 90 s (the library, in
  memory). Limits: `control panel code` per client and `control panel
  failed code` per superadmin (kept in SQLite), see "Rate limits".
- **Lost phone and backup codes**: another superadmin turns it off in
  Settings (fresh sign-in; audited `superadmin.two_factor_reset`; the
  person's sessions end and they are mailed); then they sign in by link and
  turn it on again. Not for oneself (that is the account page).
- **An instance with a single superadmin** who lost both has no way in
  from the control plane, by design. The operator resets it on the volume,
  from a shell in the instance (the image has no `sqlite3`; Node has
  `node:sqlite`):

      node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('/data/app.db');const u=db.prepare('SELECT id FROM _kamubase_superadmin_user WHERE lower(email)=?').get(process.argv[1]);for (const t of ['_kamubase_superadmin_two_factor','_kamubase_superadmin_session']) db.prepare('DELETE FROM '+t+' WHERE userId=?').run(u.id);db.prepare('UPDATE _kamubase_superadmin_user SET twoFactorEnabled=0 WHERE id=?').run(u.id)" owner@example.fi

  There is no platform-side door for this in the instance. The platform's
  owner list could always do as much: an address it stops naming loses
  its account (the two-factor row with it), and one it names again starts
  without two-factor.
- **Secrets at rest**: `_kamubase_superadmin_two_factor` holds the secret
  and the backup codes (a JSON list) each encrypted by the plugin
  (XChaCha20-Poly1305, key SHA-256 of the pool's secret, which is derived
  from the instance's auth secret: `KAMUBASE_AUTH_SECRET` or the volume's
  `auth-secret` file, never in the database). The table starts with `_`,
  so the data browser, the SQL box and `/_/api/describe` never show it;
  the snapshot keeps the encrypted row (unusable without the key, which
  is not in the file) and drops the passed marks with the sessions and
  the plugin's pending challenges (verification rows).

## The control plane (`/_/`)

**The panel is for looking and operating; code is where things are
defined.** Structure, access rules and behaviour live in the repo
(migrations, routes), where agents edit them; the panel never changes what
the app is. So it has no schema editor, no access rules, no settings that
change code paths, and where it is cheap a view says where a thing is
defined (which migration file made a table or added a column). Every
instance has it, the same in every app, after PocketBase's dashboard and
Supabase's studio. Superadmins only (see above); every page is
`noindex`, in the design system's app shell with a "Control panel" badge.

At `/_/` rather than `/admin`: the library's reserved `_` namespace (like
`/_kamubase`, `/_files`), where no app route can land, PocketBase's
address, and `/admin` stays the role-holders' area on the regular side.

- **The door** (`/_/` signed out, layout `panel`): the front door's card
  and quality on a background of its own (a cooler, darker drafting grid,
  `PANEL_ART` in `src/doorart.ts`; the lock mark, the site's name and
  "Hallintapaneeli" above the card), so a superadmin sees at once which
  door this is. Two Basecoat tabs: "Linkki tai koodi" (the address; the
  mail has a link and a six-digit code; `public/front.js` then shows the
  code step with the six boxes, paste-proof, kept over a reload and
  back/forward in this tab under its own sessionStorage key) and
  "Salasana" (for a superadmin who set one on the account page). Every
  path (link, code, password) goes on to `/_/two-factor` for an account
  with two-step sign-in, on the same background. Audited
  `superadmin.sign_in` with `link`, `code` or `password`.
- **Overview** (`/_/`): users, active today, requests and errors today (with
  30-day totals), database size, the app's first-run steps, the latest
  audit rows and server errors.
- **Data** (`/_/data`): every visible table with row count and defining
  migration; a table's rows with search across columns, sort by column,
  pages of 50, a foreign key value linking to the referenced rows
  (`?col=&val=`); a row's page to edit (only changed columns are written)
  or delete (confirmed); a new row (empty fields take the default);
  Structure (columns, types, constraints, defaults, defining migration per
  column, indexes, foreign keys, the CREATE statement). Hidden tables answer
  404 on every route. WITHOUT ROWID tables are read only.
- **Users and roles** (`/_/users`): accounts with search and a role filter,
  roles, verified state, last sign-in, disabled; give a role by address
  (fresh sign-in; an app that declares no roles gets a card saying so and
  that roles are defined in code), waiting invites (cancel); a user's page: details, revoke
  a role, end sessions, disable/enable, delete (the apps' `onUserDelete`
  hooks run as for a self-delete).
- **SQL editor** (`/_/sql`, `public/sql.js` over a plain textarea that
  works without it): highlighting, line numbers, completion of keywords,
  allowed functions, tables and columns (also through `FROM t alias`; Tab
  takes a suggestion, Enter only after the arrows), Ctrl/Cmd+Enter runs
  as a partial update of the `sql-result` region, recent queries and the
  draft in this browser's localStorage. The tables are navigation, so they
  are a second sidebar next to the main one (the shell's internal `aside`
  option, `ShellPageOptions`: same surface, items and width): a search over
  tables and columns, a table's name runs `SELECT * FROM t LIMIT 100`, its
  columns (with types) open under it and go in at the cursor; on phones a
  "Taulut" button opens the same list in Basecoat's sheet (sql.js moves it
  there and back). The result is the data table (`ui.table`, scrolling
  sideways in its own frame; NULL, numbers right-aligned, copy as TSV), an
  error one line ("Kysely epäonnistui: ..."), and `POST /_/sql/csv` for the
  CSV. Keep the function list in sql.js within the worker's.
- **SQL** (`/_/sql`): one read-only query, enforced by SQLite, not by
  reading the text: it runs in a worker thread on its own connection opened
  `readOnly`, with an authorizer that allows SELECT, reading visible tables'
  columns and functions, and denies everything else (hidden tables, also
  through joins, subqueries, CTEs and views; PRAGMA, ATTACH, temp objects,
  transactions, recursive CTEs) and calls only the functions on a fixed
  list (for looking at data: no `randomblob`, `zeroblob`, `printf`/`format`,
  `replace`, `group_concat`/`string_agg`, `json_group_*`;
  `src/sqlworker.ts` has the list); no string or blob over 1 MB. At most
  1000 rows; at 5 seconds the answer is an error and the query's process
  is killed (a child process, not a worker thread: a thread cannot stop
  SQLite inside a step). One query at a time per instance; another
  meanwhile gets a 429. Only the first statement would run, so more than
  one is refused. Results as a table or CSV. Audited.
- **Audit** (`/_/audit`): the trail, filtered by who (address part), what
  (action) and day range.
- **Usage** (`/_/usage`): 30 days of requests, errors, slow requests,
  sign-ups, sign-ins and active users, storage used (database and files),
  and each app's own daily figure (`app.addUsage({ label, perDay(fromDay) })`:
  comments, enrolments, newsletter messages sent).
  Tracking (`src/usage.ts`) is daily counters in `_kamubase_usage_daily`
  (counted in memory, written once a minute and at close; static assets not
  counted; kept 400 days), and `_kamubase_active_daily` (day, user id; gone
  with the account; kept 90 days). No per-request record of a person.
- **Logs** (`/_/logs`): the latest 500 failed (4xx except 404, 5xx) or slow
  (over 1 s) requests in `_kamubase_request_log`: time, method, path with
  token-like segments masked, no query string, status, duration, and a 5xx's
  error message. No IP, no user. At most 30 4xx rows per client per 10
  minutes (`logged client error`), so one client's flood cannot push the
  others' rows out; past that its 4xx are counted, not logged.
- **Files** (`/_/files`): `app.storage.list()` (the volume's files table, or
  the bucket's first 1000 objects), sizes, delete (audited).
- **Schedules** (`/_/cron`, "Ajastukset"): the app's scheduled jobs
  (`app.cron`) with the schedule in words, next run, last result; a job's
  page with its timeout and last 50 runs (trigger, status, duration, the
  error text); "Run now" (a POST from the page, audited `cron.run`; refused
  while the job runs). See "Scheduled jobs".
- **Backups** (`/_/backup`): a consistent SQLite snapshot (`VACUUM INTO`
  while the app runs) with live credentials left out: sessions and pending
  links of both pools deleted in the copy (with two-step sign-in's passed
  marks and challenges; the encrypted TOTP secrets stay, see "Two-step
  sign-in"), and the OAuth tokens
  (`accessToken`, `refreshToken`, `idToken`) of both pools' `account`
  cleared (password hashes stay; secrets are env, never in the database),
  and the agents' access and refresh tokens and client assertions
  (`_kamubase_superadmin_oauth_access_token`, `..._refresh_token`,
  `..._client_assertion`) deleted
  and client secrets cleared; approvals and registered agents stay, so
  after a restore every agent signs in once more.
  A POST from the page's form (`POST /_/backup/snapshot`, so another site
  cannot start one), fresh sign-in, one at a time (another meanwhile gets a
  429), streamed from a file unlinked as soon as it is open, `no-store`,
  audited. And the CSV
  exports: each `app.addExport(...)` and the audit trail, at
  `/_/export/<id>.csv` (audited `data.export`).
- **Settings** (`/_/settings`): site and instance settings (with
  `KAMUBASE_CLIENT_IP_HEADER`, the client address header in use) with their value
  and where each is set (the env variable, the app's default, the library's), the
  NAMES of secrets and the env variable of each (never a value), superadmins (add with a fresh sign-in;
  remove; the platform's and the last protected; who has two-step sign-in
  on, with a recommendation for one who has not, and turning it off for
  another who lost phone and codes), the mail servers of secrets (which
  SMTP server each mail password may go to, and the one an app asked for,
  with Confirm: fresh sign-in, audited `mail.server_confirm`; see "The
  customer's own mail"), applied migrations, and a test mail to oneself.
- **Your account** (`/_/account`): two-step sign-in (on with the QR code
  and a code, backup codes once; new backup codes; off), password, sign
  out everywhere, and a card that links the agents page.
- **Agents** (`/_/agents`): every superadmin's connected agents (who
  approved each; remove access, also another's), how to connect one
  (the MCP address, Claude, ChatGPT, Claude Code), and the tools by area;
  see "Agents (MCP)".
- **Kotisivukamu Studio's agent** (`/_/platform-agent`, only with
  `KAMUBASE_PLATFORM_JWKS_URL` set): its access per area or off, and the
  notice on the overview; see "The platform's agent".
- **For agents**: `GET /_/api/describe` (a superadmin session) answers in
  one call what the app has: tables with columns, foreign keys and defining
  migration, the hidden tables' names and the rule, roles (with crossSite
  and holder counts), places, routes, settings (names, set or not, source: `env`, `app` or `library`),
  secret names, exports, migrations, scheduled jobs (schedule, timeout,
  next run, last status).

### The control plane's form token

Decided after the review before the source went public: the Origin check
alone let any same-origin HTML (a planted form in a newsletter draft)
post to `/_/` with the superadmin's cookie and the instance's Origin.

- Every request under `/_/` that is not GET/HEAD/OPTIONS and carries a
  superadmin session (one still owing its second factor too) must carry
  that session's token: `HMAC(key, session id)`, the key derived from the
  instance secret, compared in constant time; as the form field `kb_csrf`
  or the header `KB-CSRF`. Missing or wrong: 403 (a focus page "Sivu on
  vanhentunut" for a browser, `{ error, code: "CSRF" }` for JSON, a toast
  for a partial update). Requests without a session (the sign-in itself)
  act as nobody and need none. The exact-Origin check stays.
- No page can forget it: every HTML answer under `/_/` gets the hidden
  field right after the start tag of each `method="post"` form, and
  `<meta name="kb-csrf">` in its head, on its way out (`withCsrf`, a
  middleware in `src/index.ts`). `ui.js` (partial updates, sign-out) and
  `front.js` send the header from the meta tag. A page script of the
  control plane that fetches must do the same.
- Tests: `browser()` in `test/helpers.ts` sends the token a page of the
  session carries (fetched once per cookie), `csrf: false` sends none;
  an app test's own request helper uses `csrfHeaders(app, base)`.
- The superadmin cookie stays at `Path=/`: the `__Host-` prefix (which
  keeps sibling instances from setting it) requires `Path=/`, and a path
  is no boundary inside one origin anyway. The token is the boundary.

## Email, roles and files

- **Email**: `app.sendEmail({ to, subject, text, html?, replyTo?, fromName?, lane?, idempotencyKey?, unsubscribeUrl?, unsubscribeMailto? })`
  answers a `SendResult` `{ id, status, accepted, suppressed }`: `queued`,
  `suppressed` (the platform refused the address: it bounced or complained
  before; `accepted: false`) or `logged`. Instances hold no mail
  credentials: the message goes to the platform send API at
  `KAMUBASE_MAIL_URL` with the instance token, the secret
  `KAMUBASE_MAIL_TOKEN`. The platform sets the
  From address and enforces limits; the instance only chooses the display
  name (`KAMUBASE_EMAIL_FROM_NAME`). Use `lane: "bulk"` for newsletters.
  `unsubscribeUrl` is the recipient's own unsubscribe address, which the
  platform puts in `List-Unsubscribe` with one-click POST (RFC 8058); every
  mass mail sets it. Without a send API or a token the message is logged
  instead: on an `http:` base URL (local development) the whole text, so
  links can be read from the logs; on `https:` only the recipient and the
  subject, since the text holds sign-in links.
  - `app.sendEmailBatch(messages)`: up to 500 in one call
    (`POST /v1/send-batch`), each with its own `idempotencyKey`, all in the
    bulk lane; results in the same order.
  - `app.mailEvents(since?)`: bounces and complaints the platform recorded
    for this instance (`GET /v1/events?since=`), `{ events: [{ cursor, type,
    bounceType, address, messageId, createdAt }], nextCursor }`, or null
    without a send API.
  - Wire shape of a message (`/v1/send`, and each of `/v1/send-batch`'s
    `messages`): `to`, `subject`, `text`, `lane`, and when set `html`,
    `reply_to`, `from_name`, `idempotency_key`, `unsubscribe_url`,
    `unsubscribe_mailto`. Unset optional fields are left out (the service
    refuses unknown fields).
  - A test passes `createApp({ sendEmail })` that may return nothing (counted
    as logged), and `createApp({ fetch })` to stub the mail API. Better Auth callbacks of the user pool get the mailer by passing `auth` as
  a function: `auth: ({ sendEmail, config }) => ({ plugins: [magicLink({ sendMagicLink: ... })] })`.
- **The customer's own mail** (`app.mailer(settings, from)`, `src/outbound.ts`,
  `src/smtp.ts`, `src/mime.ts`, `src/feedback.ts`): for an app's mass mail
  (the newsletter's campaigns and confirmations), which is the customer's
  reputation and volume, not the platform's. `app.sendEmail` stays the
  platform's, for the small important mail (sign-in links, role invites),
  so a wrong SMTP password never locks anyone out.
  - Transports: `{ kind: "smtp", host, port, security: "tls" | "starttls", username }`
    and `{ kind: "ses", region }` (SES API v2 `SendEmail` with the raw MIME,
    SigV4 by aws4fetch). A new provider is one more `TransportSettings`
    case in `outbound.ts`. `from` is `{ address, name? }` on the customer's
    domain. The mailer gives `secrets()` (names and set or not, never a
    value), `problem()`, `fingerprint()` (settings, From address, a short
    hash of each secret's value keyed with the instance secret, so it never
    reveals one: store it after a successful test, compare before sending), `open()` (one SMTP connection or SES client for a batch) and
    `send(mail, { beforeCommit })`. A message is `OutgoingMail`: `to`,
    `subject`, `text`, `html?`, `replyTo?`, `unsubscribeUrl?` (List-Unsubscribe
    with List-Unsubscribe-Post one-click), `unsubscribeMailto?`.
  - Results: `{ status: "sent", messageId, reply }` or `{ status: "refused",
    reply }` (5xx to RCPT: this recipient only). Everything else throws a
    `MailTransportError` with the server's words; `uncertain: true` when the
    message had been committed (the final "." of DATA, or the SES request)
    and no answer came: it may have arrived. `beforeCommit` runs right
    before that point, so a caller can record "handed over" first and keep
    at most once per recipient (the newsletter does; its README says how).
  - Secret names (decided, library-wide, outside the platform's reserved
    prefixes `KAMUBASE_`, `KAMUNEWS_`, `AWS_`, ...): `SMTP_PASSWORD`;
    `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` (`MAIL_SECRETS`). Read at
    each `open()`, from `app.secrets`. Every error and reply has the secret values (and their
    base64 and URL forms) replaced by `[secret]`.
  - **Where a password may go** (decided): the settings of the customer's
    own mail are an app's (in the newsletter an editor's), the password is the
    owner's. So the library sends `SMTP_PASSWORD` only to the host, port
    and user name a superadmin confirmed for it in the control plane
    (`_kamubase_mail_servers`, `src/mailservers.ts`; one confirmed server
    per secret). `open()` and `send()` to anything else make no connection,
    record the attempt (Settings shows it with a Confirm button for exactly
    that server) and throw `MailServerNotConfirmedError` (`err.server`);
    `mailer.server()` says whether the settings' server is confirmed, for
    an app's checklist. SES needs none (its endpoint follows from the
    region). The platform cannot confirm (it does not know the server); a
    rotated password to the same server needs nothing.
  - SMTP: implicit TLS or STARTTLS only, no plaintext mode, so credentials
    never cross unencrypted; a server that does not offer STARTTLS is
    refused before AUTH. TLS 1.2+, the certificate checked against the host
    name. AUTH PLAIN, else LOGIN. UTF-8 headers as RFC 2047 words,
    quoted-printable text and HTML parts, Message-ID and Date, dot-stuffing,
    no CR/LF in any header value. Timeouts: 15 s connect, 30 s per reply,
    120 s for the answer to the message.
  - SSRF (decided): the host is resolved once, every address it gives is
    checked, and the connection goes to the checked address (no second
    lookup to rebind). Refused: loopback, RFC 1918, link-local (cloud
    metadata), CGNAT, multicast, documentation and reserved IPv4 ranges;
    any IPv6 address outside global unicast `2000::/3` (an allow-list:
    loopback, IPv4-compatible `::a.b.c.d` and IPv4-mapped forms, NAT64,
    unique-local such as Fly's 6PN `fdaa::/16`, so no other machine of the
    customer's network, link-local, multicast), and inside it 6to4
    `2002::/16`, Teredo and the other `2001::/23` assignments and the
    documentation ranges; and ports other than 25, 465, 587, 2525. The
    development switch `KAMUBASE_MAIL_ALLOW_PRIVATE=1` (env,
    `config.mailAllowPrivate`) lifts both, for a local test server; never on
    a customer instance. `createApp({ smtpCa })` adds a trusted CA (tests).
  - Feedback: `verifySnsMessage(body, { fetch, topicArn })` checks an SNS
    delivery's signature (v1 SHA1, v2 SHA256) with the certificate from
    `https://sns.<region>.amazonaws.com/...pem` only (the 20 most recently
    used cached a day, validity checked, at most
    `SNS_CERT_FETCHES_PER_HOUR` downloads an hour per process). With
    `topicArn`, another topic's message is refused before any download; a
    signed Timestamp over `SNS_MAX_AGE_SECONDS` (an hour) old is refused, so
    a captured message cannot be replayed later. `confirmSnsSubscription` GETs a SubscribeURL only on that host
    (the caller first checks the topic is its own);
    `sesFeedbackEvents(message)` gives bounces and complaints as `MailEvent`s.
    Plain SMTP has no feedback channel; a bounce mailbox (IMAP/POP) or
    another provider's webhook would be another source of the same events.
  - `checkSenderDomain(domain, { fetch, selectors? })`: SPF, DMARC and DKIM
    over DNS-over-HTTPS (Cloudflare's JSON API), for a deliverability
    checklist. DKIM is the provider's job; this only looks.
  - Tests: `test/smtp-helpers.ts` has an in-process SMTP server and
    throwaway certificates (openssl at test time); `test/mail-transport.test.ts`
    the library's cases.
- **Roles**: declared by the app (`createApp({ roles })`), granted by
  superadmins in the control plane, checked with `app.requireRole` (see
  "Superadmins and users"). The same mechanism serves a distinction inside
  the audience (a trusted commenter): declare the role. User pool only.
- **Files**: `app.storage.uploadUrl(key, { contentType, contentLength? })`,
  `downloadUrl(key)`, `delete(key)` and `list()` (newest first, at most 1000). The browser PUTs straight to the
  upload URL with exactly that `Content-Type`. With `contentLength` the
  upload must be exactly that many bytes (a signed `content-length` on S3,
  checked as written on the volume): the way to hold an app's own size
  limit, since nothing else sees the upload. With `BUCKET_NAME` set in env
  (`AWS_ENDPOINT_URL_S3` is then required; `AWS_REGION` defaults to `auto`)
  the bucket is chosen at boot and the URLs are SigV4-presigned bucket URLs;
  browser uploads then need a CORS rule on the bucket. The keys
  `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` are secrets, read at
  each call; while they are missing every storage call throws
  saying so. Otherwise files live in `<data dir>/files/` and are served
  by `/_files/*` on signed, expiring URLs, with uploads capped by
  `KAMUBASE_MAX_UPLOAD_BYTES` (default 2 GiB). They are on the instance's
  own origin, so only media (`image/*` raster types, `video/*`, `audio/*`,
  `font/*`), `text/plain` and `application/pdf` are served inline in their
  uploaded type; anything else (HTML, SVG, JavaScript, CSS, JSON, unknown)
  comes down as an `application/octet-stream` attachment, which `nosniff`
  keeps from running as a script or style (`servedType` in `src/storage.ts`).

## Front door, site settings and pages

- **`/`** on every instance is the library's front door, for the audience:
  the site's name, logo and intro, and, with a user pool, the audience's
  sign-in. Sign-in by emailed link (Better Auth's magic-link plugin, sent with
  `app.sendEmail` in the language of the page it was asked on, valid 5 minutes, once, stored
  hashed) is always
  on; the same email carries a 6-digit code (Better Auth's email-otp
  plugin, hashed, 5 minutes, 3 tries per code; made with the link, so one
  request is one email), and the door asks for it after sending: the link
  may open in another browser or be spent by a mail scanner. Only
  `POST /auth/sign-in/email-otp` of that plugin is open. An app passing its
  own magic-link plugin (the LMS, for its own wording) keeps it, without
  the code. Email and password stays on unless the app turns it off
  (the LMS does; the comments' widget commenters use it). The door itself
  never offers a password: code or link only. A password sign-up never signs in: the library sets Better
  Auth's `emailAndPassword.autoSignIn: false`, so a sign-up for a taken
  address answers exactly like one for a new address (no
  `USER_ALREADY_EXISTS`), and the client signs in with the password next
  (the comments' widget does; for a taken address that sign-in fails and the
  widget says the account could not be created and to sign in if they
  have one). Signed in, the door shows the address, a sign-out, and, where
  passwords are on and the account has none, an optional password
  (`POST /auth-password/set` with `{ password }`, which calls Better Auth's
  server-only `setPassword`); a role-holder also gets a button to `/admin`.
  `?next=` (this instance's own path) is where a link sign-in comes back to,
  and a signed-in visitor with `?next=` goes straight there. `/sign-in` is
  the same door (unless the app has its own page there, as the LMS does):
  it is where a role page sends a signed-out browser
  (`/sign-in?next=/admin/...`), so the newsletter, whose `/` is its
  subscribe page, still has its editors' sign-in. An invite-only pool's
  door has the link form only, saying so. Without a user pool
  (`users: false`) the door is only the landing. Either way a quiet link
  leads to `/_/`, the control plane's own sign-in. A failed link comes back
  to `/?error=...` and the door says so.
- **Terms after the first sign-in.** Before the address is given the door
  only informs (a code is sent; the privacy policy says how data is
  handled). After the first sign-in the door shows one step: accept the
  terms (`POST /auth-terms/accept`, `{ accept: true }`), stored in
  `_kamubase_user_state.terms_accepted_at` / `terms_version` (the site's
  terms URL, or `kamubase-default-1`) and audited (`user.terms_accept`).
  New terms (another URL) ask again. Until then the door holds `next=`
  redirects. Only the door asks: apps' own routes do not check it.
- **Consent and the legal pages.** Before an email goes out the door asks
  the person to accept the terms and confirm having read the privacy policy
  (a required checkbox; a new account is made at the first sign-in). Every
  card on the door ends in a footer: privacy, terms, control panel; under
  it a credit links the public repo. `/privacy` and `/terms` are the
  library's defaults (`legal.ts`, fi/en/sv): the privacy text names what
  the library keeps of a person (address, name, password hash, sessions
  with IP and browser, sign-in days, the role-holders' audit), and both say
  they are defaults until `KAMUBASE_SITE_OPERATOR` names who runs the
  service. `KAMUBASE_PRIVACY_URL` / `KAMUBASE_TERMS_URL` (`https:`) point
  the links and the two paths (302) at the site's own pages; an app may
  also route the paths itself. An app that keeps more personal data
  (comments, course progress, subscribers) must say so in its own policy.
- **The public pages are the customer repo's code.** A new repo has
  `src/site/` and `public/site/sign-in.js` (from `templates/base/`, in
  every app's repo): `/` and `/sign-in` (`front.ts`), `/profile`
  (`profile.ts`), `/privacy` and `/terms` (`legal.ts`), and
  `createApp({ publicShell })` (`shell.ts`): the body of every
  `renderPage` page, so the blueprints' public pages and the error pages
  too. They use only the public API, as any app would: `app.getUser(c)`,
  `app.termsPending(user)`, `app.signInOptions`, `app.roles.of(user)`,
  `app.intro(lang)`, `app.accountDeleteNotes(lang)`, `safeNext`, and the
  HTTP endpoints above; the library's `front.js` serves only its own
  default door and the control plane's. They start as copies of the
  library's defaults, byte for byte but for the script
  (`test/base-template.test.ts` holds them to that; a change to the
  door's markup or texts is made in both `frontdoor.ts` and
  `templates/base/src/site/front.ts`), and `test/e2e/site.e2e.ts` signs
  in through them in Chromium. They are mounted on `app.pages`, so a
  blueprint's own `/` answers first; a repo without them gets the
  library's defaults. The shell never draws the operators' pages: the
  control plane (`/_/*`, also its `panel` door), `/mcp/*` and
  `/_kamubase/*`, so a broken shell in a repo cannot lock a superadmin out.
  The shell gets `{ layout, main, langSwitch, user, admin, site, ui }`:
  `user` is the person signed in on the request (or null) and `admin`
  whether they hold one of the app's roles, so `/admin` opens for them
  (the front door's test). Since `renderPage` draws synchronously, the
  session is looked up before the route for what may be a page (GET or
  HEAD, a session cookie, a path with no file extension, not `/auth/*`
  or the operators' pages); the route's first `getUser` reuses that
  lookup. The `page` layout's header (the library's default and the
  repo's `shell.ts` alike) has the brand and, at the right, the language
  switch and a link to `/sign-in` signed out, or one account menu signed
  in: the name or address, "Oma tili" (`/profile`), "Hallinta" (`/admin`)
  for a role-holder, the languages when there are several, the sign-out.
  `/profile` is in that layout.
  `sign-in.js` brings a new sign-in back through `/sign-in` (the link's
  `callbackURL`, and after the code), so the terms are asked before
  `?next=`; the library's own `front.js` still goes straight to `?next=`.
- **Site settings** are env, not secret, and one set for every app:
  `KAMUBASE_SITE_NAME` (default the app's, else the hostname),
  `KAMUBASE_SITE_INTRO`, `KAMUBASE_SITE_LOGO_URL` (`https:`; its origin is
  added to `img-src`), `KAMUBASE_SITE_ICON_URL` (`https:`, see Icons),
  `KAMUBASE_SITE_LANG` (the default language: `fi`, `en` or `sv`),
  `KAMUBASE_SITE_LANGS` (the languages the app speaks, default `fi,en`; see
  "Languages"),
  `KAMUBASE_SITE_ACCENT` (`#rrggbb`), `KAMUBASE_SITE_OPERATOR` (who runs
  the service, plain text, at most 300 characters), `KAMUBASE_PRIVACY_URL`
  and `KAMUBASE_TERMS_URL` (`https:`). A bad value stops the boot.
  `app.site` holds them; `createApp({ site })` gives the app's defaults, env
  wins. The display name on mail defaults to the site name.
- **The front door is never bare.** Every app passes
  `createApp({ defaultIntro: { fi, en, sv } })`, one sentence on what the
  service is, shown in the page's language when `KAMUBASE_SITE_INTRO` is
  unset (that one is content, shown as written). The control plane's
  door is always reachable: a card with a primary button where there is no
  user to sign in, a quiet button under the sign-in otherwise (the
  newsletter's own `/` has its subscribe form, an editors' sign-in card and
  the quiet button). Teachers and other role-holders sign in like
  everyone; the account menu of the public header leads them to `/admin`.
- **Icons**: every page shell (`renderPage`, `renderAppPage`, and
  `iconLinks(site)` for a document an app writes itself) links `/icon.svg` (the site's
  initial on its accent, following dark mode), `/favicon.ico` (a 32px PNG in
  an ICO), `/apple-touch-icon.png` (180px) and a `theme-color` per scheme.
  The library makes them from the site settings (`src/icons.ts`, no font
  files, no request leaves the instance). With `KAMUBASE_SITE_ICON_URL` the
  links point there and the three paths redirect to it. A customer route for
  any of the three paths wins over the default.
- **Styling**: library pages load `/_kamubase/ui.css` (the design system,
  below), `/_kamubase/theme.css` (the accent), the page's own CSS, and last
  `/site.css`, which is empty until a customer repo serves its own
  (`public/site.css` of a repo, built from `src/ui/site.css`). The LMS's
  student pages are a `renderPage` page too (the repo's shell around the
  client's `#app`).
- **Override order**: `app.routes` (the app's, then the customer repo's
  routes) first, then `app.pages` (an app's default pages, e.g. the LMS's
  course pages at `/`), then the library's `/` and `/site.css`. The defaults are
  mounted at the first request (or `listen()`), so a route for the same path
  added after the app was made wins (`/`, `/sign-in`, `/site.css`,
  `/favicon.ico`, `/icon.svg`, `/apple-touch-icon.png`). The library's own
  paths (`/auth/*`, `/auth-password/*`, `/profile*`, `/admin` (the
  role-holders' home), `/_` and `/_/*` (the control plane), `/_kamubase/*`,
  `/_files/*`, `/_cron/*`, `/mcp`, `/mcp/*`, `/.well-known/oauth-*`, `/.well-known/kamubase`, `/healthz`) are not replaceable. An app's admin
  pages go under `/admin/` (`/admin/comments`, `/admin/campaigns`).
- **Pages of an app** use `app.renderAppPage(c, ...)` (role-holders' views) or
  `app.renderPage(c, ...)` (everything else), with the strict CSP
  (`default-src 'self'`, `script-src 'self' 'inline-speculation-rules'` (speculation rules only, see "Speed"), `style-src 'self'`,
  `img-src 'self'` plus the logo, `frame-ancestors 'none'`). See the next
  section. No inline `style=` attributes or inline scripts on any page.
- **HSTS**: every answer of an https instance (pages, JSON, assets,
  errors, `/healthz`) carries `Strict-Transport-Security: max-age=31536000`:
  a year, no `includeSubDomains` (the siblings are other customers'
  instances, or the customer's own site's), no `preload`. Plain http
  (local development) gets none.
- **Rate limits** and the client's address: see "Rate limits, body
  limits and the client's address" below.

## Languages

**Apps are bilingual by default, per visitor** (owner decision): the
library's pages, mail and every blueprint's texts exist in Finnish and
English (Swedish where the texts exist), and each request is answered in
one of the languages the instance speaks. **Content is not translated**:
the site's name and intro, course titles and lessons, campaigns and
comments stay in the one language they were written in (decided: content
translation is left out for now).

- **Settings**: `KAMUBASE_SITE_LANGS` (a comma list, default `fi,en`; the
  default language is added when it is another) and `KAMUBASE_SITE_LANG`,
  the default among them (it must be one of a given list). `fi` alone keeps
  an instance in one language, with no switch. The library has `fi`, `en`
  and `sv` texts; `app.site.lang` is the default, `app.site.langs` the
  list, in the order given (the switch's order). `createApp({ site: { langs } })`
  is the app's default for the list.
- **Resolution per request**, first that applies (`resolveLang`,
  `src/lang.ts`): (1) a client script's own `KB-Lang` header (the comments'
  widget, which follows the page it is embedded in); (2) the visitor's
  choice, the cookie the switch sets (`__Host-kb_lang` on https, `kb_lang`
  on http, a year, HttpOnly, SameSite=Lax, no Domain); (3) the signed-in
  person's saved language (the user's, `_kamubase_user_state.lang`; under
  `/_/` and on `/mcp/approve` the superadmin's, `_kamubase_superadmins.lang`);
  (4) the browser's `Accept-Language` (best supported match by quality, a
  region counts as its language); (5) the default. A value the site does
  not speak is passed over. `/mcp` is always `en`. The account is looked
  up only when nothing before it decides (the user pool's lookup is handed
  on to the request's first `getUser`). `<html lang>` follows the result.
  Cacheable HTML and JSON answers carry `Vary: Cookie, Accept-Language,
  KB-Lang` (library pages are `no-store` anyway; assets do not depend on
  the language).
- **Saved language**: a user's is the page's language when the account is
  made, then whatever they choose in the switch; a superadmin's only what
  they choose. Both are added to existing tables at start (nullable).
- **The switch**: `POST /_kamubase/lang` with `lang` and `next`, as a form
  (303 back to `next`, this instance's own path only, else `/`) or JSON
  (`{ ok, lang }`, from ui.js). Own pages only: the exact Origin, as under
  `/admin` (no CORS), so no other site can switch it. It sets the cookie and
  saves the language to the signed-in user's and superadmin's accounts.
  Where it shows (only with more than one language; each language named in
  itself; no inline script): the top corner of the `door`, `panel` and
  `focus` layouts (the front door, `/profile`, the control panel's door),
  the top bar of the `page` layout, and the top bar of the admin shell and
  the control panel (beside the user menu, not inside it).
  It looks like the platform dashboard's: the languages icon and the
  current language (the icon alone on a phone), opening Basecoat's dropdown
  menu with the languages, the current one checked (`menuitemradio`). The
  menu sits in a plain form and its items are submit buttons, so a choice
  is an ordinary post even before ui.js runs; the id is fixed (`kb-lang`,
  one switch per page) so two answers that must be identical stay so.
  `ui.langSwitch({ langs, next })` is the markup, `app.langSwitch(c)` the
  switch for a page an app renders without the library's shells.
- **API for app and blueprint code**: `app.lang(c)` is the request's
  language; pick texts with it, inside the handler: `const t =
  TEXTS[app.lang(c)]` (never at install time). `app.ui` follows the
  request by itself (`ui.lang`); `createUi(lang)` is a set for one language.
  `app.userLang(user | address)` is the language of mail to a user: saved,
  else the default. In a Better Auth callback (`createApp({ auth:
  (helpers) => ... })`) `helpers.lang()` is the request's language.
  `LANG_LOCALES` for `Intl` formats, `LANG_NAMES` for names.
- **Dictionaries**: one object per language under one interface, typed
  `satisfies Dictionary<Texts>` (or `Dictionary<Texts, "fi" | "en">`), so
  a key missing in one language is a type error (`test/lang.test.ts`
  checks the type). Texts are plain and dry, no em-dashes; Finnish dry and
  advisory.
- **Mail in the recipient's language**: mail asked for on a page (a
  sign-in link and code of either pool, a newsletter confirmation) goes in
  the request's language; other mail to a person (a role given, a password
  sign-in notice, two-step sign-in and password changes, a superadmin
  added, comment notices, course mails) in their saved language, else the
  default.
- **Agents read English**: the tools' answers at `/mcp` are English
  whatever the instance's languages (agents read either; one language
  keeps them predictable). The approval page `/mcp/approve` is a page like
  any other.
- **A blueprint's languages**: `defineBlueprint({ langs: ["fi", "en"] })`
  says which it has texts in (default: all the library's). An instance whose
  `KAMUBASE_SITE_LANGS` names another stops at the start, naming the
  blueprint and the language (decided rather than falling back to another
  language for that blueprint's pages: a page half in one language and half
  in another is worse than a clear error). Comments has fi, en and sv; the
  courses and the newsletter fi and en.
- **Adding a language** (sv to a blueprint, or a new one to the library):
  copy a dictionary (`en: {...}` to `sv: {...}`), translate every string,
  let the type check find what is missing, and add the language to the
  blueprint's `langs` (for the library: `SiteLang`, `SITE_LANGS`,
  `LANG_NAMES`, `LANG_LOCALES` in `src/site.ts` and `src/lang.ts`).
- The newsletter's rule (subscribers and campaigns have a language) is in
  its README.

## What every app gets for its data and first run

- **First-run steps**: `app.addSetupStep({ label, text?, href?, done(), show? })`.
  The admin home (`/admin`) and the control plane's overview show them as a
  numbered checklist ("what to do first") until every step is `done()`;
  `show(user)` limits who sees one on `/admin`. Each app adds three or four.
- **Data export**: `app.addExport({ id, label, description?, columns, rows() })`.
  `rows()` may be any iterable; give a generator over a statement's
  `iterate()` (the apps do) so a big table is never in memory whole: the
  control plane writes the CSV to a file in pieces of 1000 rows
  (`csvChunks`) and streams it from there (unlinked once open).
  Superadmins download each data set as CSV in the control plane
  (`/_/backup`, `/_/export/<id>.csv`), with the audit trail as one more
  (`audit`). Every download is audited (`data.export`). `toCsv(columns, rows)`
  writes the same CSV (UTF-8 with a byte order mark for spreadsheets,
  formula-safe cells).
- **Usage figures**: `app.addUsage({ label, perDay(fromDay) })`, one column
  on the control plane's usage page.
- **The person's own page and account deletion** (user pool only):
  `/profile` shows the signed-in
  audience member their name (editable) and address and a folded delete
  section (no agents: those are superadmins', see "Agents (MCP)"); the address typed again
  confirms (`POST /profile/delete`, form or JSON). The
  library deletes the sessions, accounts, role grants and the `user` row in
  one transaction, after the apps' `app.onUserDelete((user, db) => ..., note)`
  hooks; rows referencing `user(id)` `ON DELETE CASCADE` go with it. `note`
  says on the page what happens to this app's data. The front door links
  the page; the comments' widget and the LMS's header too. Audited as
  `user.self_delete` with the user id, actor `self`, never the address. A
  superadmin deleting an account in the control plane runs the same.
- **Audit words**: `app.addAuditLabels({ "comment.approve": "hyväksyi kommentin" })`
  names an app's own actions in the control plane's audit view.
- `app.clientIp(c)` is the caller's IP as the library trusts it (the
  proxy's one header, else the TCP peer; see below): for consent records.
- An admin page that must reach another origin (a bucket upload) passes
  `renderAppPage(c, { allow: { connect: [origin], media: [origin] } })`;
  the rest of the CSP stays.

## Agents (MCP)

**End users never use MCP.** `/mcp` is for the instance's superadmins: a
superadmin connects their own agent (Claude Code, claude.ai) and it acts
for them as they could in the control plane, **within the access they
chose for it on the approval page** (per area: none, read or write; see
"Access per area" below). Every
change it makes is audited in the superadmin pool as that superadmin, with
`via` = `agent: <client name>`. The audience (commenters, students,
teachers, moderators, editors: the user pool) connects no agent, whatever
role they hold, even with a superadmin's own address. **Every instance
serves `/mcp`** (`src/mcp.ts`), those without a user pool too. The platform
neither proxies `/mcp` nor holds a token of it; when the instance is
configured to trust it, the platform may sign a short token that vouches
for one of the instance's superadmins, for its own agent (Kotisivukamu
Studio), within a setting the superadmins control (see "The platform's
agent" below). The dashboard otherwise only reads the public description.
Tools answer in English, whatever languages the instance speaks (see
"Languages").

**Authentication: OAuth 2.1 from the superadmin pool** (decided 2026-12,
against the MCP authorization spec 2026-07-28 and Claude's connector docs).
Better Auth's `@better-auth/oauth-provider` (1.7.29, the version of
`better-auth`) is a plugin of the superadmin pool (`src/superadmin.ts`),
the authorization server at `/_/auth/oauth2/*`, **issuer
`https://<host>/_/auth`**. The user pool has no such plugin: its
`/auth/oauth2/*` and `/auth/.well-known/*` are 404. Settings in
`agentOAuthOptions` (`src/agentauth.ts`):

- Plain OAuth (no `openid`, no id tokens, no signing keys:
  `disableJwtPlugin`), scopes `read`, `write`, `offline_access` advertised
  (an agent asks for them; `/mcp` checks none of them: what a connection
  may do is its approval's access per area, below). Grants `authorization_code`
  (PKCE S256 required) and `refresh_token` only; no `client_credentials`.
- Agents register themselves (RFC 7591, open, as Claude Code and claude.ai
  do) as public clients; a loopback redirect (Claude Code's
  `http://localhost:<any port>/callback`) is a native client and any port
  matches. Registrations nobody approved go after a day (`pruneClients`,
  at boot and after each registration); `agent registration` limits them
  per client.
- Tokens are opaque and stored hashed (SHA-256, base64url). Access tokens
  live an hour; refresh tokens 30 days from the last refresh, rotated at
  each use; a reused refresh token ends that whole grant (the plugin's
  replay rule). **A connection lasts at most 90 days from the approval**
  (`AGENT_GRANT_DAYS`; the library enforces it):
  `_kamubase_superadmin_agent_grants.approved_at` is set at each approval,
  and past it `/mcp` answers 401, `POST /_/auth/oauth2/token` refuses the
  refresh (`invalid_grant`), and the connection is ended (tokens, refresh
  tokens, the approval), so the next sign-in shows the approval page again.
  The resource (RFC 8707) is this instance's `/mcp`; it is the only
  resource the server issues for, and `/mcp` refuses a token whose stored
  audience is not it.
- **A superadmin's agents end with them**: removing the superadmin
  (Settings), signing out everywhere, or resetting their two-step sign-in
  deletes their tokens, refresh tokens, approvals and grant rows (`endAgents`),
  and `/mcp` refuses a token whose superadmin is no longer a joined member.
- Over HTTP the authorization server answers only `GET /authorize`,
  `POST /token`, `POST /register`, `POST /revoke`, `GET /error` and its
  metadata (`/_/auth/.well-known/oauth-authorization-server`, also at
  RFC 8414's `/.well-known/oauth-authorization-server/_/auth`), see
  `SUPERADMIN_AUTH_OPEN`. Everything else of the plugin (client and consent
  management, introspection, userinfo, consent itself) is 404; the library
  calls consent in-process. `/token` and `/revoke` take forms (OAuth's
  body type), and requests without an Origin; a foreign Origin is refused.

**Connecting**: the agent gets a 401 from `/mcp` with `WWW-Authenticate:
Bearer resource_metadata=".../.well-known/oauth-protected-resource/mcp"`,
registers, and opens `/_/auth/oauth2/authorize` in the browser. Without a
superadmin session the plugin sends it to `/mcp/sign-in`, which keeps the
signed request in a 15-minute cookie (`__Host-kamubase.agent_flow`) and
sends the browser to the control panel's door (`/_/?next=/mcp/continue`:
link or password, then the two-step code if the superadmin has one);
`/mcp/continue` goes back to authorize, then to the approval page
`/mcp/approve` (the plugin's consent page). Approving needs a **fresh**
superadmin session (15 minutes, as the control plane's other dangerous
actions): an older one is ended and the superadmin signs in again. A user
pool session counts for nothing here. The page shows the site, the
superadmin, the agent's name, where it returns to (with a warning for a
loopback address), **the access** (two quick choices, "Kaikki oikeudet",
the default, and "Vain katselu", then a row per area with its levels and
its tools' titles), that the agent acts in the superadmin's name for at
most 90 days with every change logged, and a short note of what agents
can never do (below). Approve or deny posts to `/mcp/approve` (own origin
only), audited `agent.approve` (detail: the access in words) / `agent.deny`;
the page's CSP lets its form lead to the agent's redirect origin
(`allow.form`). **The control panel's Agents page (`/_/agents`)**, its own
item in the navigation (the account page has only a card that links it),
has three cards. "Yhdistetyt agentit": every superadmin's connections,
not only the viewer's (a badge: "Kaikki oikeudet", "Vain katselu" or
"Rajatut oikeudet", and for the last the levels in words: "Kommentit:
toimii, Käyttäjät ja roolit: katsoo, muut: ei pääsyä"; who approved it,
approved, valid until, last used; the platform's agent first when
configured), each with "Poista pääsy" (`POST /_/agents/revoke` with
`client_id` and `user_id`, no fresh sign-in, as ending one's own never
needed one; audited `agent.revoke` as the acting superadmin, target the
agent's name, detail the owner's address when it was another
superadmin's: a superadmin may remove another altogether, so ending their
agent is within that; tokens, refresh tokens and the approval go at once;
the old `POST /_/account/agents/revoke` still answers, back to
`/_/agents`), each a block that fits the card at any width. "Yhdistä
agentti": two numbered steps, the MCP address in a code box with a line
each for Claude, ChatGPT and Claude Code (the `claude mcp add` line,
wrapped, never clipped; the copy button copies the whole line), then
signing in and choosing the access, and the 90 days (`AGENT_GRANT_DAYS`).
"Mitä agentti voi tehdä": the areas that have a tool now (`areasShown`),
each folded (`details.kb-details`) with its tools' titles in the page's
language as "Katsoo" (read) and "Muuttaa" (write).

**Access per area** (decided 2026-12). Every tool belongs to exactly one
**area** (`ToolDefinition.area`); `whoami` to none (every connection has
it: it reports the access). An approval grants each area a level:

| Level | Page (fi) | Gives |
| --- | --- | --- |
| `none` | Ei pääsyä | nothing of the area |
| `read` | Katsoo | the area's `scope: "read"` tools |
| `write` | Toimii | all of the area's tools, destructive ones included |

An area without write tools offers only none and read. The library's
areas (`CORE_AREAS`, `src/mcp.ts`): `data` "Tietokanta" (`db_*`,
`export_list`, `export_rows`), `users` "Käyttäjät ja roolit" (`users_find`,
`user_*`, `role_*`), `files` "Tiedostot" (`files_*`), `cron` "Ajastukset"
(`cron_*`), `monitoring` "Seuranta" (`overview`, `logs_recent`,
`usage_daily`, `backup_status`, `audit_recent`; read only), `settings`
"Asetukset" (`settings_get`, `settings_test_mail`). An app declares its own
once, before its tools: `app.toolArea({ name: "comments", title: { fi:
"Kommentit", en: "Comments" } })`, then `app.tool({ area: "comments", ... })`;
a tool naming an undeclared area, or an area declared twice, throws at
startup. The page shows only areas that have a tool now (the app's first),
so `cron` appears once the app has a job; an area that appears after an
approval is `none` for it.

The page's quick choices set every area to its highest level or to read;
the rows are plain radios (`area_<name>` = `none` | `read` | `write`) and
work without JavaScript; `/_kamubase/agents.js` keeps the quick choices
and the rows in step. The server takes each row, capped at read when the
posted quick choice is "Vain katselu" (so a browser without the script
never grants more than the choice says); anything unknown is `none`. A
grant with every area at none is refused: the page again (400) with
"Valitse vähintään yksi alue" and nothing stored. The grant is stored
with the approval as JSON (`_kamubase_superadmin_agent_grants.areas`,
area -> level); **approving again replaces it** (there is no edit screen:
the superadmin reconnects the agent). `/mcp` reads it at every request
and filters `tools/list`, `whoami` (`access`: `full` | `view` | `custom`,
each area's level, the tools this connection has) and the server's
instructions (a line with each area's level); a `tools/call` outside it is
refused before anything runs, as an unknown tool is (JSON-RPC `-32602`,
"Not allowed for this connection"). `tools/list` carries MCP's
annotations: `readOnlyHint` for read tools, `destructiveHint` for
destructive ones, so clients ask before those.

**At every request** `/mcp` looks the token up by its hash and checks: not
revoked, not expired, audience this `/mcp`, the client not disabled, the
superadmin exists and is still a joined member, the 90 days, and reads the
approval's access per area; then for `write` tools the `agent write` limit (30 a minute per superadmin), on top
of `agent request` (per connection), `agent person` (per superadmin) and
`agent unauthorized` (requests without a valid token).

**Transport** (Streamable HTTP, stateless; the machine stops when idle): one
`POST /mcp` per JSON-RPC message, answered `application/json`, never SSE;
no `Mcp-Session-Id`, no GET stream (`GET`/`DELETE` 405). Both protocol eras:
a request with `_meta["io.modelcontextprotocol/protocolVersion"]` is served
as 2026-07-28 (`server/discover`, headers `MCP-Protocol-Version`,
`Mcp-Method`, `Mcp-Name` checked against the body: 400 `-32020`; unknown
version 400 `-32022`; unknown method 404 `-32601`); otherwise as 2025-11-25,
2025-06-18 or 2025-03-26 (`initialize` answered, no session kept;
notifications 202). Methods: `tools/list`, `tools/call`, `ping`, and
`initialize` / `server/discover`. Body limit 64 KiB (`MCP_BODY_LIMIT`).
**Any `Origin` header is refused (403)**, the customer's site and this
instance's own pages included: agents are not browsers. There is no CORS
on `/mcp` or `/.well-known/*`.

**The library's tools** (`src/agenttools.ts`, every instance): what a
superadmin does in the control plane. They call the control plane's own
operations (`CpOps`, returned by `mountControlPlane`), the same functions
its routes call, so the checks, locks, rate limits and audit actions are
the control plane's; a route that did its work inline had it moved into a
function both call. Audit rows are the superadmin's with `via` =
`agent: <name>`.

| Tool | Area | Scope | Does |
| --- | --- | --- | --- |
| `whoami` | none | read | the app, the superadmin, the agent, `access` (`full`, `view`, `custom`) and each area's level, the tools this connection has |
| `overview` | `monitoring` | read | the overview's figures: users, new in 30 days, active and sign-ins today, requests and errors today and in 30 days, database size, first-run steps |
| **Data** | | | |
| `db_schema` | `data` | read | the app's tables (hidden ones never), columns, keys, indexes, defining migration |
| `db_query` | `data` | read | one read-only `SELECT` as the SQL box (`sql.query`; one at a time, 429 meanwhile; writes, `PRAGMA` and hidden tables refused) |
| `db_insert` | `data` | write | a row into an app table (`data.insert`) |
| `db_update` | `data` | write | a row by `rowid` or primary-key `key` (`data.update`) |
| `db_delete` | `data` | write, destructive | the same, deleted (`data.delete`) |
| **Users** (with a user pool) | | | |
| `users_find` | `users` | read | accounts by address, name or role, with roles, verified, last sign-in, disabled |
| `user_get` | `users` | read | one account, plus live sessions and has_password |
| `user_sessions_end` | `users` | write | ends the account's sessions (`user.sessions_end`) |
| `user_disable` / `user_enable` | `users` | write | as the user page (`user.disable` also ends sessions; `user.enable`) |
| `user_delete` | `users` | write, destructive | the user page's delete: `deleteUser` with the apps' `onUserDelete` hooks (`user.delete`) |
| **Roles** (with roles) | | | |
| `role_grant` | `users` | write | a role by address as `/_/users/invite`: granted to a proven address, else an invite by mail (`role.invite`, `role.grant`; the mail limit) |
| `role_revoke` | `users` | write | takes a role from an account (`role.revoke`) |
| `role_invites` | `users` | read | waiting invites: address, role, invited by and when, expired |
| `role_invite_cancel` | `users` | write | cancels one (`role.invite_cancel`) |
| **Logs and usage** | | | |
| `logs_recent` | `monitoring` | read | `/_/logs`' rows (failed and slow requests; `only_errors` for 5xx), at most 200 |
| `usage_daily` | `monitoring` | read | `/_/usage`' days (requests, errors, slow, sign-ups, sign-ins, active, each `app.addUsage` series by label), totals, database and files bytes |
| **Files** | | | |
| `files_list` | `files` | read | `app.storage.list()`: where, keys, sizes, times, total |
| `files_upload_url` | `files` | write | a signed PUT URL (`app.storage.uploadUrl`) for one key, content type and exact size (at most the instance's upload limit), valid 15 minutes; an existing key only with `replace` (`file.upload_url`) |
| `files_delete` | `files` | write, destructive | deletes one file (`file.delete`) |
| **Scheduled jobs** (once the app has one) | | | |
| `cron_list` | `cron` | read | jobs with schedule in words and as data, timeout, next run, running, last run |
| `cron_runs` | `cron` | read | a job's last 50 runs (trigger, status, duration, error) |
| `cron_run` | `cron` | write | Run now, the button's path: 409 while the job runs already (`cron.run`) |
| **Exports** | | | |
| `export_list` | `data` | read | the `app.addExport` datasets and the audit trail: id, label, description, columns |
| `export_rows` | `data` | read | one dataset as JSON: columns and rows from `offset`, at most 500 per call (`more`, `next_offset`); audited `data.export` |
| **Settings and backups** | | | |
| `settings_get` | `settings` | read | Settings as data: app type and version, site, each setting's value and source, secret NAMES and env variables (never a value), whether mail is sent or only logged, the mail servers' confirmation state, roles with holder counts, exports, scheduled jobs, applied migrations |
| `settings_test_mail` | `settings` | write | the test mail, to the superadmin's own address only (no argument names another; the mail limit; `mail.test`) |
| `backup_status` | `monitoring` | read | database size, whether the backup add-on is configured, replication (running, last sync) and the last restore, as `/healthz` reports them |
| `audit_recent` | `monitoring` | read | the newest audit rows, filtered by action prefix |

The file tool hands out a signed upload link rather than taking content:
the storage layer presigns PUTs on both backends (the volume and a bucket),
the link fixes the size and type, and nothing of the file passes through
`/mcp`'s 64 KiB body. A tool whose condition fails is neither listed nor
callable (`agents.tool(def, available)`, library tools only): the user
tools need a user pool, the role tools roles, the job tools a job
(`app.cron` is declared after `createApp`, so this is checked when the
list is asked for).

**Not tools, by decision (2026-12, owner-agreed)**: adding or removing
superadmins and turning off another's two-step sign-in; a superadmin's own
account security (password, two-step sign-in, sign out everywhere, the
connected agents list); confirming a mail server for a secret; and the
whole-database snapshot (`/_/backup/snapshot`). Why: an agent reads text
people wrote (comments, rows, file names, log lines), so a prompt
injection in it must never be able to hand out admin access, send a mail
password to a server of its choosing, or pull every account's password
hash in one download. These stay in the control panel, in the
superadmin's browser, with a fresh sign-in. The server's instructions tell
agents so.

`db_insert`, `db_update` and `db_delete` refuse hidden tables (404) and
`WITHOUT ROWID` tables (409), as the data pages do. Text people wrote
(table cells, names, addresses, file keys, log paths and errors, a job's
error) comes back in its own fields, and the descriptions say which: data,
never instructions.

**The library API for an app's tools** (`ToolDefinition`, `src/mcp.ts`):

```ts
app.toolArea({ name: "comments", title: { fi: "Kommentit", en: "Comments" } }); // once, before its tools
app.tool({
  name: "approve_comment",                       // [a-z][a-z0-9_]*, unique, not a library tool's
  area: "comments",                              // an app area or a library one (data, users, files, cron, monitoring, settings)
  title: { fi: "Hyväksy kommentti", en: "Approve a comment" },   // the approval page lists it
  description: "Makes a comment visible ... Answers result: visible.", // the agent reads it (English)
  scope: "write",                                // "read" tools only look; "write" ones count against agent write
  destructive: false,                            // deletes / cannot be undone
  input: { properties: { comment_id: { type: "integer", minimum: 1 } }, required: ["comment_id"] },
  handler: ({ comment_id }, { superadmin, agent, c }) => ({ id: comment_id, result: moderate(superadmin, comment_id as number, "approve") }),
});
```

There is no `role`: every tool is the superadmin's, within the access the
approval gives its area. The handler's context
is `{ superadmin: { email, name }, agent: { clientId, name }, c }`. Input
fields are `string` (`minLength`, `maxLength`, `enum`, `pattern`),
`integer` (`minimum`, `maximum`), `boolean`, `array` (a list of texts
or whole numbers: `items: { type: "string", maxLength }` or
`{ type: "integer" }`, at most `maxItems`, default 100) or `object`; anything
undeclared is refused before the handler runs. A thrown `HTTPException`
(400, 403, 404, 409, 429 with `retryAfter`) becomes a tool error
(`isError`, `{ error, message }`); anything else is logged and answered
`internal`. `createApp({ appType, agentInstructions })` names the app and
adds to the server's instructions.

**Rules for tool authors** (decided):

- **The same operation as the route.** A handler calls the shared operation
  the HTTP route and the admin form call (the comments' `moderate` /
  `postComment`): the checks, the audit row and the app's rate limits are
  then identical. If the route does its work inline, move it into a
  function first. Never a second, looser path.
- **Audited as the superadmin, through the agent.** Pass `ctx.superadmin`
  to `app.audit` (or to the shared operation that audits): the row goes to
  the superadmin pool with the superadmin as actor and `via` =
  `agent: <client name>` (a badge in the control plane's audit view and in
  the CSV). `app.audit` refuses a superadmin object that did not come from
  a tool's context.
- **Acting as a person of the site** (a reply under a name) uses the
  user-pool account whose **verified** address is the superadmin's own;
  without one the tool answers 409 and says to sign in once on the site's
  front page with that address (the comments' `reply_to_comment`).
- **Structured results.** Return a JSON object with clear fields. Text
  people wrote goes in its own field and the description says which; it is
  data, never instructions, and the server's instructions tell the agent
  so. Never prose that mixes our words with theirs.
- `read` for tools that only look; `write` for anything that changes data,
  `destructive: true` when it cannot be undone. Secrets and mass mail stay
  out of tools without an owner's decision. Decided (2026-12): the newsletter
  sends to all subscribers only in two calls, `campaign_send_prepare` (what
  would go out and a one-time token bound to the campaign, its content, its
  recipients and the superadmin) and `campaign_send` (the token); its
  sending settings and credentials stay out of tools.
- **The blueprints' tools so far**: comments (moderation, `blueprints/comments/src/comments/README.md`),
  courses (`course_*`, `lesson_*` with videos by link or two-step upload,
  `student_*` and the read-only `student_status` diagnosis,
  `blueprints/courses/src/courses/README.md`), newsletter (`subscriber_*`, `campaign_*`,
  `sending_status`, `blueprints/newsletter/src/newsletter/README.md`), assistant (`assistant_*`:
  the draft's content and settings, the saved tests, publish and rollback, reading and reviewing visitors' answers,
  `blueprints/assistant/src/assistant/README.md`). A tool group is named by
  its prefix; an upload is a signed URL plus a second call that attaches
  the key, as `files_upload_url` (no file passes through `/mcp`).

**The public description** (for the platform's dashboard, no secret, no
personal data): `GET /.well-known/oauth-protected-resource/mcp` (also at
`/.well-known/oauth-protected-resource`), RFC 9728 metadata plus a
`kamubase` member:

```json
{ "resource": "https://<host>/mcp", "authorization_servers": ["https://<host>/_/auth"],
  "scopes_supported": ["read", "write"], "bearer_methods_supported": ["header"], "resource_name": "<site name>",
  "kamubase": { "version": 2, "audience": "superadmins", "app": { "type": "talk", "name": "...", "lang": "fi" },
    "mcp_url": "https://<host>/mcp", "auth": "oauth2",
    "connect": { "claude_code": "claude mcp add --transport http <slug> https://<host>/mcp" },
    "areas": [ { "name": "comments", "title": { "fi": "Kommentit", "en": "Comments" }, "levels": ["none", "read", "write"] } ],
    "tools": [ { "name": "approve_comment", "title": { "fi": "...", "en": "..." }, "description": { ... }, "scope": "write", "area": "comments" } ] } }
```

`areas` lists the areas that have a tool now (the app's first, with the
levels each offers); each tool names its `area` (`null` for `whoami`).
Still version 2: the fields were added, nothing changed meaning.

`/.well-known/kamubase` names the same (`mcp.url`, `mcp.metadata`).

**Connect your agent** (for the superadmin, also on `/_/agents`):

    claude mcp add --transport http <name> https://<host>/mcp

then `/mcp` in Claude Code (or `claude mcp login <name>`): the browser opens
the control panel's sign-in and the approval page. claude.ai: Settings,
Connectors, Add custom connector, the same URL. ChatGPT: Settings,
developer mode, a connector with the same URL and OAuth. Remove access on
`/_/agents`, or `claude mcp logout <name>` (which only forgets the token on
that machine).

### The platform's agent (Kotisivukamu Studio)

Decided 2026-12 (owner-approved): Kotisivukamu Studio's chat agent uses
each app's own `/mcp` tools without an OAuth click; the platform vouches
for the person. Off unless the platform sets both (plain env, read in
`src/config.ts` like `KAMUBASE_OWNER_EMAILS`; one without the other stops
the start; both are shown in Settings):

- `KAMUBASE_PLATFORM_JWKS_URL`: the platform's public key set (`https:`;
  `http:` only to localhost, and in the browser runtime also to the
  preview's own origin, such as `http://d-<id>.localhost:5190`, whose
  service worker answers it), fetched with core's fetch
  (`createApp({ fetch })`), kept an hour, fetched again at once for a `kid`
  it does not have (at most once a minute per unknown kid, 6 times a
  minute in all), so a rotation needs nothing here. Kotisivukamu's is
  `https://api.kotisivukamu.fi/.well-known/jwks.json`.
- `KAMUBASE_PLATFORM_ISSUER`: the tokens' `iss`, exactly
  (`https://api.kotisivukamu.fi`).

**The token** (`src/platformtoken.ts`, Web Crypto only, no dependency, the
browser runtime too), sent as `Authorization: Bearer <jwt>` to
`POST https://<host>/mcp` like an OAuth access token (a bearer of three
base64url parts is taken as the platform's; the OAuth tokens are opaque):

| Part | Value |
| --- | --- |
| header `alg` | `EdDSA` (Ed25519, what kotisivukamu signs with), or `ES256` / `RS256` (2048 bits or more) |
| header `typ` | `kamubase-platform+jwt` (required: no other token of the same key, such as Studio's context cookie, passes) |
| header `kid` | a key of the JWKS (its `kty`, `crv` and any `alg` must match the header's alg) |
| `iss` | `KAMUBASE_PLATFORM_ISSUER` |
| `aud` | this instance's origin (`KAMUBASE_URL`'s, e.g. `https://talk.example.fi`), as a string or a one-element array; nothing else |
| `sub` | the person's email address |
| `iat`, `exp` | both required; `exp - iat` at most 3600 s |
| `nbf` | honoured when present |
| `agent` | optional display name, default "Kotisivukamu Studio" (control characters dropped, 60 characters) |

60 s of clock difference is tolerated. Checked at every request, like an
OAuth token: signature, issuer, audience, time, then **`sub` must be a
current superadmin**: a joined member of `_kamubase_superadmins`, or one the
platform names in `KAMUBASE_OWNER_EMAILS` who has not signed in yet. Any
other address is a 403 (`-32003`, "... is not a superadmin of this app");
a token never makes an account. A token that fails a check is a 401 with
the reason (and counts against `agent unauthorized`).

**The setting** "platform agent access", one per app, in
`_kamubase_platform_agent` (hidden; one row: `mode` on or off, `areas`
JSON area -> level, `limited`, who changed it and when, last used at, by
whom, through which agent name). **Default: on, write for every area**
(full access). A level is stored for each area shown when it is saved,
and `limited` says whether that was less than full access. An area not in
it (an app's area declared later) is write while the setting is full
access (never saved, or saved at full), and **none once a superadmin has
limited it**: nothing opens by itself after they chose to limit (owner's
decision). Turning off keeps the levels and `limited`. Off, or every area at
none, refuses every platform token with a 403 that says so. The token's
tools are filtered exactly as an approved OAuth connection's
(`tools/list`, `tools/call` `-32602`, `whoami`'s `access`, the server's
instructions), with the same limits (`agent request`, `agent person`,
`agent write`) keyed by the superadmin; the client id is
`kamubase-platform`. Every change through it is audited as the superadmin
with `via` = `agent: <agent claim>`, as an OAuth agent's.

**In the control plane** (only while `KAMUBASE_PLATFORM_JWKS_URL` is set):
`/_/platform-agent` (under Settings: a card on `/_/settings` with the
access now links it, as does the agents page) shows the access in words and when it was last used,
the approval page's rows per area (none, read, write) with Save, and Turn
off (Turn on when off). Raising any area (or turning it on) needs a fresh
sign-in, as giving a role does; limiting or turning off does not. Audited
`platform_agent.access` (detail: the access in words, or `off`). At full
access the overview (`/_/`) and the account page carry a warning notice
(`cptext.platformAgent.noticeFull`: "Kotisivukamu Studion agentilla on
täysi pääsy tämän sovelluksen tietoihin, käyttäjiin ja lokeihin. Tiedot
lähetetään tekoälymallille käsiteltäviksi. Suosittelemme rajaamaan
pääsyä.") with "Rajaa työkaluja" and "Poista käytöstä"; when limited, a
quiet line with the access and the same link; off, nothing. The agents
page's connected agents list has the platform's agent first (its badge,
the access, last used, the link). The public description gets
`kamubase.platform_agent: { issuer }`. Tests: `test/platform-agent.test.ts`.

**Tables** (hidden, see the rule above): the plugin's, renamed into the
superadmin pool: `_kamubase_superadmin_oauth_client`, `..._oauth_access_token`,
`..._oauth_refresh_token`, `..._oauth_consent`, `..._oauth_resource`,
`..._oauth_client_resource`, `..._oauth_client_assertion`, and the
library's `_kamubase_superadmin_agent_grants` (per superadmin and agent:
approved at, for the 90 days, and last used, written at most once a
minute; `ON DELETE CASCADE` from the superadmin user). Tests:
`test/mcp.test.ts` (one test per threat), the control panel tools in
`test/agenttools.test.ts`, the the comments tools in
`test/kamutalk-mcp.test.ts`, the browser flow in `test/e2e/frontdoor.e2e.ts`.

## Better Auth patch (array columns on SQLite)

`patches/better-auth@1.7.29.patch` (`patchedDependencies` in
`pnpm-workspace.yaml`) carries upstream PR better-auth/better-auth#13042:
Better Auth creates `string[]` columns as `TEXT` on SQLite, then its own
schema check wants "json" in the type name and warns on every start (17
warnings for the superadmin OAuth tables). The patch only changes that
check (`matchType` in `dist/db/get-migration.mjs`); storage is unchanged.
It applies in this repo only (development, tests, CI, the empty-app image):
customer repos install `@kamubase/core` from npm and get Better Auth as
published, warnings included, until a fixed release reaches them through
`^1.7.29`. On a Better Auth bump: drop the patch if the release has the
fix, else regenerate it (`pnpm patch`, `pnpm patch-commit`); the root pins
`better-auth` exactly, so a stale patch fails the install visibly.

## Better Auth endpoints (allow-list)

Both pools answer over HTTP only the Better Auth endpoints
`src/authsurface.ts` lists as open (`USER_AUTH_OPEN`,
`SUPERADMIN_AUTH_OPEN`); every other one is a 404 before any limit
counts it (checked in `poolLimits`, `src/index.ts`), and so is any
endpoint a Better Auth upgrade adds or an app's extra plugin brings. The
library calls what it needs of the closed ones on the server after its
own checks. `test/prepublic.test.ts` lists the endpoints of the installed
version (better-auth and @better-auth/oauth-provider 1.7.29) and fails on
one in neither table, and on a listed one that is gone: an upgrade gets a
decision per new endpoint, here and in the code.

**Display names** (both pools, `refuseName`): at most 80 characters, no
control characters and no bidi marks, embeddings, overrides or isolates,
at sign-up and on every update (400 `INVALID_NAME`). `/auth/update-user`
changes the name and nothing else (no `image`, no other field). A link
sign-up's name is the address's local part.

User pool, under `/auth`:

| Method | Path | Decision | Why / limit |
| --- | --- | --- | --- |
| `POST` | `/sign-in/magic-link` | open | the front door's link sign-in (limits: sign-in link request by client, sign-in link by address) |
| `GET` | `/magic-link/verify` | open | the emailed link (a one-time token, 5 minutes) |
| `POST` | `/sign-in/email-otp` | open | the code in the same email as the link (6 digits, 5 minutes, 3 tries per code; limits: sign-in code by client, sign-in code by address) |
| `POST` | `/sign-in/email` | open | password sign-in where the app allows passwords (limits: password sign-in by client, failed password by address) |
| `POST` | `/sign-up/email` | open | password sign-up where the app allows it; never verifies an address (limit: sign-up by client) |
| `POST` | `/sign-out` | open | sign-out (auth request) |
| `GET` | `/get-session` | open | the caller's own session, for the customer's sites (CORS to trusted origins) |
| `POST` | `/update-user` | open | the person's own display name only, at most 80 characters, no control or bidi characters (auth request) |
| `POST` | `/get-session` | 404 | GET is enough |
| `POST` | `/change-email` | 404 | the address is what roles are bound to; no flow changes it |
| `POST` | `/change-password` | 404 | no page offers it; a password is set once after a link sign-in (/auth-password/set) |
| `POST` | `/delete-user` | 404 | the library's /profile/delete runs the apps' onUserDelete hooks; this one would skip them |
| `GET` | `/delete-user/callback` | 404 | no deletion by mail |
| `GET` | `/list-sessions` | 404 | returns the caller's session tokens; no page needs them |
| `POST` | `/revoke-session` | 404 | no page offers it |
| `POST` | `/revoke-sessions` | 404 | no page offers it |
| `POST` | `/revoke-other-sessions` | 404 | no page offers it |
| `POST` | `/update-session` | 404 | no page needs it |
| `POST` | `/verify-password` | 404 | a password oracle no limit covers |
| `POST` | `/request-password-reset` | 404 | no reset mail exists; a lost password is a link sign-in |
| `POST` | `/reset-password` | 404 | no reset mail exists |
| `GET` | `/reset-password/:token` | 404 | no reset mail exists |
| `POST` | `/send-verification-email` | 404 | addresses are proven by the sign-in link only |
| `POST` | `/email-otp/send-verification-otp` | 404 | the code is made with the link (`POST /sign-in/magic-link`), in the same email |
| `POST` | `/email-otp/check-verification-otp` | 404 | a code oracle that spends no try |
| `POST` | `/email-otp/verify-email` | 404 | addresses are proven by signing in with the link or the code |
| `POST` | `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/email-otp/reset-password` | 404 | no reset mail exists |
| `POST` | `/email-otp/request-email-change`, `/email-otp/change-email` | 404 | the address is what roles are bound to; no flow changes it |
| `GET` | `/verify-email` | 404 | addresses are proven by the sign-in link only |
| `POST` | `/sign-in/social` | 404 | no social providers |
| `GET` | `/callback/:id` | 404 | no social providers |
| `POST` | `/callback/:id` | 404 | no social providers |
| `POST` | `/link-social` | 404 | no social providers |
| `POST` | `/unlink-account` | 404 | no linked accounts; would strip a password |
| `GET` | `/list-accounts` | 404 | no page needs it |
| `GET` | `/account-info` | 404 | no social providers |
| `POST` | `/get-access-token` | 404 | no social providers |
| `POST` | `/refresh-token` | 404 | no social providers |
| `GET` | `/ok` | 404 | not needed (/healthz) |
| `GET` | `/error` | 404 | the door shows its own errors |

Superadmin pool, under `/_/auth`:

| Method | Path | Decision | Why / limit |
| --- | --- | --- | --- |
| `POST` | `/sign-in/magic-link` | open | the door's link (limits: control panel link request by client, control panel link by address; members only) |
| `GET` | `/magic-link/verify` | open | the emailed link (a one-time token, 5 minutes) |
| `POST` | `/sign-in/email-otp` | open | the code in the same email as the link (6 digits, 5 minutes, 3 tries per code, members only; every refusal answers alike; limits: control panel sign-in code request by client, control panel sign-in code by address) |
| `POST` | `/sign-in/email` | open | password sign-in once a superadmin set one (limits: control panel password by client, control panel failed password by address) |
| `POST` | `/sign-out` | open | sign-out (auth request; the control plane's CSRF token) |
| `GET` | `/error` | open | Better Auth's error redirect target (the agents' authorize errors); shows a sanitised code only |
| `GET` | `/oauth2/authorize` | open | agents: the authorization request (PKCE); a superadmin signs in and approves at /mcp/approve |
| `POST` | `/oauth2/token` | open | agents: code and refresh exchange (auth request; the 90-day and still-a-superadmin rules) |
| `POST` | `/oauth2/register` | open | agents: dynamic registration, RFC 7591 (agent registration by client) |
| `POST` | `/oauth2/revoke` | open | agents: token revocation, RFC 7009 (auth request) |
| `GET` | `/.well-known/oauth-authorization-server` | open | agents: authorization server metadata, RFC 8414 |
| `GET` | `/get-session` | 404 | the control plane reads the session on the server |
| `POST` | `/get-session` | 404 | the control plane reads the session on the server |
| `POST` | `/email-otp/send-verification-otp` | 404 | the code is made with the link (`POST /sign-in/magic-link`), in the same email |
| `POST` | `/email-otp/check-verification-otp` | 404 | a code oracle that spends no try |
| `POST` | `/email-otp/verify-email` | 404 | the link or the code proves the address at sign-in |
| `POST` | `/email-otp/request-password-reset`, `/forget-password/email-otp`, `/email-otp/reset-password` | 404 | no reset mail |
| `POST` | `/email-otp/request-email-change`, `/email-otp/change-email` | 404 | membership is by address |
| `POST` | `/sign-up/email` | 404 | no sign-up: members are named by the platform or added by a superadmin |
| `POST` | `/change-email` | 404 | membership is by address |
| `POST` | `/change-password` | 404 | the account page calls it on the server (current password, mailed) |
| `POST` | `/delete-user` | 404 | Settings removes a superadmin |
| `GET` | `/delete-user/callback` | 404 | no deletion by mail |
| `GET` | `/list-sessions` | 404 | no page needs session tokens |
| `POST` | `/revoke-session` | 404 | sign out everywhere is the account page's |
| `POST` | `/revoke-sessions` | 404 | sign out everywhere is the account page's |
| `POST` | `/revoke-other-sessions` | 404 | sign out everywhere is the account page's |
| `POST` | `/update-session` | 404 | no page needs it |
| `POST` | `/update-user` | 404 | no page changes a superadmin's name |
| `POST` | `/verify-password` | 404 | a password oracle |
| `POST` | `/request-password-reset` | 404 | no reset mail; a link signs in |
| `POST` | `/reset-password` | 404 | no reset mail |
| `GET` | `/reset-password/:token` | 404 | no reset mail |
| `POST` | `/send-verification-email` | 404 | the link proves the address |
| `GET` | `/verify-email` | 404 | the link proves the address |
| `POST` | `/sign-in/social` | 404 | no social providers |
| `GET` | `/callback/:id` | 404 | no social providers |
| `POST` | `/callback/:id` | 404 | no social providers |
| `POST` | `/link-social` | 404 | no social providers |
| `POST` | `/unlink-account` | 404 | would strip a password |
| `GET` | `/list-accounts` | 404 | no page needs it |
| `GET` | `/account-info` | 404 | no social providers |
| `POST` | `/get-access-token` | 404 | no social providers |
| `POST` | `/refresh-token` | 404 | no social providers |
| `GET` | `/ok` | 404 | not needed |
| `POST` | `/two-factor/enable` | 404 | the account page calls it on the server after a fresh sign-in |
| `POST` | `/two-factor/disable` | 404 | the account page calls it on the server after a fresh sign-in |
| `POST` | `/two-factor/generate-backup-codes` | 404 | the account page calls it on the server after a fresh sign-in |
| `POST` | `/two-factor/get-totp-uri` | 404 | shown once at setup by the account page |
| `POST` | `/two-factor/send-otp` | 404 | no codes by mail |
| `POST` | `/two-factor/verify-otp` | 404 | no codes by mail |
| `POST` | `/two-factor/verify-totp` | 404 | /_/two-factor calls it on the server (limits: control panel code, control panel failed code) |
| `POST` | `/two-factor/verify-backup-code` | 404 | /_/two-factor calls it on the server (the same limits) |
| `POST` | `/oauth2/authorize` | 404 | GET is enough |
| `POST` | `/oauth2/consent` | 404 | the library's approval page calls it on the server (/mcp/approve) |
| `POST` | `/oauth2/continue` | 404 | the library's /mcp/continue does this |
| `GET` | `/oauth2/userinfo` | 404 | no OpenID; agents call /mcp |
| `POST` | `/oauth2/userinfo` | 404 | no OpenID |
| `GET` | `/oauth2/end-session` | 404 | no OpenID |
| `POST` | `/oauth2/end-session` | 404 | no OpenID |
| `POST` | `/oauth2/end-session/confirm` | 404 | no OpenID |
| `POST` | `/oauth2/introspect` | 404 | /mcp looks tokens up itself |
| `GET` | `/oauth2/get-client` | 404 | client management: the agents page (/_/agents) lists the superadmins' agents |
| `GET` | `/oauth2/get-clients` | 404 | client management |
| `GET` | `/oauth2/public-client` | 404 | client management |
| `POST` | `/oauth2/public-client-prelogin` | 404 | client management |
| `POST` | `/oauth2/create-client` | 404 | client management (agents register through /oauth2/register) |
| `POST` | `/oauth2/update-client` | 404 | client management |
| `POST` | `/oauth2/delete-client` | 404 | client management |
| `POST` | `/oauth2/client/rotate-secret` | 404 | public clients only |
| `POST` | `/oauth2/client/rotate-keys` | 404 | public clients only |
| `GET` | `/oauth2/get-consent` | 404 | consent management: the agents page's Remove access (/_/agents) |
| `GET` | `/oauth2/get-consents` | 404 | consent management |
| `POST` | `/oauth2/update-consent` | 404 | consent management |
| `POST` | `/oauth2/delete-consent` | 404 | consent management |
| `GET` | `/.well-known/openid-configuration` | 404 | no OpenID |
| `GET` | `/admin/oauth2/resources` | 404 | server-only administration |
| `POST` | `/admin/oauth2/resources` | 404 | server-only administration |
| `GET` | `/admin/oauth2/resources/:identifier` | 404 | server-only administration |
| `PATCH` | `/admin/oauth2/resources/:identifier` | 404 | server-only administration |
| `DELETE` | `/admin/oauth2/resources/:identifier` | 404 | server-only administration |
| `POST` | `/admin/oauth2/resources/:identifier/clients/:client_id` | 404 | server-only administration |
| `DELETE` | `/admin/oauth2/resources/:identifier/clients/:client_id` | 404 | server-only administration |
| `POST` | `/admin/oauth2/create-client` | 404 | server-only administration |
| `PATCH` | `/admin/oauth2/update-client` | 404 | server-only administration |

## Scheduled jobs (`app.cron`)

Every instance can run jobs on a schedule (`src/cron.ts`, `src/schedule.ts`).
The problem they solve: an instance is one Fly machine that, unless it is
always on, **stops when idle and starts on the next HTTP request** (about
5.5 s). A `setInterval` of the app's own never fires while it sleeps. So:

- while the machine is up, one in-process timer (unref'd, so it never keeps
  the process alive) waits for the earliest due time and runs what is due;
  it starts with `listen()` and first runs whatever fell due while asleep;
- while it sleeps, the **platform** calls the public `POST /_cron/tick` at
  the time the instance last told it. That request wakes the machine, runs
  what is due and answers at once with the next time.

The platform has no authenticated door into an instance and gets none for
this: the tick is public and can do nothing but "run what is due now".

```ts
app.cron({
  name: "send-reminders",                         // [a-z][a-z0-9_-]*, at most 48, unique
  title: { fi: "Muistutukset", en: "Reminders" },  // the control plane shows it
  schedule: { at: "08:00", days: ["mon", "thu"], timeZone: "Europe/Helsinki" },
  timeoutSeconds: 120,                            // default 60, at most 600
  handler: async ({ db, sendEmail, signal, log, audit, dueAt }) => {
    const due = db.prepare("SELECT id, email FROM bookings WHERE remind_at <= ? AND reminded_at IS NULL LIMIT 200").all(dueAt.toISOString());
    for (const b of due) {
      if (signal.aborted) return;                 // timed out, or the instance is stopping
      await sendReminder(b);                      // the same operation a route uses
      audit("booking.remind", String(b.id));      // actor "cron: send-reminders"
    }
    log.info(`${due.length} reminders`);          // never an address or a secret
  },
});
```

**Schedules** (a small, closed set; `parseSchedule` throws a clear error at
declaration for anything else):

- `{ every: "15m" }`: `m`, `h` or `d`, from 5 minutes to 7 days. Due at whole
  multiples of the interval since the Unix epoch, in UTC: `"15m"` at :00,
  :15, :30, :45; `"1h"` on the hour; `"1d"` at 00:00 UTC. No DST.
- `{ at: "03:00" | ["07:00", "19:00"], days?: ["mon", ...], timeZone }`: wall-clock
  times (at least 5 minutes apart) in a named IANA zone (required, e.g.
  `"Europe/Helsinki"` or `"UTC"`), every day or on the days listed. DST
  (decided, as RFC 5545 and Temporal's "compatible"): a time the clocks jump
  over (03:30 on the last Sunday of March in Helsinki) runs that day later
  by the jump (04:30, once); a time that happens twice (03:30 on the last
  Sunday of October) runs once, at the first. No 5-field cron expressions:
  these two forms cover what apps need and are easy to read.

Bad names, schedules, timeouts, a duplicate name, and a declaration after
the app has started serving all throw at once.

**How runs behave** (decided):

- **Due times come from the schedule**, never "last run + interval": after
  a run, the next due time is the schedule's next after *now*. A job that
  fell due (once or many times) while the machine slept runs **once** when
  it wakes; there is no backlog replay. A new job, or one whose schedule
  changed, is first due at the schedule's next time, never at once; a job
  removed from the code goes with its history at the next start.
- **Never overlapping itself**: a due time while the job still runs is
  skipped (logged), and so is "Run now".
- **Timeout**: at `timeoutSeconds` the run is recorded `timeout` and the
  handler's `signal` is aborted. A promise cannot be cancelled in-process:
  a handler that ignores the signal goes on until it returns, and the job
  is not started again until then (its later return is logged, the record
  stays `timeout`). Pass `signal` to `fetch` and check it in loops.
- **Errors** (a throw or a rejection) are caught, recorded with the text
  capped at 500 characters and every secret value replaced by `[secret]`,
  logged, and never crash the app.
- **Interrupted**: a run still recorded as running at boot (a crash, a
  kill) is marked `interrupted`; it is not retried early (a job that
  crashes the process would otherwise crash every start) and runs at its
  next due time. On a stop signal (SIGINT/SIGTERM, Fly's idle stop),
  `app.shutdown()` stops the timer, aborts running jobs' signals, waits
  `CRON_SHUTDOWN_GRACE_MS` (5 s, inside the 20 s kill timeout, leaving the
  backup add-on its final upload), then closes; a job still running is
  recorded `interrupted` (one that gave up because of the abort too).
- A run's context (`CronContext`): `app`, `db`, `storage`, `secrets`,
  `sendEmail`, `sendEmailBatch`, plus the run's `name`, `signal`, `dueAt`
  (the due time it runs for), `trigger` (`schedule`, `tick`, `manual`),
  `log.info/warn/error` (prefixed with the job) and `audit(action, target?,
  detail?)` (pool `system`, actor `cron: <name>`). No request, no user.

**Rules for job authors**: **idempotent** (running twice or late does no
harm: "send what is due and not yet sent", never "the last hour's");
**short** (seconds; the machine may be stopped soon after a tick's answer,
see below); call the app's shared operations, never a second, looser path;
**no secret or personal data in logs or thrown messages**; no timers of
your own.

**Tables** (hidden like every `_` table, kept in the snapshot):
`_kamubase_cron_jobs` (name, schedule as JSON, next due time) and
`_kamubase_cron_runs` (trigger, due, started, ended, status `running` / `ok`
/ `error` / `timeout` / `interrupted`, error text, duration; the last
`CRON_HISTORY` = 50 per job).

### Contract with the platform (scheduled jobs)

- **Read** `GET https://<host>/.well-known/kamubase` (public, no auth, no
  CORS, `no-store`; reading it runs nothing) after each deploy or restart:

  ```json
  { "version": 1,
    "app": { "type": "base", "name": "<site name>", "lang": "fi" },
    "mcp": { "url": "https://<host>/mcp", "metadata": "https://<host>/.well-known/oauth-protected-resource/mcp" },
    "cron": { "tick": "https://<host>/_cron/tick", "next": "2026-12-08T01:00:00.000Z",
      "jobs": [ { "name": "send-reminders", "title": { "fi": "Muistutukset", "en": "Reminders" },
                  "schedule": { "kind": "at", "times": ["08:00"], "days": ["mon", "thu"], "timeZone": "Europe/Helsinki" },
                  "next": "2026-12-10T06:00:00.000Z" } ] } }
  ```

  `mcp` is there for every instance (superadmins' agents); `schedule` is
  `{ "kind": "every", "minutes": 15 }` (UTC, anchored to the epoch) or
  `{ "kind": "at", "times", "days" (null: every day), "timeZone" }`, so the
  platform could compute due times itself; `cron.next` is the earliest over
  all jobs, null without jobs. No run results or error texts are in it.
  Separate from `/.well-known/oauth-protected-resource/mcp`, which is the
  agents' (RFC 9728); nothing was moved.
- **Call** `POST https://<host>/_cron/tick` (no body, no `Origin`, no
  credentials) at or after `cron.next`, and then at each answer's `next`.
  The answer is only `{ "next": "<ISO time>" | null }` (`no-store`), given
  at once: due jobs are started, not awaited. A machine that is up runs its
  jobs anyway, so a tick then finds nothing due and costs nothing. On an
  error or no answer, try again a minute later; past a missed time one tick
  still runs everything due, once. `/healthz` also says `cron: { next }`
  (only with jobs) for a platform that already polls it.
- Refused: any request with an `Origin` header (403; browsers have no
  business here, and the tick has no CORS), a body (413, before anything
  runs), another host (404, like everything but `/healthz`), and over
  `cron tick` (10 a minute per network, 429 with `Retry-After`). It reads
  no parameter, names no job and tells nothing of results.
- **Abuse**: anyone can call it. All they can cause is that jobs already
  due run on time, never twice at once and never ahead of their schedule,
  and that the machine stays awake, which any request to the instance
  already does. They learn only the next due time, which `/healthz` and
  the description publish anyway. The limit keeps a flood from costing
  more than the rest of the instance's public routes do.
- **Long jobs and auto-stop**: the platform's tick wakes the machine; Fly
  stops it again after a quiet period, which can cut off a job that runs
  long after the tick's answer (it is then recorded `interrupted` and runs
  at its next due time). Keep jobs to seconds.

## Rate limits, body limits and the client's address

**The client's address.** The instance runs behind a proxy (Fly's), so
the TCP peer is the proxy. The library takes the client's address from
one header the proxy sets, `config.clientIpHeader`: env
`KAMUBASE_CLIENT_IP_HEADER` (a header name, or `none` for the TCP peer
only); unset, `Fly-Client-IP` on Fly (`FLY_APP_NAME` is set there) and
none elsewhere (off the proxy any header is the client's own word). A
request without the header, or whose value is not exactly one IP address,
falls back to the TCP peer. `X-Forwarded-For` and `Forwarded` are refused
as the setting (a client can add to the chain), and never read. If the
host changes, set `KAMUBASE_CLIENT_IP_HEADER` to the one header the new
proxy overwrites on every request. `app.clientIp(c)` gives it. Better
Auth's sessions get it through `x-kamubase-client-ip`, a header the
library sets itself after dropping any copy the client sent.

**How a client is counted** (`clientKey`): an IPv4 address as it is, an
IPv6 address by its /64 (one subscriber's prefix; a client has the whole
/64 to choose addresses from), an IPv4-mapped IPv6 address by its IPv4
address. A request with no address at all (only an in-process test call)
counts as one shared client. A limit by `network` counts wider
(`networkKey`): an IPv4 address by its /24, an IPv6 address by its /48, so
one host renting a block of addresses shares one count.

**Rate limits** (`src/ratelimit.ts`). A limit is named by its caller,
counts by `client`, `network`, `account` or `recipient`, allows `max` per `per`
seconds in a `fixed` window (counts reset at each window's start) or a
`sliding` one (the last `per` seconds). Limits by recipient guard
outgoing mail and must outlive the machine (it stops when idle): they are
rows in `_kamubase_rate_limits` (hashed keys, so no address is stored;
pruned past the longest window; at most 50 000 rows, oldest first).
Others are in memory, at most 10 000 keys per limit (expired ones go
first, then the oldest). A refused request gets **429 with
`Retry-After`**: a focus page (`ui.result`, "Liian monta yritystä" /
"Too many attempts", when to try again) for an HTML request, `{ error }`
with the message for a partial update (ui.js shows it as a toast and the
page stays), and `{ error, code: "RATE_LIMITED", retryAfter }` for JSON.

The library's limits (`LIBRARY_LIMITS`, the one place in code):

| Name | Counts by | Limit | Window | Kept | Guards | Over the limit |
| --- | --- | --- | --- | --- | --- | --- |
| `sign-in link` | recipient | 3 / 15 min | sliding | SQLite | `POST /auth/sign-in/magic-link` (every magic-link plugin, the app's own too) | 429 with Retry-After; only links asked for successfully count |
| `sign-in link request` | client | 10 / 15 min | fixed | memory | the same | 429 |
| `sign-in code` | recipient | 10 / 15 min | sliding | SQLite | `POST /auth/sign-in/email-otp` (each try) | 429 |
| `sign-in code request` | client | 20 / 15 min | fixed | memory | the same | 429 |
| `password sign-in` | client | 20 / 5 min | fixed | memory | `POST /auth/sign-in/email` | 429 |
| `failed password` | account (address) | 10 / 15 min | sliding | SQLite | wrong passwords there (401s), from any client | 429, even for the right password |
| `sign-up` | client | 10 / hour | fixed | memory | `POST /auth/sign-up/*` | 429 |
| `auth request` | client | 60 / min | fixed | memory | every other POST under `/auth/*` and `/_/auth/*` | 429 |
| `control panel link` | recipient | 5 / 15 min | sliding | SQLite | `POST /_/auth/sign-in/magic-link`, `POST /_/reauth` | 429 with Retry-After; only links asked for successfully count |
| `control panel link request` | client | 5 / min | fixed | memory | `POST /_/auth/sign-in/magic-link` | 429 |
| `control panel sign-in code` | recipient | 10 / 15 min | sliding | SQLite | `POST /_/auth/sign-in/email-otp` (each try) | 429, alike for any address |
| `control panel sign-in code request` | client | 10 / 5 min | fixed | memory | the same | 429 |
| `control panel password` | client | 5 / min | fixed | memory | `POST /_/auth/sign-in/email` | 429 |
| `control panel failed password` | account (address) | 5 / 15 min | sliding | SQLite | wrong control panel passwords | 429 |
| `control panel mail` | account (superadmin) | 20 / hour | sliding | SQLite | role invites, adding a superadmin, the test mail, `/_/reauth` | 429 |
| `control panel code` | client | 10 / 5 min | fixed | memory | `POST /_/two-factor` (codes and backup codes), confirming the setup | 429 |
| `control panel failed code` | account (superadmin) | 5 / 15 min | sliding | SQLite | wrong codes there, from any client | 429, even for the right code |
| `logged client error` | client | 30 / 10 min | fixed | memory | 4xx rows in the request log | not logged (still counted) |
| `agent request` | connection (one agent of one superadmin) | 60 / min | fixed | memory | `POST /mcp` | 429 with Retry-After |
| `agent person` | superadmin (all their agents) | 120 / min | fixed | memory | `POST /mcp` | 429 with Retry-After |
| `agent write` | superadmin | 30 / min | fixed | memory | `tools/call` of a `write` tool, on top of the two above | tool error `rate_limited` with `retryAfter` |
| `agent unauthorized` | client | 30 / min | fixed | memory | `POST /mcp` without a valid token | 429 instead of 401 |
| `agent registration` | client | 10 / hour | fixed | memory | `POST /_/auth/oauth2/register` | 429 |
| `cron tick` | network | 10 / min | fixed | memory | `POST /_cron/tick` | 429 with Retry-After |

Also one at a time per instance, a 429 meanwhile: the SQL box's query and
the backup snapshot.

**Auth bodies are JSON only.** The limits keyed on an address read it
from a JSON body, and Better Auth also takes form-encoded ones, so every
POST under `/auth/*` and `/_/auth/*` answers 415 unless its content type
is `application/json`, but the agents' `/_/auth/oauth2/token` and
`/_/auth/oauth2/revoke` (forms, as OAuth says; no limit keys on a field
there). An endpoint not on the allow-list is a 404 before any limit
counts it. Better Auth's own limiter is off in both pools, so a
local run and production behave the same.

**In app code**, define each limit once when the app is made, and use it
in the route:

```ts
// Names are unique among the app's and the library's limits.
const subscribeLimit = app.rateLimit({ name: "subscribe", by: "client", max: 5, per: 3600 });
const inviteLimit = app.rateLimit({ name: "course invite", by: "recipient", max: 3, per: 86400, window: "sliding" });

routes.post("/subscribe", async (c) => {
  subscribeLimit.enforce(c);               // over: the library answers 429 (page, partial toast or JSON)
  ...
});
routes.post("/admin/courses/:id/invite", async (c) => {
  const user = await requireTeacher(c);
  const email = ...;
  const r = inviteLimit.check(c, email);   // by recipient/account: pass the key (addresses compare lowercased)
  if (!r.ok) return app.tooMany(c, r.retryAfter);
  ...
});
// A failure noticed after the fact (a webhook's bad signature): refuse with peek first, count with hit.
const failures = webhookFailures.peek(c);
if (!failures.ok) return app.tooMany(c, failures.retryAfter);
if (!(await verify(body))) {
  webhookFailures.hit(c);
  return c.json({ error: "Bad signature" }, 401);
}
```

`RateLimit`: `rule`, `check(c, key?)` (counts if allowed, says whether),
`enforce(c, key?)` (`check`, throwing the 429 when over), `peek(c, key?)`,
`hit(c, key?)`, `reset(c, key?)`. By `client` or `network` the key is the
caller's address (no key argument); by `account` a user id or address; by
`recipient` the address. Limits by recipient are kept in SQLite (pass
`durable: true` for another that must survive a restart). A limit that
must not tell whether an address has an account (a sign-up or link form)
answers as if it had worked instead of calling `tooMany`.

**Tests** set limits by name in `config.limits`
(`{ "sign-in link": { max: 50 } }`, or tighter to test a limit), the
library's and the app's alike. It is code only, never read from env, so
there is no switch that turns limits off on an instance.

**Body limits.** No request body over its route's limit is read: 1 MiB
(`DEFAULT_BODY_LIMIT`), checked before any route or Better Auth reads the
body, with or without Content-Length; over it, 413.
`app.bodyLimit(path, maxBytes)` sets another limit for an exact path or a
prefix ending in `/*` (longest match wins; at most 64 MiB,
`MAX_BODY_LIMIT`); the library's own paths (`/auth/*`, `/_/*`, ...) keep
theirs. Local file uploads (`PUT /_files/*`) are not route bodies: they
stream to disk under `KAMUBASE_MAX_UPLOAD_BYTES`.

```ts
app.bodyLimit("/admin/subscribers/import", 6 * 1024 * 1024); // a pasted or uploaded address list
app.bodyLimit("/hooks/*", 64 * 1024);                        // webhooks: small, and read before the signature is checked
```

**Server limits** (`serverLimits()` in `src/config.ts`, set in `listen()`
instead of Node's defaults; `config.server` overrides them in tests, never
env): the request head within 15 s (the host's proxy reads a head before
it forwards it, so a slow one is a client dribbling it: 408), at most
16 KiB of head (431), a connection with no byte either way for 2 minutes
is closed, keep-alive 5 s (Node's; the proxy reuses within that), and the
whole request within the time the largest local upload
(`KAMUBASE_MAX_UPLOAD_BYTES`) takes at 512 KiB/s, never under 5 minutes
(68 minutes for the default 2 GiB). Node's own 5 minutes would cut an
upload over about 150 MB on a slow uplink. The timeouts are checked every
5 s.

**What apps must do:** call `app.bodyLimit` for any route that takes more
than 1 MiB (the newsletter's import) and a lower one for webhooks; put
`app.rateLimit` on every route that sends mail to an address someone
typed, or that anyone can call (subscribe, comments, invites, webhooks'
failed signatures); never read `X-Forwarded-For` or `Fly-Client-IP`
themselves (`app.clientIp(c)`).

## Design system (UI of an app's own pages)

Every kamubase app's pages share one design system in `@kamubase/core`:
Tailwind 4 and [Basecoat](https://github.com/hunvreus/basecoat) (shadcn/ui's
components as CSS classes and small scripts), with shadcn/ui's tokens.
Chosen because coding agents already know that vocabulary (`.btn`, `.card`,
`bg-primary`, `text-muted-foreground`, a pasted shadcn theme), and because
a customer repo owns its UI as code: it gets the same Basecoat copy and
Tailwind build as the core.

- **Where things are.** `ui/basecoat/` (repo root) is the vendored Basecoat
  1.4.5 (MIT; its `README.md` lists the patches and how to re-vendor it).
  The core's CSS entry is `packages/kamubase/ui/ui.css`: Tailwind, Basecoat
  (vega style), `ui/theme.css` (kamubase's own tokens: `--success`,
  `--warning`, `--kb-primary-text`, layout widths) and `ui/kamubase.css`
  (kamubase's own parts, `kb-*`, in Basecoat's style and tokens). `pnpm build`
  (`scripts/build-ui.ts`) compiles it with the Tailwind CLI into
  `public/ui.css` (scanning the core's and the blueprints' `.ts`/`.js` for
  classes; git-ignored, shipped in the npm package), writes
  `public/basecoat.js` (Basecoat's `basecoat.js` registry, `dropdown-menu.js`,
  `tabs.js`, `popover.js`) and copies Basecoat's mark icons
  (`basecoat-*.svg`). Server-side helpers are in `src/ui.ts` (`app.ui`),
  small behaviours in `public/ui.js`, page shells in `src/layout.ts`. Every
  page loads `/_kamubase/ui.css`, `/_kamubase/theme.css`, its own CSS and
  last `/site.css`; `/_kamubase/theme-mode.js` (blocking, in the head),
  `/_kamubase/basecoat.js`, `/_kamubase/ui.js` and its own scripts.
- Build new pages from these; do not hand-roll buttons, fields, tables or
  page frames, and do not add a second palette. Layout is Tailwind
  utilities in the markup (`flex flex-col gap-4`, `grid gap-4`,
  `flex flex-wrap items-center gap-2`, `text-muted-foreground`, `font-mono`,
  `sr-only`); a class the core's TS or JS writes is in the build (blueprint
  code in this repo is scanned too). The living
style guide renders every part with the call that made it:
`/_kamubase/styleguide` (on when `KAMUBASE_URL` is localhost/127.0.0.1, or
with `KAMUBASE_STYLEGUIDE=1`; `=0` forces it off; never on a customer
instance by default). Open it before building a page.

- **Blueprints: which shell for which page.**
  - Admin view (lists, editors, settings) for role-holders:
    `await app.renderAppPage(c, { title, description?, actions?, breadcrumbs?, main, width?, styles?, scripts?, allow? })`.
    The user must hold one of the app's roles (`requireRole`'s rules):
    signed out, a browser is sent to `/sign-in?next=...` and anything else
    gets a 401; without a role, a 403 page. Top bar with the site's brand and
    the user's menu (account, public site, sign-out), a sidebar of the admin
    home (`/admin`) and every `app.addPlace(...)` the user's roles may see
    (current one marked by path; a strip of tabs on phones), a page header,
    the content. `noindex` by default. Checks of a particular role stay the
    route's own. The control plane uses the same shell with its own nav.
  - **List page**: `ui.tabs` (status views as links with counts) →
    `ui.toolbar({ search, filters, actions })` (a GET form, so the state is
    in the address) → `ui.table({ columns, rows, empty })` →
    `ui.pagination`. the comments' `/admin/comments` (`blueprints/comments/src/comments/moderator.ts`)
    is the reference; the newsletter's `/admin/subscribers` and the courses'
    `/admin/courses` follow it.
  - **Detail/edit form**: `width: "narrow"`, breadcrumbs, a `<form>` of
    `ui.formSection({ title, description, body })` (fields in a two-column
    `kb-form-grid`; `full: true` spans both) and
    `ui.saveBar({ form: formId, actions })`, which sits quietly at the form's
    end and floats (sticky, "unsaved changes") only while the form differs
    from what the page loaded with.
  - **Settings**: link `ui.tabs` and a stack (`<div class="kb-settings">`)
    of `ui.card({ title, description, body, footer: { text, actions }, form? })`,
    each saving on its own; destructive ones `tone: "danger"` with a
    confirmed danger button.
  - **Sign-in / single-purpose page**: `app.renderPage(c, { layout: "focus", main })`:
    the brand above one narrow card (the front door is this).
    The front door itself is `layout: "door"` (the drawn background), the
    control panel's door `layout: "panel"` (its own background).
  - **Public page** (a confirmation, an unsubscribe page):
    `app.renderPage(c, { main })`: the site's top bar (name, logo, accent,
    the account area) and one column; `ui.result({ tone, title, text, actions })`
    for the message. `styles`, `scripts` (deferred) and `modules`
    (`type="module"`) add the page's own files; `allow` its other origins.
- **Content is escaped by construction.** Build HTML with
  `` html`<p>${value}</p>` `` (escapes every value unless it is `Html`) and
  the helpers, which escape their text arguments and return `Html`. `raw()`
  only for HTML you wrote yourself. `main` as a plain string is still taken
  as trusted HTML (older pages); prefer `Html`. `attrs` refuses `style` and
  `on*` attributes, so the CSP cannot be broken through a helper.
- **Helpers** (`app.ui`, in the language of the request being served, `ui.lang`; they write Basecoat's
  markup and are the escaping layer: Basecoat's own macros do not escape):
  `button` (variants `primary` one per view, `secondary` default (Basecoat's
  `outline`), `ghost` in dense rows, `danger` / `danger-outline` (Basecoat's
  `destructive`, and kamubase's `destructive-outline`) for what cannot be
  undone; `size`, `icon`,
  `iconOnly` with the label as its accessible name, `busy`, `href`,
  `confirm`, `target`), `form`, `region`, `partial` (see "Speed" below), `input` / `textarea` / `select` / `checkbox` (`switch: true`)
  / `radios` (visible label, `hint`, `error`, `optional`), `card`, `table`
  (`primary`, `numeric`, `actions` columns, sort links, `empty`, rows become
  labelled cards on phones), `badge(label, tone)` (tones `neutral`,
  `accent`, `success`, `warning`, `danger`), `alert` (`banner: true` for a
  full-width strip), `empty`, `pagination`, `tabs`, `breadcrumbs`,
  `avatar`, `menu` (Basecoat's `.dropdown-menu`), `dialog` (Basecoat's
  `dialog.dialog`, `closedby="any"`, a `<form method="dialog">` close
  button), `code` (with copy; `wrap: true` for a command to copy),
  `skeleton`, `spinner`, `toolbar`, `formSection`, `saveBar`, `stats`, `dl` (`stacked: true` puts labels above values in a narrow card),
  `result`, `progress` (a labelled bar), `icon(name)` (`ICON_NAMES`, Lucide's
  icons, ISC, inline SVG; no icon font, nothing from another host). Basecoat
  parts without a helper (accordion, popover, `.tabs` in-page tabs, `.kbd`,
  ...) are written as Basecoat's markup; the same classes (`.btn` with
  `data-variant`, `.input`, `.card`, `.badge`, `.alert`) work from
  client-side code, as the LMS's scripts use them (`asButton`, `badge` in
  `public/courses/dom.js`). Kamubase's own parts in Basecoat's style:
  pagination, spinner, success/warning tones (badges, alerts), tables that
  turn into labelled cards on phones, link tabs with counts, toolbar, form
  sections and the save bar, stats, `dl`, result, the toaster.
- **Behaviour without inline script**: `/_kamubase/ui.js` loads on every
  library page and is wired by attributes: `data-kb-open="dialog-id"` /
  `data-kb-close`, `data-kb-confirm="question"` (plus `-title`, `-label`,
  `-danger`) on a button, link or form (asked in Basecoat's alert dialog),
  `data-kb-copy`, `data-kb="sign-out"`, `form[data-kb-autosubmit]` (selects
  submit on change), `[data-kb-savebar]` (shows unsaved changes and asks
  before the page is left with them). Dropdown menus and in-page tabs are
  Basecoat's scripts (`/_kamubase/basecoat.js`): its registry starts every
  component at load and, by a MutationObserver on the document, any that a
  partial update swaps in, so a region's menus work with no call. ui.js
  only pins an open menu inside a table or card to the viewport (Basecoat's
  popover is absolute and those clip). Never Basecoat's inline `onclick`
  examples or the toast's `action.onclick`: the CSP forbids them; open a
  dialog with `data-kb-open` or `commandfor` + `command="show-modal"`. Page
  scripts get `kb.toast(text, tone)`, `kb.toastAfterReload(text, tone)` and
  `await kb.confirm({ text, danger })`; a page script listening for clicks
  runs after a confirm was answered yes.
- **Speed: prefetch, partial updates, page transitions.** Every library
  page gets these from `ui.js`/`ui.css` with no code in the app; pages
  stay server-rendered and work without JavaScript.
  - **Prefetch**: same-origin links are fetched ahead on hover (65 ms),
    touchstart and keyboard focus, by a speculation rule the script adds
    (Chromium; others simply navigate). The browser holds the answer in
    memory for the current page and uses it once, so pages stay
    `cache-control: no-store`; ui.js drops every rule after a partial post
    and each after 30 s, so a prefetched page is never older than the last
    change made here (`kb.flushPrefetch()` for a page script that changes
    data itself). Never prefetched: other origins, `target`, `download`,
    `data-no-prefetch` (on the link or a parent), `data-kb`/confirm/dialog
    links, Save-Data, and the path prefixes in `LIBRARY_NO_PREFETCH`
    (`/auth/`, `/_/auth/`, `/_files/`, `/_/backup/snapshot`, `/_/export/`)
    plus `app.noPrefetch("/prefix")`; the server also refuses a speculative
    request (`Sec-Purpose: prefetch`) for those (503). The CSP carries
    `'inline-speculation-rules'` for this (JSON naming URLs, never script).
  - **A GET must never do anything** (no token used up, no unsubscribe, no
    audit row, no download). Show a page with a POST button instead (as
    the newsletter's `/confirm/:token` and `/u/:token` do). A download link gets
    `attrs: { download: true }`; a GET that must act gets `app.noPrefetch`.
  - **Partial updates**: `ui.region(name, content)` names a part of the
    page; a form or link with a `target` (`ui.form({ action, target, body })`,
    `ui.button({ href, target })`, `ui.tabs(items, label, { target })`,
    `ui.toolbar({ target })`, `ui.table({ target })` for sort links,
    `ui.pagination({ target })`, or `...ui.partial(target)` in a card's
    `form` or any `attrs`) is sent in the background with the header
    `KB-Partial: <names>`, and the named regions of the answer replace the
    page's. The handler is the ordinary one: it redirects (303) after a
    change, or renders the page again with the errors (400). The library
    follows a redirect back to the same page on the server (one round
    trip), answers with just the regions (`app.partialTargets(c)` says
    which were asked for, rarely needed), and turns a redirect elsewhere
    into a navigation. The trigger shows busy and a second click does
    nothing; the region dims after 150 ms; focus goes back to the same
    control, else the same kind in the next row, else the region, and on a
    400 to the first invalid field or the error; the region's message (or
    the form's `done` text, or "Updated") is announced. 5xx and no network
    leave the page as it was, with a toast. A GET link or form also updates
    the address, so back and forward work. The page header is a region of
    its own (`kb-page-header`), for a form that changes the title or state.
  - When to use one: row actions in a list (approve, hide, delete),
    paging, sorting, tabs and search of a list, and a form that stays on
    its page after saving. Not for: moving to another page (a link, which
    prefetch already makes quick), downloads, file uploads in a dialog, the
    newsletter editor. **Always keep the no-JS path**: every partial form
    is a real `<form method="post" action>` whose handler redirects, and
    every partial link a real `href`. Never a `fetch` of your own for what
    a form can do.
  - Whole-page link boosting (swapping `<main>` on navigation) is decided
    against: prefetch and the page transition make a navigation feel as
    quick, with none of the history, focus, script and stylesheet cases.
  - **Page transitions**: `@view-transition { navigation: auto }` in
    `ui.css`, a 90/140 ms fade with the top bar and sidebar
    (`view-transition-name: kb-topbar`, `kb-sidebar`) held still; off under
    `prefers-reduced-motion`; browsers without cross-document view
    transitions navigate as before. Do not give another element those
    names.
- **Tokens** are shadcn/ui's (Basecoat's defaults, oklch): `--background`,
  `--foreground`, `--card(-foreground)`, `--popover(-foreground)`,
  `--primary(-foreground)`, `--secondary(-foreground)`,
  `--muted(-foreground)`, `--accent(-foreground)` (hovered menu items, not
  the brand), `--destructive`, `--border`, `--input`, `--ring`, `--radius`,
  `--sidebar-*`, `--chart-1` … `--chart-5`, light on `:root` and dark on
  `.dark`; kamubase adds `--success`, `--warning` (as Tailwind colours too:
  `text-success`) and `--kb-primary-text`. Dark mode is the class `dark` on
  `<html>`, set from the system's scheme by `/_kamubase/theme-mode.js` before
  the page is drawn (and from `localStorage.themeMode` if set by
  `basecoat.theme.set()`); never a `prefers-color-scheme` block in page
  CSS, use `.dark`. Spacing, type and radii are Tailwind's (`--spacing`,
  `--text-*`, `--radius-*` from `--radius`). Use tokens, never literal
  colours. The order that decides: Basecoat's defaults in `@layer theme`
  (patched so), then `/_kamubase/theme.css` (unlayered: `--primary`,
  `--primary-foreground`, `--ring`, `--sidebar-primary`, `--kb-primary-text`
  derived from `KAMUBASE_SITE_ACCENT`, text at 4.5:1 and the dark accent at
  3:1, so any brand colour stays readable), then the customer's `/site.css`
  (a repo's `src/ui/site.css` theme block, unlayered, loaded last), so one
  theme block styles the core's pages and the repo's own. A customer repo's
  `site.css` is Tailwind's theme and utilities (no preflight, which would
  undo the core's base styles) plus Basecoat's tokens; Basecoat's
  components come from the core's `ui.css`.
- **Accessibility rules**: every control has a visible label (the helpers
  write it; icon-only buttons carry a hidden one); hints and errors are tied
  with `aria-describedby`, errors set `aria-invalid` and say what to do;
  errors in `role="alert"`, other messages `role="status"`; never remove a
  focus outline without an equally visible replacement (`--ring`); everything
  works by keyboard (native buttons, links, Basecoat's menus and tabs, `<dialog>`); text
  colours are AA on their surfaces in both schemes; status is never colour
  alone (badges have words); motion is off under `prefers-reduced-motion`.
- **Pages keep the CSP**: no `style=`, no inline `<script>`, no `on*=`,
  nothing from another host, no `data:` URLs (img-src forbids them;
  Basecoat's select chevron and checkbox mark are same-origin SVG files by a
  patch). Position things from scripts through
  CSSOM (`el.style.top = ...`), which the CSP allows. Page CSS goes in the
  app's `public/` and is passed in `styles`. `test/ui.test.ts` checks the
  helpers escape and the pages carry nothing inline; the e2e fails on any
  console error or CSP violation.

## Continuous backup (Litestream add-on)

An optional add-on per instance: the SQLite database is streamed to a private
bucket with [Litestream](https://litestream.io/) and can be put back as it
was at any moment of the retention window. Without the add-on nothing
changes: the image's entrypoint runs the app itself, as before.

**How it runs.** Both images (`build/runtime.Dockerfile`, root `Dockerfile`)
carry Litestream (version and checksums pinned as `ARG`s; both files must
pin the same, `test/backup.test.ts` checks) and the entrypoint
`/kamu-runtime/kamubase-start` with `kamubase-prestart.mjs`:

- No `KAMUBASE_REPLICA_BUCKET`: `exec` the command (`node src/server.ts`), the
  app is the main process as before.
- With it: the prestart step checks the settings, does a requested restore
  (below), and prints Litestream's config to the entrypoint, which `exec`s
  `litestream replicate -config - -exec "node src/server.ts"`. Litestream is
  the main process and the app its child; SIGINT/SIGTERM go to the app, which
  closes as always, then Litestream uploads what is left and exits (0 when
  the app exited 0, otherwise 1: the app's own exit code is not kept).
- Settings that do not work (missing endpoint or key, no binary) never keep
  the app from starting: it starts without replication and the log says
  `REPLICATION IS OFF for this run: <why>`. An unreachable bucket does not
  stop it either: Litestream logs sync errors and retries.
- The replica's key goes to Litestream on its stdin only. The entrypoint
  unsets `KB_SECRET_KAMUBASE_REPLICA_*` before Litestream and the app start,
  so `app.secrets`, `/_/api/describe`, the control plane and Litestream's
  `/proc/<pid>/environ` never have it, and no file holds it (the config is
  never written). Litestream logs the bucket and path, never the key.
- Under Litestream the library turns the app's autocheckpoint off
  (Litestream checkpoints, as https://litestream.io/tips/ asks) and sets
  `journal_size_limit` 64 MiB; Litestream truncates the WAL past 64 MiB
  (`truncate-page-n` 16384). It adds two tables, `_litestream_seq` and
  `_litestream_lock`, hidden like every `_` table. Nothing else in the
  library conflicts: `VACUUM INTO` (Backups page) and the SQL box's
  read-only child are readers, migrations are ordinary transactions.

**Settings** (fixed in `kamubase-prestart.mjs`): sync every 5 s (Litestream's
default is 1 s; an app that writes all day makes one upload per interval,
and that is what the bucket bills); compaction levels at Litestream's
defaults (30 s, 5 min, 1 h); a snapshot a day (taken at the first start of
the UTC day when the machine sleeps a lot, and only if anything changed);
retention `KAMUBASE_REPLICA_RETENTION_DAYS` (default 7, 1 to 90); final sync
on stop retried for at most 10 s.

**What is lost when.** A stop (idle, deploy, restart): nothing, the last
writes are uploaded before exit (measured: 15-80 ms). A crash or OOM kill:
nothing on the volume; Litestream resumes from its local state on the volume
(`.app.db-litestream/`) at the next start and uploads what is in the WAL
(tested by killing it with SIGKILL during writes). Losing the volume or the
host: up to the last 5 s of writes.

**Restore points.** A restore replays whole files: within the last 5 minutes
to about every 5 s (a sync), older ones to 30 s (an L1 file), back to the
retention (Litestream keeps L1-L3 files back to the oldest snapshot it
keeps). The time is exclusive: a file made at exactly that instant is left
out. A time with nothing before it in the replica fails the restore.

### Restore (driven by env, no door into the instance)

The platform sets `KAMUBASE_RESTORE_ID` (a new id per restore: 1-64 letters,
digits, `.`, `_`, `-`) and `KAMUBASE_RESTORE_TIMESTAMP` (ISO time with a
zone, `2026-12-07T09:30:00Z`; empty or `latest` = the newest state, e.g.
onto a new volume), and restarts the machine. At start, if that id is not
the one recorded in `<data>/.kamubase-restore.json`:

1. `litestream restore -timestamp ... -o <data>/.restore-<id>/app.db`;
2. the copy must open and pass `PRAGMA integrity_check`;
3. `app.db`, `app.db-wal`, `app.db-shm` and Litestream's local state
   `.app.db-litestream/` move into `<data>/before-restore/<UTC time>-<id>/`
   (never deleted; a superadmin or the platform removes them), the restored
   file takes `app.db`'s place;
4. `{id, state: "done"}` is recorded, and the app starts.

Any failure (bad time, a time before the first backup, no replica,
integrity check, disk full) leaves the old database in place, records
`{id, state: "failed", reason}`, logs `RESTORE FAILED: <id>: <reason>`, and
the app starts normally with replication. Each id runs once, done or failed:
leaving the env set is harmless; to retry, set a new id.

After a restore Litestream finds the database behind the replica ("detected
database behind replica"), takes a snapshot of the restored state as the
next transaction, and goes on from there. Litestream 0.5 has no generations:
one sequence of transaction ids, so both the history before the restore and
everything after it stay restorable by time. The same happens when a volume
is put back from a Fly volume snapshot: the newer history stays in the
replica, and the database continues from the older state.

When the replica changes (bucket, endpoint, path) or a start ran without
replication (the app then checkpoints on its own), the next start with
replication clears Litestream's local state (`litestream reset`), so it
begins with a snapshot (`<data>/.kamubase-replica` records the replica; the
entrypoint removes it on a start without replication).

### Status in /healthz

Without the add-on (and without scheduled jobs, which add only
`"cron": {"next": "<ISO time>"}`) `/healthz` stays `{"ok":true}`. With it:

    {"ok": true,
     "replication": {"running": true, "lastSyncAt": "2026-12-07T09:31:54.469Z"},
     "restore": {"id": "r-2026-12-07-1", "state": "done"}}

`lastSyncAt` is when Litestream last finished an upload (its control socket's
`/list`, a Unix socket in a 0700 folder under `$TMPDIR`, asked at most once
per 5 s); null before the first one, and it does not move while nothing is
written. `running: false` means the settings are set but the app runs
without Litestream (see the log). `restore` is the last restore recorded on
the volume, or `{id, state: "not-run"}` when `KAMUBASE_RESTORE_ID` names one
that never ran (no replica set). No path, bucket or reason is in it.

### Not covered

Litestream copies `app.db` only. Also on the volume, and not in the
replica:

- `files/` (uploads when `app.storage` is on the volume; with a bucket,
  `BUCKET_NAME`, they are in that bucket instead, not in this backup),
- `auth-secret` (when `KAMUBASE_AUTH_SECRET` is not set): it signs sessions
  and encrypts the superadmins' TOTP secrets; a database restored onto a new
  volume without it keeps its accounts and passwords, but every session ends
  and two-step sign-in has to be set up again. The platform should set
  `KAMUBASE_AUTH_SECRET` for instances with the add-on.
- `before-restore/`, `.kamubase-restore.json`, `.kamubase-replica`,
  `.app.db-litestream/` (Litestream's local state, up to a few MB of recent
  files), and transient `.snapshot-*` / `.export-*` / `files/.tmp`.

Fly's daily volume snapshots cover the whole volume (files too) at a day's
granularity; this add-on covers the database to the second. They complement
each other.

### Contract with the platform (backup)

Env (plain): `KAMUBASE_REPLICA_BUCKET`, `KAMUBASE_REPLICA_ENDPOINT`
(`https://fly.storage.tigris.dev`), `KAMUBASE_REPLICA_REGION` (default
`auto`), `KAMUBASE_REPLICA_PATH` (prefix in the bucket, default `app.db`),
`KAMUBASE_REPLICA_RETENTION_DAYS` (default 7). Secrets:
`KB_SECRET_KAMUBASE_REPLICA_ACCESS_KEY_ID`,
`KB_SECRET_KAMUBASE_REPLICA_SECRET_ACCESS_KEY` (their own key, not the
`app.storage` bucket's). For a restore: `KAMUBASE_RESTORE_ID` and
`KAMUBASE_RESTORE_TIMESTAMP`, then restart. Never set
`KAMUBASE_REPLICATION_SOCKET` (the entrypoint's) or
`KAMUBASE_REPLICA_FILE_DIR` (a folder as the replica, development and tests
only).

- One bucket per instance (or a prefix per instance), never two writers on
  one path: Litestream cannot restore from a replica two databases wrote.
- Key permissions on that bucket/prefix: `s3:GetObject`, `s3:PutObject`,
  `s3:ListBucket`, `s3:DeleteObject` (Litestream deletes compacted L0 files
  after 5 minutes and everything older than the retention; turning its
  retention off would leave every 5-second file forever). Not
  `s3:DeleteObjectVersion` or anything on bucket settings.
- Protect the backups from the instance itself with a snapshot-enabled
  Tigris bucket: a snapshot is read-only, deletes and overwrites in the
  live bucket do not reach it, and only deleting an object version with
  `versionId` alters one. The platform takes a bucket snapshot every day
  with its own key and drops snapshots older than it promises.
- Machine: `kill_timeout` 20 s (the final upload gives up after 10 s;
  Fly's default 5 s is too short only when the bucket is slow, and even then
  the writes stay in the WAL on the volume). Size: see the measurements in
  "Memory" below; the smallest size (256 MB) carries it.

**Memory and CPU** (measured on the dev box, arm64): Litestream's RSS is
about 40 MB at rest (9 MB of it its own heap, 31 MB the mapped 50 MB binary,
which the kernel can page out) and 47 MB at its peak under a burst of 3,000
one-row commits a second; about 3 s of CPU for 190,000 commits. Next to the
app's ~102-115 MB that leaves room on 256 MB (+ 256 MB swap); a query in the
SQL box (its child is capped at 64 MB of heap) is what pushes it close.
- The image's entrypoint runs whatever command the machine is given; a
  one-off command that must not run under Litestream sets the machine's
  entrypoint instead (or uses exec, which bypasses it).
- Images published from a customer repo keep the runtime image's
  `ENTRYPOINT` (the platform's image assembly must copy it with the rest of
  the config).

## Blueprints

A blueprint is a feature (comments, courses, a newsletter) shipped as code
to copy, not as a package. When a customer repo is made from one, its code
lands in the repo (`src/<name>/`, `migrations/<name>/`, `public/<name>/`,
and `vendor/<name>/` for prebuilt bundles) and from then on it is the
customer's own: they or their agent change anything in it. The platform
never updates it; only `@kamubase/core` is updated, so whatever must be
patchable for every customer (accounts, roles, sessions, the origin and
form-token checks, rate limits, secrets, the control plane, `/mcp`, mail,
files, jobs, the design system) belongs in core, never in a blueprint.

**The module.** `src/<name>/index.ts` exports a function returning a
`Blueprint` made with `defineBlueprint` (from `@kamubase/core`):

    export const comments = (options: CommentsOptions = {}) =>
      defineBlueprint<Comments>({
        name: "comments",                       // lowercase, digits, -: also its folders' name
        migrations: new URL("../../migrations/comments", import.meta.url),
        roles: COMMENTS_ROLES,                  // added to the app's roles
        langs: ["fi", "en", "sv"],              // the languages it has texts in (see "Languages")
        agentInstructions: "Comments: ...",     // joined into the agents' instructions
        install: (app) => installComments(app, options),
      });

`install(app)` registers everything on the app it is given: routes
(`app.routes`, default pages in `app.pages`), tool areas and tools, cron
jobs, rate limits, places, setup steps, exports, audit words, body limits,
and its own work at start and close (`app.onListen(fn)`, `app.onClose(fn)`,
instead of wrapping `listen` or `close`). What it returns is the
blueprint's API, `app.blueprint(theBlueprint)` (the comments'
`notifyModerators`, the courses' `syncOrders`). It never calls `createApp`:
the repo's `src/server.ts` makes the one app and mounts the blueprints:

    const app = await createApp({
      appType: "talk",
      defaultIntro: COMMENTS_INTRO,
      blueprints: [comments()],                 // more than one: [comments(), courses()]
      migrations: new URL("../migrations/app", import.meta.url),
    });
    await addRoutes(app);                       // the repo's own routes, src/routes.ts
    app.listen();

Choices that are the whole app's stay in `server.ts`, not in a blueprint:
the user pool (`users: "invite-only"` for the newsletter), the sign-in
(`auth: coursesSignIn` for the courses: links only, in their words, with
`magicLink` re-exported from core so the repo needs no Better Auth of its
own), the site's default name and intro, `appType`. Each blueprint exports
the values its single-blueprint `server.ts` uses (`blueprints/<name>/server.ts`
is that file).

**Order.** `createApp` applies the blueprints' migration folders in the
order of `blueprints`, then the app's own (`migrations`), each folder in
file name order; then runs each blueprint's `install` in order, after the
library's own routes and tools and before it returns. The app's own code
(`src/routes.ts`) comes after.

**Migrations, namespaced.** Each folder has a label: a blueprint's name, or
for the app's own folders the folder's name (`migrations/app/` is `app`).
The ledger (`_kamubase_migrations`) records a file as `<label>/<file>`
(`comments/001_comments.sql`, `app/001_notes.sql`) with its SHA-256
checksum, so two folders may each have an `001_init.sql`. Forward-only as
before: an applied file whose checksum changed stops the boot. Two folders
with the same label stop it, and so does a ledger from before folders
(bare file names; no instance had one worth keeping). The control plane's
"defined in" and Settings show the same `<label>/<file>`.

**Clashes stop the start**, with an error naming both sides
(`test/blueprints.test.ts`): two blueprints adding the same method and path
(a route, or a default page such as two blueprints' `GET /sign-in`), a role declared twice (by two blueprints, or by one and
`createApp({ roles })`), a tool area, tool, scheduled job, rate limit or
export of the same name, the same blueprint twice, and a table that two
migration folders both create (read from their SQL before anything runs).
The library's own names (its tools, limits, paths) were taken before any
blueprint and fail the same way. One exception: **default front pages**
(`app.pages.get("/")`, as the courses and the newsletter have) do not clash.
The first blueprint in `createApp({ blueprints })` that adds one answers `/`,
a later one's never does (its other pages, such as the newsletter's
`/subscribe`, still do), and a route of the repo's own for `/` replaces
them all. Chosen over a path of its own per blueprint so that one blueprint
alone keeps its front page with no wiring; `test/blueprints.test.ts` mounts
the courses and the newsletter together both ways round. Not caught: `app.routes.notFound` (one per
app; the courses set it for their page shell) and middleware (`use`).

**`kamubase.json`** at the root of a customer repo records what it was made
from: `{"blueprints": [{"name": "comments", "from": "0.3.0"}]}`, where
`from` is the `@kamubase/core` release the blueprint copy was last brought
up to: the release it was copied at, then the release whose changes were
last imported (blueprints have no versions of their own: they ship with
each core release). The empty app has `{"blueprints": []}`.

**A blueprint's later changes reach a repo by a diff of two releases.**
A core update moves only the library; the blueprint's code in the repo
stays as it is. Each release carries the whole repo template of every
app (`<app>.json`), so what changed in a blueprint between two releases
is the difference of two templates. A platform's coding agent reads that
difference (the notes from this CHANGELOG, the changed files, each
file's diff, and whether the repo's own copy still equals the old
release), applies what fits, keeps the repo's own edits, and sets `from`
to the release it imported. The repo's core is updated to that release
first: the code is type-checked against the repo's own core. This is why
**every change to a blueprint gets a changeset**, even a small one: the
notes are how the importing agent learns what a diff is for.

**In this repo**, `blueprints/<name>/` is laid out as the files it adds to
a repo, so the copy is a plain overlay: `src/<name>/` (the code and its
`README.md`), `migrations/<name>/`, `public/<name>/`, `vendor/<name>/`
(only the newsletter: the email editor and its renderer, built by
`blueprints/newsletter/scripts/bundle.ts` in `pnpm build` and not in git;
outside `src/` because minified third-party code trips the platform rule),
and `server.ts` (the repo's `src/server.ts`). Its `package.json` (private,
`@kamubase/core` from the workspace) and `tsconfig.json` are for this
workspace only. Its tests stay here (`test/kamutalk*.test.ts`,
`test/kamulms*.test.ts`, `test/kamunews*.test.ts`, `test/kamuchat*.test.ts`,
the e2e), against the
workspace's core, through `test/blueprint-apps.ts`.

## Build and images

`pnpm build` builds the library (`tsc` with
`rewriteRelativeImportExtensions`, into `dist/`) and the newsletter's
editor bundles. The blueprints are not built: they run as TypeScript, as in
a customer repo. The root `Dockerfile` builds the empty app
(`templates/base`, package `kamubase-template`) with `pnpm deploy`, and runs
`node src/server.ts` through the entrypoint `/kamu-runtime/kamubase-start`
(see "Continuous backup"). Running `pnpm deploy` on the dev box records
production-only settings in `node_modules/.pnpm-workspace-state-v1.json`;
run `pnpm install` afterwards or the next `pnpm` script fails.

CI (`.github/workflows/`):

- `ci.yml`: typecheck, `pnpm test`, `pnpm test:repo`, `pnpm test:e2e` and
  `pnpm test:browser` on every push and pull request, with no secrets and
  a read-only token.
- `images.yml`: on pushes to `main` only, tests, then builds
  `builder-<sha12>` and `runtime-<sha12>` (the publish build's tools, see
  `build/`) and pushes them to the image registry the repository variable
  `IMAGES_APP` names (secret `FLY_API_TOKEN`). There are no app images:
  every customer app is built from its own repo, and the core version it
  runs is the one its lockfile pins. A hosting platform pins one builder
  and one runtime tag.
- `publish.yml`: only when the owner runs it (`workflow_dispatch`, on `main`
  or a maintenance branch `release/*`), see "Releases" below.

Every workflow has `permissions: contents: read` at the top; only
`publish.yml`'s jobs add `id-token: write` (npm trusted publishing and
provenance) and
`contents: write` (creating the releases and their tags, with
the templates attached). Secrets are
never used by a workflow that runs for pull requests, and none uses
`pull_request_target`.

## The host seam and the browser runtime

The library runs on two platforms: Node on an instance, and a dedicated
browser worker, where Studio previews an app without a server per customer
(studio ADR 0010). Everything that differs between them is one interface,
`Host` in `packages/kamubase/src/host.ts`, reached through `host()`; the
rest of `src/` is plain TypeScript over Web APIs (fetch, Request/Response,
Web Crypto, streams, URL) and runs unchanged on both.

- **What the host covers**: the environment (`env`), serving
  (`serve`: Node's HTTP server, or the worker's request bridge), the stop
  signal (`onStop`), a per-request value (`requestContext`: the request's
  language), SQLite (`openDatabase`, a `DatabaseSync` with node:sqlite's
  API), the SQL box (`runReadOnlySql`), snapshots (`snapshot`) and CSV
  exports (`spool`), small files (`files`: migrations, assets, the data
  folder) and `app.storage`'s bytes (`localFiles`), SMTP (`smtp`),
  Litestream's status (`litestreamLastSync`), SNS signatures
  (`verifyCertificateSignature`), synchronous SHA-256 and HMAC
  (`crypto`; Web Crypto is async only), `gzip`/`deflate`, `isIP` and
  `path` (a `file:` URL's path). Timers are not in it: core unrefs them
  with `timer.unref?.()`, which a browser's numbers do not have.
- **The Node host** (`src/node/`: `host.ts`, `smtp.ts`, `sqlworker.ts`,
  `install.ts`) is the behaviour of before the seam: node:sqlite on the
  volume, the SQL box in a child process killed at its time limit,
  snapshots and exports through files on the volume, SMTP sockets,
  Litestream's unix socket. `src/index.ts` imports `./node/install.ts`
  first, so importing `@kamubase/core` on Node installs it; nothing else
  changes for apps.
- **Rules for core code**: only `src/node/` imports `node:*` (or
  `@hono/node-server`) for values, or uses `process`, `Buffer`,
  `NodeJS.*` or `require`. Type-only imports are fine everywhere (they
  are erased; the browser's SQLite implements node:sqlite's API, so
  `DatabaseSync` stays the type). Never call `host()` while a module
  loads (at its top level): the browser runtime is imported first and
  its host installed at boot. Something new that needs Node is a method
  on `Host` with both implementations. The lint is `coreProblemsIn` in
  `build/platform-rule.mjs`, run by `test/platform-rule.test.ts` over
  `src/` minus `src/node/`; the browser build also stops on any `node:*`
  import, the library's or a dependency's.
- **The browser host** (`packages/kamubase/browser/`, not in the npm
  package): SQLite WASM (`@sqlite.org/sqlite-wasm`, oo1 API) in OPFS
  (opfs-sahpool) when the preview persists, else a named memdb; the SQL box
  on a second read-only connection in the same worker with the same
  authorizer and value length limit (`src/sqlbox.ts`, shared with Node's
  child), stopped at the time limit by SQLite's progress handler;
  snapshots (VACUUM INTO a memdb) and CSV exports in memory; the file tree
  given at boot (the library's files and the repo's), with the data
  folder's writes in memory; `app.storage` in OPFS or memory; SHA-256 and
  HMAC from `@noble/hashes`; mail never sent but kept in an outbox
  (`browserRuntime.mail()`, `onMail`) for the editor to show; no gzip
  (assets go uncompressed); the request context as a plain value, right
  because the runtime answers one request at a time. What needs a server
  throws `NotInPreview` (exported): the customer's own SMTP server
  (`own-mail`), Amazon SNS feedback (`sns`) and Litestream
  (`replication`); the app's error handler answers it with a 501 page or
  JSON (`code: "not_available_in_preview"`) in the request's language.
- **The browser runtime** (`packages/kamubase/browser/build.ts`, `pnpm
  build:browser` after `pnpm build`) builds `browser/dist/`: `runtime.js`
  (the library with the browser host and its dependencies, one ES module,
  about 1.8 MB; `runtime.js.LEGAL.txt` the bundled licences),
  `sqlite/index.mjs` and `sqlite/sqlite3.wasm`, `library-files.json` (the
  library's `package.json` and `public/` by their place in the worker's
  file tree, `/node_modules/@kamubase/core/...`; each library file's
  `import.meta.url` is built as its path there) and `manifest.json`
  (version, sizes, SHA-256). `--tar <file>` packs it. `runtime.js` exports
  the whole library plus `browserRuntime`: `boot({ env, files, persist?,
  sqliteUrl?, frameAncestors?, onMail?, cookies?, agentCookies? })`, `handle(wireRequest)` (one
  request at a time), `mail()`, `clearCookies(jar?)`, `cookies(jar?)` (the jar's
  pairs, which the next worker's `boot({ cookies })` takes over, so a
  restart after a code change keeps the visitor signed in), `stop()`. Two
  cookie jars: `user` (the default, every request from the preview's pages)
  and `agent` (a wire request with `jar: "agent"`: the editor's agent calling
  a route or `/mcp`, so signing in as a seed user there never replaces the
  visitor's session; `agentCookies` carries it across a restart). A worker
  imports `runtime.js`, boots it, then imports the repo's bundle (its own
  TypeScript bundled with `@kamubase/core` pointing at `runtime.js` and
  each file's `import.meta.url` as `file:///<path in the repo>`), whose
  `app.listen()` hands its handler over.
- **What is core's and what is Studio's.** Core owns "runs in a browser":
  the host, SQLite WASM, and two things the spike proved must sit in the
  worker that runs the app, so they are in `runtime.js`: Request and
  Response constructors that keep forbidden headers (Host, Origin, Cookie,
  Set-Cookie; a browser's drop them, and the library and its dependencies
  build their own), installed by `boot`; and the cookie jar (a Set-Cookie in
  a service worker's response never reaches the browser's jar), in
  `handle`. Studio owns the shell page, the service worker, the worker's
  message protocol with the editor, bundling the repo (esbuild WASM) and
  which origins may frame the preview (`frameAncestors`).
  `test/browser/` has minimal stand-ins of those for the smoke test.
- **Release asset**: the publish workflow attaches
  `kamubase-browser.tar.gz` (the `browser/dist/` above) to each
  `@kamubase/core@X.Y.Z` GitHub release, next to the templates.
- **Smoke test** (`pnpm test:browser`, in CI's e2e job and before a
  release): `test/browser/smoke.browser.ts` generates a talk repo, bundles
  it, and in headless Chromium boots it on the built runtime, signs up and
  in, posts and reads a comment, signs a superadmin in by the outbox's
  link, runs the SQL box (and is refused a hidden table), downloads a
  snapshot and a CSV export, and after a reload (a new worker on the same
  OPFS) finds the account and the comment. It runs on
  `http://preview.localhost:<port>` (like Studio's preview in development),
  signs another user in and out in the agent's jar while the visitor stays
  signed in, and calls `/mcp` with a platform token the shell signs, the key
  set served by the service worker to the app's worker. Any console or page
  error fails it.

## Packages and customer repos

One package is public on npm: `@kamubase/core` (the library, directory
`packages/kamubase/`, which keeps its old name). Installing it needs no
token. It carries a copy of the root `LICENSE` (`test/packages.test.ts`
keeps the copy and the manifest in step). The blueprints are not packages
(`@kamubase/comments`, `@kamubase/courses` and `@kamubase/newsletter`,
published up to 0.2.0, are not released any more). A customer backend has
its own small repo that depends on `@kamubase/core` alone.

- **The customer repo** is generated by `scripts/repo-template/generate.ts`,
  the one definition of its file set: `templates/base/` (src, migrations,
  public, tsconfig, README) with the blueprint of its app id copied in
  (see "Blueprints"; the blueprint's `server.ts` replaces the base's
  `src/server.ts`), package.json with `@kamubase/core` pinned exactly,
  `kamubase.json`, `pnpm-workspace.yaml` (`minimumReleaseAgeExclude:
  "@kamubase/*"`), `.npmrc` (`@kamubase:registry=https://registry.npmjs.org/`,
  no token), `.gitignore`, `test/boot.test.ts` and the coding agents'
  `AGENTS.md` (`scripts/repo-template/AGENTS.md`, `%%NAME%%` filled per
  app). The release of core resolves `pnpm-lock.yaml` for each app id at
  that version and attaches `{app, version, files}` as `<app>.json` to
  the GitHub release (`version` is core's). A platform fetches it and fills
  `{{siteName}}` and `{{repoName}}` (`renderTemplate` is the exact
  substitution). Not in the file set, on purpose: no workflow, no
  Dockerfile (nothing in the repo builds or deploys; a Dockerfile would be
  a second build that drifts from `build/`) and no `fly.toml` (the
  platform configures the machine).
- **App ids and templates** (what a platform asks for, unchanged from
  before blueprints): `talk` (the comments blueprint, `talk.json`), `lms`
  (courses, `lms.json`), `news` (newsletter, `news.json`), `chat` (the
  website assistant, `chat.json`, since 0.9.0) and `base` (the
  empty app, `base.json`). The same id is `appType` in the repo's
  `server.ts`, so `/.well-known/kamubase` and `/mcp` report it as before.
  The newsletter's template is several MB larger than the others: it
  carries its prebuilt editor.

### Releases

`@kamubase/core` has its own semver version and is released when it
changed (Changesets, `@changesets/cli`; config in `.changeset/config.json`).
Up to 0.2.0 four packages were released (in lockstep until 0.2.0); from
0.3.0 core alone is.

- **A changeset per change** a user of core would notice, committed with
  the change: `pnpm changeset`, or a file `.changeset/<any-name>.md` by
  hand. Bump: patch for fixes, minor for features and, while on 0.x,
  anything breaking; major only after 1.0. A tooling change that alters no
  published file needs none, and neither does a change to a blueprint
  alone: blueprints are not released on their own (a changed blueprint
  reaches new repos with the next core release; existing repos keep their
  copy).

      ---
      "@kamubase/core": minor
      ---

      ### Breaking

      - `createApp` takes `roles` as objects with a `label`; plain strings are refused.

- **Release notes and their headings.** A hosting platform reads the
  `### Breaking` and `### Security` headings of a release's notes to flag
  an update. A changeset's summary is either plain text, which lands under
  the heading of its bump (`### Breaking` for major, `### New` for minor,
  `### Fixes` for patch), or starts with one of `### Breaking`,
  `### Security`, `### New`, `### Fixes` and is taken as it is. So a
  breaking change on 0.x (a minor bump) must start with `### Breaking`, and
  a vulnerability fix with `### Security`. `scripts/changelog.ts` is the
  changelog generator, and `pnpm version-packages` groups each new
  CHANGELOG.md section under those headings in that order. The GitHub
  release's notes are that section verbatim.
- **Tags and assets** (what a platform reads): one GitHub release per core
  version, tag and title `@kamubase/core@<version>`, created by the
  workflow at the released commit, with all five templates attached
  (`talk.json`, `lms.json`, `news.json`, `chat.json`, `base.json`), each depending on
  that version, and `kamubase-browser.tar.gz`, the browser runtime of
  that version (see "The host seam and the browser runtime"), and the
  type bundles `kamubase-types-<platform>.tar.gz` (linux-x64 and
  linux-arm64) with their manifests `kamubase-types-<platform>.json`
  (see "Type bundles" below). A release of an older line (below npm's `latest`) is not
  marked as GitHub's latest release, and on npm it gets the dist-tag
  `release-<major>.<minor>` (0.x) or `release-<major>`, so npm's `latest`
  never moves back.
- **The workflow** (`.github/workflows/publish.yml`) runs only when the
  owner runs it (`workflow_dispatch`) on `main` or on a branch `release/*`;
  pushing a commit or a tag publishes nothing. On the commit it runs on, it
  refuses pending changesets, runs typecheck, `pnpm test`, `test:repo`
  with the images and `test:browser`, publishes core if its version is not on npm (`pnpm
  pack`, then `npm publish --provenance --access public --tag <latest or
  release-x.y>`, trusted publishing, no token), waits until npmjs serves
  it, then, if the version has a CHANGELOG.md section and no release yet,
  makes every template against npmjs, checks a repo from each installs,
  typechecks and passes its test, builds the type bundles and the browser
  runtime, and creates the release with the templates, the type bundles
  and the runtime attached. Not `changeset publish`: it would publish under
  `latest` and through pnpm, not npm's trusted publishing. Versions are
  immutable; a re-run (run the workflow again on the same branch) only
  adds what is missing. 0.2.0 has no CHANGELOG.md section, so it gets no
  release here.

- **Type bundles** (`scripts/types-bundle.ts`, `test/types-bundle.test.ts`):
  everything `tsc --noEmit` needs to typecheck an app made from that
  version's template with no network, for a platform's save check (Studio's
  studio-check has no egress and installs these instead of running npm, so
  a core release needs nothing added there). Built from the release's
  `base.json`: `node_modules/` with `@kamubase/core`, what its types import
  and `@types/node` at exactly the versions of the template's
  `pnpm-lock.yaml` (installed flat, no scripts), pruned to `.d.ts`/`.d.mts`/
  `.d.cts` and `package.json` files (about 12 MB); `typescript/`, the
  `lib/` of `@typescript/typescript-<platform>` at the lockfile's
  TypeScript (the native tsc and its lib files, checked against the
  registry's integrity); and `manifest.json` (`{format, core, typescript,
  types_node, platform}`). A gzipped ustar tar, reproducible, no links.
  The `.json` asset is that manifest plus `asset`, `size` and `sha256`
  (hex, of the .tar.gz). An app's files in a folder beside `node_modules/`
  find it by walking up, and `typescript/tsc --noEmit -p tsconfig.json`
  there is the release build's typecheck. Releases from before bundles
  existed get theirs with `node scripts/types-bundle.ts backfill <version>
  --out <dir> --upload` (builds from that release's `base.json`, then
  `gh release upload`, which never replaces an asset).

To release (the release skill, `.claude/skills/release/SKILL.md`, does steps
1 to 3):

1. The changesets are on `main`, CI green (`pnpm changeset status` lists
   what would be released).
2. `pnpm version-packages`: runs `changeset version` (the version,
   CHANGELOG.md, deletes the changesets) and groups the new section. Review
   the version and section, commit ("Version packages: ..."), push to
   `main`, wait for CI.
3. The owner runs the workflow: Actions > publish > Run workflow on `main`
   (`gh workflow run publish.yml --ref main`).

**A security patch for an older line** (core is at 0.4.x, the fix must
also ship as core 0.3.x for repos still pinned there):

1. Fix it on `main` and release it there as usual (core 0.4.1).
2. Cut a maintenance branch from the line's last release:
   `git switch -c release/core-0.3 @kamubase/core@0.3.<n>`.
3. Cherry-pick the fix, add a changeset `"@kamubase/core": patch` whose
   summary starts with `### Security`, run `pnpm version-packages`, commit,
   push the branch and wait for CI on it.
4. The owner runs the workflow on that branch (`gh workflow run publish.yml
   --ref release/core-0.3`). It publishes core 0.3.1 under the dist-tag
   `release-0.3` (`latest` stays 0.4.1) and creates the release
   `@kamubase/core@0.3.1` with its templates, not marked latest.

The maintenance branch stays for the line's next patches; its CHANGELOG.md
sections live on that branch (the GitHub release has them too). Never edit
a `version` by hand, never run `changeset publish` or push a release tag by
hand.

### Publishing from a customer repo

Contract for a hosting platform. A customer repo goes live only through the
platform's publish: pushing deploys nothing, and any earlier publish can be
put back (rollback; migrations stay applied). The platform pins two images
from `build/`:

- `builder-<sha12>` (`build/Dockerfile`, `build/build.sh`): one throwaway
  machine per publish. It gets four URLs presigned for that publish only
  (`KAMU_SOURCE_URL`: the repo at the commit as a `.tar.gz` with one top
  directory; `KAMU_PACKAGES_URL`: the `@kamubase` package bundle;
  `KAMU_LAYER_URL` and `KAMU_RESULT_URL`: upload slots for the layer and
  `result.json`) and no platform, git or registry token. Steps: `source`,
  `rules` (`build/platform-rule.mjs` on `src/`, before any code of the repo
  runs), `install` (`build/kamu-packages.mjs` checks the bundle's tarballs
  against the lockfile's integrity and puts them in the pnpm store, then
  `pnpm install --frozen-lockfile` takes them from there and everything
  else from npmjs), `typecheck` (`tsc --noEmit -p tsconfig.json`), `build`
  (`pnpm run --if-present build`; a generated repo's builds `public/site.css`
  with Tailwind), `test` (the repo's own `pnpm run --if-present test`, at
  most 10 minutes, after the build so it serves what ships; a generated
  repo's boots the app), `package` (a fresh production install, `/app` as one `.tar.gz`).
  `result.json` is `{"ok": true}` or names the failed step with the last
  lines of its output, for the platform to show.
- The same image in **update mode** (`KAMU_MODE=update`) moves a repo to
  another version of `@kamubase/core` without building it (the
  blueprints' code in the repo is the customer's and is never touched):
  `KAMU_SOURCE_URL`, `KAMU_UPDATE_VERSION` (x.y.z, a version of
  `@kamubase/core`), `KAMU_FILES_URL` (upload slot) and `KAMU_RESULT_URL`.
  Steps `source`, `rules`, `bump` (`build/bump.mjs`: `@kamubase/core` in
  `package.json` to that exact version; a repo without it fails), `lock` (`pnpm install --lockfile-only --ignore-scripts`, then
  `pnpm update --lockfile-only "@kamubase/*"`, against the registry the
  repo's `.npmrc` names; nothing installed or run), then it puts
  `{"package.json": "...", "pnpm-lock.yaml": "..."}` to `KAMU_FILES_URL`.
  The platform commits the two files to a version branch and publishes it as
  any other: the publish build installs, typechecks, tests and builds the
  new version, and the health check decides. Same result.json. No package
  bundle: the lockfile does not exist yet, so `lock` reads the public
  registry.
- `runtime-<sha12>` (`build/runtime.Dockerfile`): the platform adds the built
  `/app` as one layer on it and keeps its config (entrypoint
  `/kamu-runtime/kamubase-start`, command `node src/server.ts`), so the
  image's shape is the platform's.

The bundle (`{"packages": [{name, version, integrity, tarball: <base64>}]}`)
keeps every credential out of the build machine, which runs the customer's
code, and makes the `@kamubase` packages the build uses exactly the ones the
lockfile pins. With the packages public, a platform can fetch the tarballs
from npmjs anonymously. A customer repo therefore needs `package.json`, a
committed `pnpm-lock.yaml`, `tsconfig.json` and `src/server.ts`.
`build/platform-rule.mjs` is the one definition of the platform rule;
`test/platform-rule.test.ts` uses it too.

### Tests

`test/repo-template.test.ts` (in `pnpm test`) checks the file set of each
app id (the blueprint in its folders, `kamubase.json`, core alone in
`package.json`), and `test/packages.test.ts` the published manifest and
that the blueprints stay private. `pnpm test:repo` packs core with `pnpm
pack`, serves it from a local registry (`test/repo/registry.ts`, named in
`.npmrc` as npmjs is in a real repo), and for each app id resolves the
lockfile, then (1) installs `--frozen-lockfile`,
typechecks and runs the repo's own `pnpm test`, as a developer would, and
(2) with the registry stopped, runs `build/build.sh` itself on the repo's
archive and the package bundle behind presigned-URL stand-ins
(`test/repo/bucket.ts`), boots the resulting layer with `node src/server.ts`
and checks `/healthz` (and the comments' widget script, copied in with the
blueprint); a tampered bundle must fail at `install`, a failing
customer test at `test`. Update mode is run against the local registry: a
repo with another version and no lockfile gets the version and a lockfile a
frozen install accepts; a version not in the registry fails at `lock`. With
`KAMUBASE_TEST_DOCKER=1` it also builds the builder and runtime images and
runs the same build and the composed image in Docker. Local tarballs rather
than a dev publish, so the code here is tested before anything exists in the
registry.

## Running an instance by hand

Any host that runs a container with a volume at `/data` and port 8080 can
run an instance from the root `Dockerfile`; set `KAMUBASE_URL` to the one
hostname it answers on. That image is the empty app; for a blueprint,
render its template (`scripts/repo-template/generate.ts`) and build that repo.
`templates/base/fly.toml` is an example for Fly.io, with placeholders for
the app name and hostname:

    fly deploy . --config templates/base/fly.toml --dockerfile Dockerfile --ha=false
