---
"@kamubase/comments": patch
"@kamubase/courses": patch
"@kamubase/newsletter": patch
---

Depends on `@kamubase/core` as a range (`^0.2.0`) instead of one exact version, so a fix released in core reaches a customer repo when its lockfile is next resolved, without a release of this package.
