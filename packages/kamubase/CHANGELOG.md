# @kamubase/core

## 0.10.0

### New

- The control panel has an Agents page (`/_/agents`): every superadmin's connected agents with who approved each, a short guide to connecting Claude, ChatGPT or Claude Code, and the tools an agent can use by area. A superadmin can remove another superadmin's agent there (audited with whose it was); the account page now only links to it.

### Fixes

- The `chat` app's admin pages: contact messages get a readable column with the conversation link on its own line, the overview labels every status row, shows the cost in euros, the open unanswered questions and two figures to a row on a phone, and the unanswered list's tabs show counts. Documents show their headings and a fold that says show or hide, dates and language names follow the page's language, the install code wraps on a phone, and the preview marks Install in the sidebar and keeps its note clear of the widget.
- `kamubase.json` in a repo now means the release a blueprint copy was last brought up to: a coding agent that imports a later release's blueprint changes into the repo sets `from` to that release. The repo's `AGENTS.md` says how.
- Control panel fixes: removing a superadmin works again (the add form no longer wraps the table, and the last or platform-named superadmin shows no remove button), table cards on a phone keep each label beside its value without overlap, and the Users and Audit filters sit on one row. Also tidier tables and cards: a table's rows give the id column no more room than others, the backup page shows the same database size as the overview, empty cells and empty days show a dash or nothing instead of a full-looking bar, the schedules list names its time zone once, the phone's page strip scrolls to the current page, and links in tables look like links.
- The control panel is now fully in Swedish, with clearer wording in all three languages and sizes shown in the page's number format.

## 0.9.3

### Fixes

- The `chat` app's own front page is static: its heading, texts and colours no longer come from the assistant's settings in the database, so the editor's preview (which runs on test data) shows the same page as the live app. The texts are `front` in `src/assistant/text.ts`; the name, greeting, colour and suggested questions set at run time show in the chat. The test data no longer sets a colour of its own.

## 0.9.2

### Fixes

- The `chat` app (assistant blueprint) sends the provider's own request fields from `ASSISTANT_LLM_OPTIONS` (a JSON object, as a secret or a plain variable) with every request to the language model. It is how a model that thinks by default is told not to, which DeepSeek's API needs with tools: `{"thinking":{"type":"disabled"}}`.

## 0.9.1

### Fixes

- The `chat` app (assistant blueprint) reads the language model's address and name also from secrets named `ASSISTANT_LLM_URL` and `ASSISTANT_LLM_MODEL`, so an instance on a hosting platform that sets only secrets can use an API other than OpenAI's.

## 0.9.0

### New

- A new app, `chat` (the `assistant` blueprint, `chat.json`): an AI assistant for a business's website. The site embeds a chat widget with one script tag; answers come only from the business's own documents and the pages of its site read on request, in the language the business sets; a question the content cannot answer is said so, recorded for the owner and met with the contact details. A superadmin's agent keeps the content and settings in a draft, tests it against saved questions and publishes or rolls back (`assistant_*` tools). The app's own code can add tools: for anyone (a calculation), and for a signed-in visitor's own records, where a change is made only by the visitor's press of a confirm button. A visitor can leave the staff a message the assistant drafted. Spending has a daily budget per visitor and for the whole assistant, and a monthly one. The language model is any OpenAI-compatible API by the business's own key (`ASSISTANT_LLM_KEY`, `ASSISTANT_LLM_URL`, `ASSISTANT_LLM_MODEL`). A tool's input can now also be a list of texts or whole numbers (`type: "array"`).

## 0.8.2

### Fixes

- Asking for a sign-in link to an address that already got its limit (3 in 15 minutes, 5 on the control panel) now answers 429 with Retry-After, and the sign-in page says when to try again ("Yritä uudelleen 12 minuutin kuluttua."), instead of answering as if a link was sent. Only requests that went through count: a refused one (such as a malformed body) no longer uses up the address's links.

## 0.8.1

### Fixes

- Signing in works in a preview in Firefox: the browser runtime gives requests the body stream Firefox leaves out, so sign-in no longer answers 400 "expected object, received undefined".

## 0.8.0

### New

- The browser runtime keeps a second cookie jar for an editor's agent: a request with `jar: "agent"` signs in and out without touching the visitor's own preview session (`cookies("agent")`, `clearCookies("agent")`, `boot({ agentCookies })`). The default stays the visitor's jar.

### Fixes

- An alert's buttons sit on one row again instead of one per row.
- In the browser runtime, the platform's agent tokens work: the key set is fetched with the browser's fetch called correctly (it failed with "Illegal invocation"), and `KAMUBASE_PLATFORM_JWKS_URL` may be the preview's own http origin (such as `http://d-<id>.localhost:5190`), which its service worker answers. On an instance the key set stays https (http only to localhost).
- The control panel no longer warns on the overview and the account page about the platform agent's access: no platform agent uses it yet. The setting stays at `/_/platform-agent`, linked from Settings.

