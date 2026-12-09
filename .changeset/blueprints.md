---
"@kamubase/core": minor
---

### Breaking

- Comments, courses and newsletter are no longer npm packages but blueprints: code copied into a customer repo (`src/<name>/`, `migrations/<name>/`, `public/<name>/`) and the repo's own from then on. A repo depends on `@kamubase/core` alone; `kamubase.json` records the blueprints it was made from. All repo templates (`talk.json`, `lms.json`, `news.json`, `base.json`) are attached to the core release.
- `createApp({ blueprints })` mounts blueprints made with `defineBlueprint({ name, migrations, roles, agentInstructions, install })` on one app; two that take the same route, role, tool area, tool, scheduled job, rate limit, export or table stop the start with an error naming both.
- The migration ledger records each file as `<folder>/<file>` (`comments/001_comments.sql`, `app/001_notes.sql`): the same file name may appear in two folders, two folders of one name are refused, and a database made by an earlier version (bare names) stops the boot. An app's own migrations go in `migrations/app/`.

### New

- `app.blueprint(bp)` returns a mounted blueprint's API; `app.onListen(fn)` and `app.onClose(fn)` replace wrapping `listen` and `close`.
- `magicLink` is exported, so an app can word its own sign-in link mail without a Better Auth dependency of its own; `createApp({ auth })` callbacks also get the `site`.
