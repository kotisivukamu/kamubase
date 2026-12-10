---
"@kamubase/core": patch
---

### Fixes

- The browser runtime applies `KAMUBASE_DEV_SEED` although the preview's URL is not local: the check that keeps the seed off instances applies to Node only.

### Features

- Browser runtime: `browserRuntime.cookies()` and `boot({ cookies })` carry the cookie jar into the next worker, so the editor's restart after a code change keeps the visitor signed in.
