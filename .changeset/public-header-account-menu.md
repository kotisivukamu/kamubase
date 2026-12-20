---
"@kamubase/core": minor
---

The public pages' header has an account area: a sign-in link, or one menu with the account page, the admin area for role-holders, the languages and the sign-out. The app's `publicShell` gets the signed-in `user` and `admin` to draw its own, the account page uses the header layout, and `renderPage` takes ES modules (`modules`).
