---
"@kamubase/core": minor
---

The browser runtime keeps a second cookie jar for an editor's agent: a request with `jar: "agent"` signs in and out without touching the visitor's own preview session (`cookies("agent")`, `clearCookies("agent")`, `boot({ agentCookies })`). The default stays the visitor's jar.
