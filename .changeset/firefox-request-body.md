---
"@kamubase/core": patch
---

Signing in works in a preview in Firefox: the browser runtime gives requests the body stream Firefox leaves out, so sign-in no longer answers 400 "expected object, received undefined".
