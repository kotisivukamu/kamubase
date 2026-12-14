---
"@kamubase/core": patch
---

### Fixes

- The front page's turning rings no longer repaint the whole background every frame: each ring is its own layer that the browser rotates on the GPU. The animation stuttered and kept the CPU busy, especially in Firefox and in an editor's preview.
- The repo guide (`AGENTS.md` in a new app repo) says how to keep motion light: animate `transform` and `opacity` only on HTML elements or whole SVGs, no moving blurs, no endless script loops.
