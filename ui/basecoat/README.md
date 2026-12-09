# Basecoat, vendored

[Basecoat](https://github.com/hunvreus/basecoat) 1.4.5 (`VERSION`, MIT,
`LICENSE.md`): shadcn/ui's components as plain CSS classes for Tailwind 4,
with small scripts for the interactive ones. Copied here rather than taken
from npm because it has one maintainer and moves fast: a release changes
nothing until someone re-vendors it on purpose.

This folder is the single copy. `@kamubase/core` builds its CSS from it
(`packages/kamubase/ui/ui.css` imports `css/basecoat-vega.css`;
`scripts/build-ui.ts` concatenates the scripts in `BASECOAT_SCRIPTS` into
`/_kamubase/basecoat.js` and copies `icons/` next to it), and every
generated customer repo gets it as `src/ui/basecoat/` (templates/base links
to it; `scripts/repo-template/generate.ts` copies the files).

- `css/`: the base (tokens, Tailwind theme, `.dark` variant), every
  component's CSS and the one style used, vega (`css/styles/vega.css`).
  `basecoat-vega.css` is the entry: base, components, vega.
- `js/`: each component's script on its own (no `all.js`). `basecoat.js` is
  the registry the others register with; it starts every component on the
  page at DOMContentLoaded and, through a MutationObserver, any added
  later (a partial page update).
- `icons/`: the select and checkbox marks as files (see the patches).

## Patches

Marked `kamubase patch` in the files.

1. `css/base/base.css`: the six `--*-icon` properties pointed at `data:` SVG
   URLs, which the pages' CSP (`img-src 'self'`) blocks. They point at the
   same SVGs as files, `/_kamubase/basecoat-*.svg` (`icons/`, served by the
   core), light and dark.
2. `css/base/base.css`: the default `:root` and `.dark` token blocks sit in
   `@layer theme`, so a theme loaded anywhere later (the core's
   `/_kamubase/theme.css` with the site's accent, a repo's own theme block
   in `src/ui/site.css`, both unlayered as shadcn themes are) wins.
3. Removed: `css/components/form.css` (not imported by any entry).

Not patched, but never used here because the CSP forbids it: inline
`onclick` attributes in Basecoat's dialog examples (use `commandfor` and
`command="show-modal"`, `closedby="any"`, `<form method="dialog">`, or the
core's `data-kb-open`), and the toast's `action.onclick` / `cancel.onclick`
options.

## Re-vendoring

1. Download the new release (`npm pack basecoat-css@<version>`) and diff its
   `dist/` CSS and JS against this folder.
2. Copy the CSS (`css/`), the non-minified scripts (`js/`) and the licence
   over these, leaving `icons/` and this README.
3. Re-apply the patches above (`grep -rn "data:" css/` must find nothing;
   the two token blocks back in `@layer theme`) and set `VERSION`.
4. Check the tailwindcss version Basecoat asks for against the pinned one
   (`packages/kamubase/package.json`, `templates/base/package.json`).
5. `pnpm build`, `pnpm test`, `pnpm test:e2e` (it fails on any CSP
   violation) and `pnpm test:repo`; look at the style guide
   (`/_kamubase/styleguide`) in light and dark.
