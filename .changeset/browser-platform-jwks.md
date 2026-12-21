---
"@kamubase/core": patch
---

In the browser runtime, the platform's agent tokens work: the key set is fetched with the browser's fetch called correctly (it failed with "Illegal invocation"), and `KAMUBASE_PLATFORM_JWKS_URL` may be the preview's own http origin (such as `http://d-<id>.localhost:5190`), which its service worker answers. On an instance the key set stays https (http only to localhost).
