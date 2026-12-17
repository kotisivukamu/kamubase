---
"@kamubase/core": minor
---

The public pages can be the app's own code: `createApp({ publicShell })` draws the header, footer and background of every public page, and `app.frontDoor(c)` gives a page of the app's own what the front door shows (with `app.accountDeleteNotes` for an account page). A new repo has them all in `src/site/`: the front page and sign-in, the account page, privacy and terms, and the shell, ready to edit. The control panel and the agents' pages keep the library's look.
