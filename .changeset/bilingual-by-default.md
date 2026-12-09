---
"@kamubase/core": minor
---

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
