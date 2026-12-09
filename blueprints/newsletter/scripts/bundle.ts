// Build step of this repo (Node, not app code): bundles the email editor
// with esbuild into vendor/newsletter/, which a customer repo made from this
// blueprint gets as prebuilt files (scripts/repo-template/generate.ts) and
// never rebuilds. Not in git here: `pnpm build` makes it.
//
// - vendor/newsletter/editor/editor.js: @kontakto/email-template-editor (React, MUI) for the browser,
//   mounted by editor/editor.tsx on the campaign page.
// - vendor/newsletter/render/render.js: the same package's renderToStaticMarkup/renderToText for the
//   server, built for platform "browser" so it needs no Node built-in:
//   react-dom/server.edge (the browser build keeps a MessageChannel open,
//   which would hold the process), and DOMPurify, which needs a DOM, swapped
//   for editor/purify-shim.ts.
//
// Outside src/ on purpose: the minified bundles mention process and Buffer
// (behind checks, built for the browser), which the platform rule refuses
// in src/.
import { mkdirSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const root = new URL("..", import.meta.url);
const editorOut = new URL("vendor/newsletter/editor/", root);
const renderOut = new URL("vendor/newsletter/render/", root);
mkdirSync(editorOut, { recursive: true });
mkdirSync(renderOut, { recursive: true });
const common = {
  bundle: true,
  minify: true,
  legalComments: "external",
  logLevel: "warning",
  define: { "process.env.NODE_ENV": '"production"' },
} as const;

await build({
  ...common,
  absWorkingDir: root.pathname,
  entryPoints: ["editor/editor.tsx"],
  outfile: new URL("editor.js", editorOut).pathname,
  format: "iife",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
});

await build({
  ...common,
  absWorkingDir: root.pathname,
  entryPoints: ["editor/render.ts"],
  outfile: new URL("render.js", renderOut).pathname,
  format: "esm",
  platform: "browser",
  target: "es2022",
  alias: { dompurify: "./editor/purify-shim.ts", "react-dom/server": "react-dom/server.edge" },
});

writeFileSync(
  new URL("render.d.ts", renderOut),
  `/** The editor document as stored (\`editorConfig\`), rendered to email HTML and plain text. */
export declare function renderEmailDocument(document: unknown): { html: string; text: string };
`,
);