## 0.7.0

### New

- `/mcp` takes the hosting platform's signed tokens for a superadmin (Kotisivukamu Studio's agent) when `KAMUBASE_PLATFORM_JWKS_URL` and `KAMUBASE_PLATFORM_ISSUER` are set, within a per-app access setting at `/_/platform-agent` (full by default, per area none/read/write, or off) with a notice in the control panel.
- The public pages' header has an account area: a sign-in link, or one menu with the account page, the admin area for role-holders, the languages and the sign-out. The app's `publicShell` gets the signed-in `user` and `admin` to draw its own, the account page uses the header layout, and `renderPage` takes ES modules (`modules`).

### Fixes

- New LMS apps get reworked course pages: one shared column, lesson markers, a lesson list beside the lesson, and tidier teacher pages with real file pickers. Each core release also carries a type bundle (`kamubase-types-<platform>.tar.gz`) for a hosting platform's save-time typecheck.
- The public pages' header keeps one width on every page (`--kb-width-site`, 64rem) instead of following the page's column, so it no longer jumps between the account page and an app's wider pages.

## 0.6.1

### Fixes

- The control panel's Users and roles page says so when the app declares no roles, and where roles are defined, instead of showing no way to give one.

## 0.6.0

### New

- The public pages are the app's own code: a new repo has the front page and sign-in, the account page, privacy and terms, and the header and background around every public page in `src/site/`, with the sign-in's browser script in `public/site/sign-in.js`, all ready to edit. They are built on the library's API like any app's pages: `createApp({ publicShell })` for the header and background, `app.termsPending(user)`, `app.signInOptions`, `app.intro(lang)`, `app.accountDeleteNotes(lang)`, `safeNext`, and the sign-in endpoints. The control panel and the agents' pages keep the library's look.

### Fixes

- The front page's background no longer moves: the turning rings are gone, which could make the page stutter in a busy browser.

## 0.5.1

### Fixes

- The front page's turning rings no longer repaint the whole background every frame: each ring is its own layer that the browser rotates on the GPU. The animation stuttered and kept the CPU busy, especially in Firefox and in an editor's preview.
- The repo guide (`AGENTS.md` in a new app repo) says how to keep motion light: animate `transform` and `opacity` only on HTML elements or whole SVGs, no moving blurs, no endless script loops.

## 0.5.0

### New

