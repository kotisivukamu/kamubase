---
"@kamubase/core": patch
---

### Features

- `KAMUBASE_DEV_SEED` names an SQL file (a repo's `dev/seed.sql`) that runs once on an empty database, after the migrations, for local work and the editor's preview; it is refused unless `KAMUBASE_URL` is local. The repo templates get a `dev/seed.sql` with made-up users, roles and sample rows, `pnpm dev` applies it and `pnpm db:reset` deletes `data/`.
