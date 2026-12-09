// Builds core's design system into public/ (part of `pnpm build`; the npm
// package ships the result, so a customer repo builds nothing for core's
// own pages):
//   public/ui.css          Tailwind 4 from ui/ui.css: Basecoat (the repo's
//                          vendored ui/basecoat/), theme.css, kamubase.css,
//                          and the utilities core's sources use
//   public/basecoat.js     Basecoat's component registry and the components
//                          core's pages use (dropdown menus, tabs, popovers),
//                          one file, unminified, with its licence notice
//   public/basecoat-*.svg  the same-origin icons ui/basecoat/css/base/base.css
//                          points at instead of data: URLs (CSP img-src 'self')
// The three are build output (not in git). public/ui.js and the rest are source.
import { execFileSync } from "node:child_process";
import { copyFileSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const pkg = fileURLToPath(new URL("..", import.meta.url));
const basecoat = join(pkg, "..", "..", "ui", "basecoat");
const pub = join(pkg, "public");

/** The Basecoat scripts core's pages load, in order (the registry first). */
export const BASECOAT_SCRIPTS = ["basecoat.js", "dropdown-menu.js", "tabs.js", "popover.js"];

const cli = join(dirname(createRequire(import.meta.url).resolve("@tailwindcss/cli/package.json")), "dist", "index.mjs");
execFileSync(process.execPath, [cli, "-i", join(pkg, "ui", "ui.css"), "-o", join(pub, "ui.css"), "--minify"], { cwd: pkg, stdio: ["ignore", "ignore", "inherit"] });

const version = readFileSync(join(basecoat, "VERSION"), "utf8").trim();
const license = readFileSync(join(basecoat, "LICENSE.md"), "utf8").trim();
const scripts = BASECOAT_SCRIPTS.map((name) => `// ---- ${name}\n${readFileSync(join(basecoat, "js", name), "utf8").trim()}\n`);
writeFileSync(
  join(pub, "basecoat.js"),
  `/*! Basecoat ${version} (https://github.com/hunvreus/basecoat): ${BASECOAT_SCRIPTS.join(", ")}.\n${license}\n*/\n${scripts.join("\n")}`,
);

for (const name of readdirSync(join(basecoat, "icons"))) copyFileSync(join(basecoat, "icons", name), join(pub, name));
