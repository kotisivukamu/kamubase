---
"@kamubase/core": minor
---

### New

- The library runs in a browser worker as well as on Node: everything that differs between the two is one host interface (`src/host.ts`), with the Node host in `src/node/` and a browser host over SQLite WASM. Each release attaches `kamubase-browser.tar.gz` (the browser runtime: `runtime.js`, SQLite WASM, the library's files) for an editor's preview of an app. Nothing changes for apps on Node.
- `NotInPreview` is exported: what the browser runtime cannot do (the app's own SMTP server, Amazon SNS feedback, Litestream) throws it, and the app answers with a 501 that says so.
