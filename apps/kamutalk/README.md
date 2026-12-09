# @kamubase/comments

Comment sections for a site, on `@kamubase/core`: the widget (`/embed.js`,
`/api/*`), the moderators' pages (`/admin/comments`, pages, install) and
the "comments are waiting" mail. A customer repo depends on this package
(`templates/talk/`, whose README is the customer's guide).

## Shared operations

`src/app.ts` holds the operations every caller uses: `moderate` (approve,
hide, delete; audited), `pendingComments`, `pageComments`, `postComment`.
The widget's API, the moderator page (`src/moderator.ts`) and the agents'
tools (`src/tools.ts`) all call these, so a rule changes in one place.

## Agents (MCP)

Every instance serves `/mcp` (the library's, see AGENTS.md "Agents (MCP)"):
for superadmins only, never for commenters or moderators. kamutalk adds,
on top of the library's tools, all audited as the superadmin through the agent.
They are the area `comments` ("Kommentit", `app.toolArea` in `src/tools.ts`):
the approval page grants it none, read (the two list tools) or write (all six),
next to the library's areas:

| Tool | Scope | Does |
| --- | --- | --- |
| `list_pending_comments` | read | what waits, oldest first, paged by `after` |
| `list_comments` | read | a page (as the widget shows it), a thread, or the site, newest first |
| `approve_comment` | write | `moderate(..., "approve")` |
| `hide_comment` | write | `moderate(..., "hide")` |
| `delete_comment` | write | `moderate(..., "delete")`: `placeholder` when replies stay |
| `reply_to_comment` | write | `postComment` as the user-pool account with the superadmin's verified address, same rules and limits as the widget; 409 without one |

Results are JSON; `text` and `author` are what people wrote. Commenters'
addresses are never in a result. Tests: `test/kamutalk-mcp.test.ts`.
