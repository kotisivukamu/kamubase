# Newsletter (blueprint)

A newsletter for one organisation: one list, double opt-in,
a public unsubscribe page, campaigns written in
[`@kontakto/email-template-editor`](https://www.npmjs.com/package/@kontakto/email-template-editor)
and sent through the customer's own sending account (SMTP or Amazon SES),
like listmonk: not on the platform's mail quota by default. Subscribers are addresses, not
accounts. The only accounts are the editors': an invite-only user pool
(`createApp({ users: "invite-only" })`), so no sign-up surface exists at
all; a superadmin invites an editor by address in the control plane, and
the editor signs in at `/sign-in` by emailed link. Editors hold the
`editor` role (this instance's own pages only); every check for their work
goes through `requireEditor` in `src/newsletter/app.ts`. Editors write, send, manage
subscribers, change the sender's settings and erase a subscriber on
request; exporting everything is the control plane's. Sends, imports,
unsubscribes, erasures and settings changes are in the audit trail.

This folder was copied from the kamubase `newsletter` blueprint when the
repo was made (see `kamubase.json`); it is this repo's own code now, to
change as needed. It is mounted in `src/server.ts` with
`createApp({ users: "invite-only", blueprints: [newsletter()] })`. Its parts:

| Path | What |
| --- | --- |
| `src/newsletter/index.ts` | The blueprint (`newsletter()`): name, migrations, the `editor` role, the agents' instructions, `install`. |
| `src/newsletter/app.ts` | `installNewsletter(app)`: the public pages, the editors' pages, the send loop, the jobs. |
| `src/newsletter/pages.ts`, `sendingpage.ts`, `render.ts` | Pages, the sending setup, rendering a campaign. |
| `src/newsletter/text.ts`, `admintext.ts`, `sendingtext.ts`, `tools.ts` | Words and the agents' tools. |
| `migrations/newsletter/` | Its tables. |
| `public/newsletter/` | `news.css`, `admin.js`, `editor-host.js`, served under `/_news/`. |
| `vendor/newsletter/` | The email editor and its renderer, prebuilt (see [The editor](#the-editor)). Not edited by hand. |

## Pages

Public, in the visitor's language (see [Languages](#languages)): `/` (what this is, the subscribe form, the
editors' sign-in, a quiet link to the control panel), `/subscribe`, `/confirm/:token`, `/u/:token` (GET asks,
POST acts; one-click POST for mailbox providers). Editors, in the admin shell
on the design system's blueprints: `/admin/campaigns` (status tabs, the
list), `/admin/campaigns/:id` (a draft: the editor in a frame, preview, test
to me, a send checklist with a confirm; sending or sent: progress, counts,
the message), `/admin/subscribers` (status tabs, search, pagination, import
in a dialog), `/admin/subscribers/:id` (the subscription,
its consent evidence, delivery reports, unsubscribe, erase),
`/admin/sending` (how mail goes out: provider, secrets by name, test,
rate, DNS checklist, bounces; see Sending), `/admin/settings` (cards that
save on their own: sender, footer, confirmation mail, the form snippet).
`POST /hooks/ses` takes SES's bounce and complaint notifications from SNS.
The admin home shows five first steps
until done; the control plane's `/_/backup` has `subscribers.csv` and
`campaigns.csv`, and its usage page the messages sent per day.

## Data

- `subscribers`: one row per address (`pending`, `subscribed`,
  `unsubscribed`, `bounced`, `complained`). Unsubscribing changes the status
  and keeps the row, so an import (`INSERT OR IGNORE`, pending upgraded,
  nothing else touched) never resubscribes anyone. Two tokens, 24 random
  bytes (base64url) each: `token`, the unsubscribe token, in every campaign
  mail (`/u/<token>` and the List-Unsubscribe one-click URL), which never
  confirms or resubscribes anyone; and `confirm_token`, made fresh for each
  confirmation mail, accepted only while the address is pending or
  unsubscribed and the mail is under 30 days old, cleared when used.
  "Subscribe again" on the unsubscribe page sends a new confirmation mail.
  (Before migration 004 one token did both; links already sent keep
  unsubscribing, and earlier confirmation links no longer confirm.)
- **The public form** (`POST /subscribe`) is limited per client (10 an
  hour) and per network (30 an hour per IPv4 /24 or IPv6 /48), answered
  429 past either. One address gets a confirmation mail at most every 10
  minutes and 3 a day (silently: the page answers the same). Behind those,
  a backstop for the instance: 60 confirmation mails an hour and 5000
  pending sign-ups. A mail the backstop refuses is logged and counted in
  `settings.confirms_refused`; the subscribers page warns the editors for
  a week after the last one, because those people were told to check their
  inbox. Pending sign-ups over 30 days old are forgotten at boot and hourly
  (the scheduled job `forget-unconfirmed`).
  The confirm and unsubscribe buttons are limited loosely (60 per 10
  minutes per client); the mailbox providers' one-click unsubscribe is not.
  Test mails and the DNS check: 20 an hour per editor each. All limits are
  `NEWS_LIMITS` in `src/newsletter/app.ts`; tests change them by name through
  `config.limits`.
  `delivery_event` is the last bounce or complaint the mail service
  reported (a soft bounce is shown, the status stays).
- **Consent evidence** (decided as proportionate): for a form sign-up, the
  page the form was on (`signup_page`, origin and path, never the query),
  the IP that sent the form (`signup_ip`) and the one that confirmed
  (`confirm_ip`, with `confirmed_at`); for an import, the editor who
  vouched for consent (`added_by`). IPs come from `app.clientIp` (Fly's
  proxy header). They live only as long as the row; erasure takes them.
- **Erasure** (`POST /admin/subscribers/:id/erase`, editors): the row and its
  sends are deleted; what stays is `erased_addresses.hash`, a SHA-256 of
  the address with a per-instance salt (`settings.erase_salt`). An import
  refuses a hashed address, so someone who asked to be forgotten is never
  re-added by a list; the person may subscribe again through the form, and
  confirming that removes the hash. The audit row names the id, not the
  address.
- `campaigns`: the editor's document (JSON) while a draft; at send the HTML
  and text are rendered once and frozen with a random `send_key`. `lang`:
  who it goes to (NULL every subscriber; see [Languages](#languages)).
- `subscribers.lang` (migration 003): the language of the page they
  subscribed on; NULL (imports, rows from before) is the default language.
- `campaign_sends`: one row per recipient, written in the same transaction
  that starts the send: `queued`, `sending`, `sent`, `skipped`,
  `uncertain`, `failed`, with the server's `reply` (see Sending).
- `sending`: one row: the transport (`''`, `smtp`, `ses`, `platform`), the
  From address, SMTP host/port/security/user name, SES region and SNS topic
  ARN, the rate (`per_second`, `per_batch`), and the last test (the
  fingerprint it proved, or the provider's error).
- `settings`: one row (sender name, reply-to, footer identity, the
  confirmation mail's text, the mail-event cursor).

## Languages

Finnish and English (`langs: ["fi", "en"]` in `index.ts`). The
subscribers' texts (`text.ts`) have Swedish too, the editors' pages
(`admintext.ts`, `sendingtext.ts`) not yet, so an instance whose
`KAMUBASE_SITE_LANGS` lists `sv` stops at start with an error.

- **Pages** are in the request's language (`app.lang(c)`: the language
  switch's cookie, the signed-in editor's saved language, the browser's
  Accept-Language, else the default `KAMUBASE_SITE_LANG`). That covers the
  front door, `/subscribe`, the confirm and unsubscribe pages, the editors'
  pages and the campaign editor's own UI (`editorDocument(..., lang)` sets
  its locale).
- **A subscriber's language** is the page's when they subscribe on the form
  (or subscribe again from the unsubscribe page), kept in
  `subscribers.lang`. Imports leave it NULL: the default language.
- **Mail.** The confirmation mail goes in the language of the page it was
  asked on. Each campaign mail's library-written parts (the footer's "why
  you get this", the unsubscribe line, the List-Unsubscribe page) are in the
  recipient's own language (NULL: the default). An editor's test mail (of a
  campaign or of the sending setup) is in the language of the page they
  pressed it on; a campaign test's footer is the campaign's language when it
  has one. The confirmation mail's own subject and text, when the editors
  wrote them in the settings, are used as written for everyone.
- **The newsletter rule: a campaign has a language and goes to subscribers
  of that language, or to everyone.** `campaigns.lang` NULL (the default,
  and every campaign made before languages) sends to every subscriber; a
  language sends only to subscribers whose `coalesce(lang, default)` is that
  language. Editors choose it on the draft page ("Kaikille tilaajille /
  Everyone" or each language by name; shown only with more than one
  language); the recipient count before sending, the send itself and the
  agents' tools (`lang`, `all` for everyone) all use the same rule
  (`AUDIENCE` in `app.ts`).
- **Content is not translated.** A campaign's subject and body, the site's
  name and intro, the sender's footer identity are written once, in
  whatever language the editors use. A campaign for English subscribers is
  written in English by the editors.
- **Agents' tools** answer in English (`/mcp` is always `en`), including the
  sending status's reasons.
- **Adding a language:** copy the `en` dictionary in `admintext.ts` and
  `sendingtext.ts` (and in `text.ts` if it has no such language yet),
  translate it, add the language to `NewsLang` and `NEWS_LANGS` in
  `text.ts`; the editor component supports fi, en and sv.

## Sending

**Where mail goes.** A newsletter is the customer's own reputation and
volume, so campaigns and subscription confirmations go through their own
account, `app.mailer` (see AGENTS.md, "The customer's own mail"):

- **SMTP** (nearly every provider): host, port, `starttls` or `tls`, user
  name in the settings; the password is the secret `SMTP_PASSWORD`. The
  library sends the password only to the host, port and user name a
  superadmin confirmed for it in the control plane (Settings); a test or
  send to any other connects nowhere, and the page tells the editor the
  owner must confirm the new server. So an editor cannot point sending at
  a server of their own and press test to capture the password.
- **Amazon SES** (the API): region in the settings; the keys are the secrets
  `SES_ACCESS_KEY_ID` and `SES_SECRET_ACCESS_KEY` (an IAM user with
  `ses:SendEmail` only).
- **Kamumail (platform)**: the earlier path (`app.sendEmailBatch`, bulk lane,
  idempotency keys), only where the mail service accepts bulk mail for this
  sender. A choice, never the default.

The secrets are set in the Kotisivukamu dashboard, which sets them on the
server as env `KB_SECRET_<NAME>` and restarts it; the page shows their names and whether each is set,
never a value. The editors' sign-in links and role invites are the
library's and always go through the platform. Confirmations and a
campaign's "test to me" use the customer's account once sending is ready,
and the platform's mail service before that (confirmations are limited as
under "The public form" above).

**The gate.** Nothing goes to subscribers until a provider is chosen, its
secrets are set, and a test mail to the signed-in editor went through with
the configuration as it is now: the test stores the mailer's fingerprint
(settings, From address, a short keyed hash of each secret's value, never
the value) and the send route, the draft's checklist and the send loop
compare it. Saving the settings or a changed secret closes the gate until
the next test. A failed test shows the
provider's own words (the library takes secrets out of them).

**The loop.** One per instance (`sendQueued()`). It reads the gate,
then takes `per_batch` queued rows (default 100) over one connection, one
message per `1 / per_second` seconds (default 10), rechecks each
subscriber's status (unsubscribed meanwhile: `skipped`), and sends with the
subscriber's own unsubscribe link in the footer of both parts and in
`List-Unsubscribe` + `List-Unsubscribe-Post`. Any refusal of the whole
send (authentication, a 4xx, the gate closed) stops the campaign with the
reason (`campaigns.error`); an editor continues it from the page. A
campaign that was sending when the machine stopped goes on at the next
boot, and the scheduled job `resume-sending` (every 5 minutes) starts the
loop again whenever one is sending and no loop runs, so a machine woken by
the platform's tick (the library's "Scheduled jobs") picks it up too. The
job only starts the loop; the loop is not bound by the job's timeout.

**At most once** (decided). SMTP has no idempotency key, so the loop keeps
its own record: a row turns `sending` (committed to SQLite) in the
transport's `beforeCommit`, right before the final "." of DATA or the SES
request, and `sent` with the server's reply after 250 / 200. Before that
point a crash loses nothing (a server drops a transaction without its
"."). A connection that breaks after it, or an instance that stops in
between (every leftover `sending` row is turned `uncertain` when the loop
starts), leaves the row `uncertain`: it may have arrived, and it is never
sent again. The campaign page counts uncertain rows and says why; a
duplicate in someone's inbox was judged worse than one possibly missing
copy. A 5xx to RCPT is `failed` with the reply (that recipient only). The
platform path keeps `queued` until accepted and relies on the service's
idempotency keys (`news-<send_key>-<subscriber id>`).

**Bounces and complaints.** SES: an SNS topic whose HTTPS subscription
points to `<base>/hooks/ses` and whose ARN is saved on the page; the
library verifies each message's signature against Amazon's certificate,
and only that topic's subscription is confirmed or its notifications
read. Another topic's message is refused before any certificate is
downloaded, a message over an hour old is refused, and a client whose
deliveries fail 10 times in an hour gets 429 for the rest of it. Webhook
bodies are limited to 64 KB, the subscriber import to 6 MiB (the default
is 1 MiB). A hard bounce makes the subscriber `bounced`, a complaint
`complained`, a soft bounce is shown. Plain SMTP has no feedback channel:
the page says bounces are not tracked (a bounce mailbox over IMAP/POP or
another provider's webhook would feed the same `applyEvents`). The platform
choice reads `app.mailEvents` as before. Unsubscribes and erasures call
`pushSuppression(email)`, a no-op until the platform's mail service has a
suppression endpoint.

**Deliverability.** DKIM signing is the provider's. The page's checklist
looks up SPF, DMARC and DKIM (a given selector, or common ones) of the From
domain over DNS-over-HTTPS when asked.

## Agents (MCP)

Every instance serves `/mcp` (the library's, see AGENTS.md "Agents (MCP)"):
for superadmins only, never for editors or subscribers. `src/tools.ts` adds,
on top of the library's tools, the editors' pages as tools, each on the same
operation as the page (`src/newsletter/app.ts`: `searchSubscribers`,
`importSubscribers`, `unsubscribeSubscriber`, `eraseSubscriber`,
`createCampaign`, `saveCampaign`, `sendTest`, `sendChecks`,
`startCampaign`, `resumeCampaign`, `deleteDraft`), audited as the superadmin
with `via` = `agent: <name>`. Two areas (`app.toolArea`), each granted none,
read or write on the approval page next to the library's: `subscribers`
("Tilaajat": `subscriber_*`) and `campaigns` ("Kampanjat": `campaign_*`,
`sending_status`).

| Tool | Scope | Does |
| --- | --- | --- |
| `subscriber_list` | read | by status and a part of the address, newest first, counts per status |
| `subscriber_get` | read | one subscriber with consent (source, sign-up page and IP, confirmation time and IP, added by), delivery event, campaigns received |
| `subscriber_import` | write | `importSubscribers`, only with `consent_confirmed: true` (the owners agreed); never resubscribes; about 60 000 characters a call |
| `subscriber_unsubscribe` | write | `unsubscribeSubscriber` |
| `subscriber_erase` | write, destructive | `eraseSubscriber` (GDPR erasure, the salted hash stays) |
| `campaign_list` / `campaign_get` | read | campaigns with send counts; one with its document and a plain-text preview |
| `campaign_create` | write | `createCampaign` (audited `campaign.create`, also from the page), then `saveCampaign` if content is given |
| `campaign_update` | write | `saveCampaign`: the editor's document and/or subject; audited `campaign.update` (the editor's autosave is not) |
| `campaign_test_send` | write | `sendTest` to the superadmin's own address only (no recipient argument), the test mail limit; `campaign.test` |
| `campaign_delete` | write, destructive | `deleteDraft` (a draft only) |
| `campaign_resume` | write | `resumeCampaign` (a send that stopped) |
| `campaign_send_prepare` | write | `sendChecks`, then the subject, recipient count, preview and a one-time token (10 minutes) |
| `campaign_send` | write, destructive | `startCampaign` with the token: the Send button's path, throttle and send loop |
| `sending_status` | read | the Sending page as data (provider, From, secret names and whether set, ready and why not, the last test, throttle); no changes |

**Sending is two calls.** `campaign_send_prepare` stores a row in
`send_confirmations` (migration 002): the SHA-256 of a random token, the
campaign, the superadmin, SHA-256 of the content (subject, document, footer
identity, From name, Reply-To) and of the recipients (the subscribed ids)
and the expiry. `campaign_send` refuses an unknown, expired or used token,
another superadmin's or another campaign's, and a content or recipient hash
that changed; then `startCampaign` reads both again inside its transaction
(they must be what was hashed) and deletes the token there, so it sends at
most once. A new prepare of the same campaign by the same superadmin
replaces the older token. How mail goes out (provider, credentials,
throttle) has no tool.



## The editor

Two bundles in `vendor/newsletter/`, built with esbuild by the kamubase
repo (`blueprints/newsletter/scripts/bundle.ts`, from
`@kontakto/email-template-editor` 2.13.0, React 19, MUI 5) and copied here
as they are, with their licence notices (`*.LEGAL.txt`). They live outside
`src/` because minified third-party code trips the platform rule's checks.
To change the editor, rebuild them there and copy them over.

- `vendor/newsletter/editor/editor.js`: the editor (React 19, MUI 5) mounted by
  `editor/editor.tsx` in the frame of `/admin/campaigns/:id`. The frame is
  sandboxed (`sandbox="allow-scripts"` and the CSP's `sandbox allow-scripts`):
  an opaque origin, because its canvas shows the campaign's own HTML (Html
  and Markdown blocks, by innerHTML), which must act as nobody. So it has no
  cookie of its own: the campaign page (`public/newsletter/editor-host.js`) loads and
  saves the document through `/admin/api/campaigns/:id` (autosave, and the
  editor's Save) and sends the test for it, by postMessage, at URLs the page
  holds, for messages from that frame with the bridge key in its address.
- `vendor/newsletter/render/render.js`: the package's own `renderToStaticMarkup` and
  `renderToText` for the server, built for the browser platform so app code
  stays free of Node: `react-dom/server.edge`, and `editor/purify-shim.ts` in
  place of DOMPurify (which needs a DOM). The server never uses HTML the
  browser sends; it renders the stored document itself.

MUI's CSS-in-JS (emotion) writes `<style>` tags at run time, so that one page
gets its own CSP (`editorCsp` in `src/newsletter/app.ts`): the library's, plus
`style-src 'nonce-<per request>'` (the nonce is handed to emotion's cache)
and `img-src https: data: blob:` for the mail's images, `form-action
'none'` and `frame-src 'none'`. Scripts stay `'self'` only. The mail preview (`/admin/campaigns/:id/preview`) is a
sandboxed document with `style-src 'unsafe-inline'`, framed by this origin
only.

## Who runs it

The owner (`KAMUBASE_OWNER_EMAILS`, set by the platform) is the instance's
superadmin: they sign in to the control panel at `/_/` by emailed link and
invite editors by address in Users and roles (their own address too, to
edit themselves). The newsletter's user accounts are invite-only: there is
no sign-up anywhere, and an editor signs in at `/sign-in` (the front door's
"Editor sign-in" button) by a link to the invited address. An editor finds
first steps on `/admin` until done, and:

- **Newsletters** (`/admin/campaigns`): new draft, the email editor (saves as
  you type), a test to yourself, preview, the recipients (everyone or one language), send, progress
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
(read only: how mail goes out is changed on the Sending page). Campaign
tools show and take `lang` (`all`: everyone; answers show null). Sending to
the campaign's subscribers takes two calls: `campaign_send_prepare` shows the subject,
the recipient count and a preview and gives a token for ten minutes;
`campaign_send` with that token sends, once, and refuses if the campaign or
the subscribers changed in between. Connected agents are listed on
`/_/account`, where access is removed.