- The library runs in a browser worker as well as on Node: everything that differs between the two is one host interface (`src/host.ts`), with the Node host in `src/node/` and a browser host over SQLite WASM. Each release attaches `kamubase-browser.tar.gz` (the browser runtime: `runtime.js`, SQLite WASM, the library's files) for an editor's preview of an app. Nothing changes for apps on Node.
- `NotInPreview` is exported: what the browser runtime cannot do (the app's own SMTP server, Amazon SNS feedback, Litestream) throws it, and the app answers with a 501 that says so.

### Fixes

- The browser runtime applies `KAMUBASE_DEV_SEED` although the preview's URL is not local: the check that keeps the seed off instances applies to Node only.
- The control panel and the admin area have the language dropdown in the top bar beside the user menu, as on the platform dashboard, instead of inside the user menu.

### Features

- Browser runtime: `browserRuntime.cookies()` and `boot({ cookies })` carry the cookie jar into the next worker, so the editor's restart after a code change keeps the visitor signed in.
- `KAMUBASE_DEV_SEED` names an SQL file (a repo's `dev/seed.sql`) that runs once on an empty database, after the migrations, for local work and the editor's preview; it is refused unless `KAMUBASE_URL` is local. The repo templates get a `dev/seed.sql` with made-up users, roles and sample rows, `pnpm dev` applies it and `pnpm db:reset` deletes `data/`.

## 0.4.0

### Breaking

- An app speaks Finnish and English by default, chosen per visitor: `KAMUBASE_SITE_LANGS` (a comma list, default `fi,en`, the default language added when it is another) names the languages, and `KAMUBASE_SITE_LANG` stays the default among them (it must be one of a given list). A visitor whose browser asks for English now gets the library's pages in English, with a language switch. `KAMUBASE_SITE_LANGS=fi` keeps an instance in one language, with no switch.
- `app.ui` follows the language of the request being served (in a scheduled job, the default) instead of always the site's; `ui.lang` says which. `site.lang` is the default language, no longer the only one. A `Ui` made by hand needs `lang` and `langSwitch`.

### New

- Each request is answered in one of the site's languages, first that applies: a client script's own `KB-Lang` header, the visitor's choice (the `kb_lang` cookie, `__Host-kb_lang` on https), the signed-in person's saved language (the user's; under `/_/` the superadmin's), the browser's `Accept-Language` (best supported match, a region counts as its language), else the default. Values the site does not speak are passed over. `<html lang>` follows it. Cacheable HTML and JSON answers carry `Vary: Cookie, Accept-Language, KB-Lang`. Agents' tools (`/mcp`) always answer in English.
- `createApp({ auth: (helpers) => ... })`: `helpers.lang()` is the language of the request being served, for an app's own sign-in mail.
- `app.lang(c)`: the request's language, for an app's own texts (`TEXTS[app.lang(c)]`). `app.userLang(user | email)`: the language of mail to a user (saved, else the default). `app.langSwitch(c, next?)`: the switch for a page of the app's own. `Dictionary<Texts, Langs>` types a dictionary so that a key missing in one language is a type error (`satisfies Dictionary<Texts, "fi" | "en">`); `LANG_NAMES`, `LANG_LOCALES`, `resolveLang`, `acceptLanguage`.
- The language switch: `POST /_kamubase/lang` with `lang` and `next` (a form, or JSON) sets the cookie for a year, saves the language to the signed-in user's and superadmin's accounts, and goes back to `next` (this instance's own path only). This instance's own pages only (the exact Origin). It shows in the top corner of the front door, the profile page, the control panel's door and the focus pages, in the top bar of `page` layout pages, and in the user menu of the admin shell and the control panel (`data-kb-lang`, posted by ui.js); compact, no inline script, only with more than one language.
- Users and superadmins have a saved language (`_kamubase_user_state.lang`, `_kamubase_superadmins.lang`, added to existing tables at start): a user's is the page's language when the account is made, then their choice.
- Mail goes in the recipient's language: the sign-in link and code (both pools) in the language of the page they were asked on; the rest (a role given, a password sign-in notice, two-step sign-in and password changes, a superadmin added) in the recipient's saved language, else the default.
- `createApp({ defaultIntro })` shows the front door's intro in the page's language; `KAMUBASE_SITE_INTRO` and the other site settings are content and stay as written.
- A blueprint may say which languages it has texts in (`defineBlueprint({ langs: ["fi", "en"] })`); an instance set to speak another stops at the start, naming the blueprint and the language.
- Labels an app hands the library are one text or one per language (`Localized`, `{ fi, en }`) and show in the request's language: `addPlace` label and text, `addSetupStep` label and text, `addExport` label and description, `addUsage` label, `onUserDelete` note, `addAuditLabels` words. `localized(TEXTS, (t) => t.x)` and `localizedRecord(TEXTS, (t) => t.audit)` build them from a dictionary; `textOf(value, lang)` reads one.
- The `languages` icon.
- The control panel's sign-in (`/_/` signed out) is built like the front door, on a background of its own (layout `panel`: a cooler, darker drafting grid, the lock mark and "Hallintapaneeli" above the card) so it is never taken for the audience's door. Two tabs (Basecoat's, by keyboard too): "Linkki tai koodi" and "Salasana". The two-step sign-in step (`/_/two-factor`) has the same look.
- The control panel's sign-in mail carries a six-digit code next to the link (Better Auth's email-otp plugin, as on the users' door: hashed, valid 5 minutes, 3 tries per code, used once). The door then asks for it in six boxes (paste-proof, kept over a reload and back/forward), for when the link would open in another browser. A sign-in by the link or the code spends every link and code still out to that address. `POST /_/auth/sign-in/email-otp` answers every refusal alike (400 `INVALID_OTP`), member or not, and has its own limits (`control panel sign-in code` per address, durable; `control panel sign-in code request` per client). Two-step sign-in still follows every path; the audit says `code`. A confirmation link (`/_/reauth`) is mailed without a code.
- A wrong password on the control panel's door says that the address or the password is not right.
- The language switch is a small dropdown: the languages icon and the current language, opening a menu of the languages.

### Fixes

- The front door no longer links to the control panel: the audience has no use for it, and superadmins know its address (`/_/`). An app without users still shows the way there, as it is that app's only sign-in. The control panel's door links back to the front door as "Kirjaudu käyttäjänä".
- The control panel's SQL page (`/_/sql`) is one piece: the tables are a sidebar of their own next to the main navigation, in its look (a search over tables and columns, a table's name runs it, its columns with their types open under it and go into the query at the cursor, the column count is read out as "9 saraketta"). On phones a "Taulut" button opens the list in a sheet. The editor, the Run button (the theme's primary), history and CSV download share one look, and the result is the same table as on the Tiedot page (row numbers, numbers right-aligned, NULL, sideways scroll, copy as TSV). The intro paragraph is gone; an error is one line, "Kysely epäonnistui: ...", and a cut result says "Näytetään 1000 ensimmäistä riviä".

## 0.3.0

### Breaking

- The design system is Tailwind 4 with Basecoat (shadcn/ui's components as CSS classes, MIT, vendored at 1.4.5). `/_kamubase/ui.css` is built with the package and holds Tailwind's utilities used by the core and the blueprints, Basecoat's components and kamubase's own parts; `/_kamubase/basecoat.js` (Basecoat's registry, dropdown menu, tabs and popover scripts) loads on every page before `ui.js`.
- The design tokens are shadcn/ui's: `--background`, `--foreground`, `--card`, `--popover`, `--primary`, `--primary-foreground`, `--secondary`, `--muted`, `--muted-foreground`, `--accent`, `--border`, `--input`, `--ring`, `--destructive`, `--radius`, `--sidebar-*`, `--chart-*` (oklch), plus kamubase's `--success` and `--warning`. The old ones (`--bg`, `--surface`, `--surface-muted`, `--text`, `--muted`, `--line`, `--line-input`, `--accent`, `--on-accent`, `--accent-text`, `--accent-soft`, `--danger`, `--sp-*`, `--fs-*`, `--font`, `--radius-lg`, ...) are gone: a customer `site.css` that set them changes nothing now. Dark mode is the class `dark` on `<html>` (set before the page is drawn by `/_kamubase/theme-mode.js` from the system's scheme), not a `prefers-color-scheme` block: a theme's dark colours go in `.dark { }`. `/_kamubase/theme.css` sets `--primary`, `--primary-foreground`, `--ring` and `--sidebar-primary` from `KAMUBASE_SITE_ACCENT`, and `--kb-primary-text` (the accent at 4.5:1 as text).
- `app.ui` keeps its API but writes Basecoat's markup: `.btn` with `data-variant` and `data-size`, `.field`, `.input`, `.select`, `.textarea`, `.card` with `header`/`section`/`footer`, `.table`, `.badge`, `.alert`, `.empty`, `.avatar`, `.breadcrumb`, `.dropdown-menu` (a menu is Basecoat's, no longer `<details class="kb-menu">`), `dialog.dialog` with `closedby="any"` and a `<form method="dialog">` close button, `.skeleton`, `.progress`. Classes such as `kb-btn`, `kb-btn-primary`, `kb-card`, `kb-field`, `kb-input`, `kb-label`, `kb-alert`, `kb-badge`, `kb-tone-*`, `kb-menu`, `kb-dialog`, and the layout helpers `kb-stack`, `kb-row`, `kb-cluster`, `kb-spread`, `kb-grid`, `kb-muted`, `kb-mono`, `kb-hint`, `kb-form`, `kb-sr-only` are gone: use Basecoat's classes and Tailwind utilities (`flex flex-col gap-4`, `text-muted-foreground`, `font-mono`, `sr-only`). The confirm question (`data-kb-confirm`) is Basecoat's alert dialog (`role="alertdialog"`). In-page tabs are Basecoat's `.tabs`; toasts carry `data-tone`.
- Icons are Lucide's (ISC), inline SVG with 2px strokes; the names are unchanged, plus `loader`.
- Of two blueprints' default front pages (`app.pages.get("/")`), the first mounted answers and the others' never do, instead of stopping the start: the courses and the newsletter mount together.
- Comments, courses and newsletter are no longer npm packages but blueprints: code copied into a customer repo (`src/<name>/`, `migrations/<name>/`, `public/<name>/`) and the repo's own from then on. A repo depends on `@kamubase/core` alone; `kamubase.json` records the blueprints it was made from. All repo templates (`talk.json`, `lms.json`, `news.json`, `base.json`) are attached to the core release.
- `createApp({ blueprints })` mounts blueprints made with `defineBlueprint({ name, migrations, roles, agentInstructions, install })` on one app; two that take the same route, role, tool area, tool, scheduled job, rate limit, export or table stop the start with an error naming both.
- The migration ledger records each file as `<folder>/<file>` (`comments/001_comments.sql`, `app/001_notes.sql`): the same file name may appear in two folders, two folders of one name are refused, and a database made by an earlier version (bare names) stops the boot. An app's own migrations go in `migrations/app/`.

### New

- Generated customer repos get Tailwind 4.3.5 (`tailwindcss`, `@tailwindcss/cli`, exact), Basecoat in `src/ui/basecoat/` and `src/ui/site.css` (Tailwind's theme and utilities, Basecoat's tokens and a shadcn/ui theme block), built by `pnpm build` into `public/site.css` (git-ignored), which styles the core's pages and the repo's own. `pnpm test` builds first; the publish build runs `build` before `test`.
- Leaving a page whose save bar shows unsaved changes asks first.
- `app.blueprint(bp)` returns a mounted blueprint's API; `app.onListen(fn)` and `app.onClose(fn)` replace wrapping `listen` and `close`.
- `magicLink` is exported, so an app can word its own sign-in link mail without a Better Auth dependency of its own; `createApp({ auth })` callbacks also get the `site`.
