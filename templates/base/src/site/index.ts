import { type App, loadAssets } from "@kamubase/core";
import { addFrontPages } from "./front.ts";
import { addLegalPages } from "./legal.ts";
import { addProfilePage } from "./profile.ts";

export { publicShell } from "./shell.ts";

// The app's public pages, all of them this repo's own code: the front page
// and sign-in (front.ts, with its browser side in public/site/sign-in.js),
// the account page (profile.ts), privacy and terms (legal.ts), and the
// header, footer and background around every public page (shell.ts). They
// use the library's API (app.getUser, the /auth endpoints; see front.ts).
// The admin side stays the library's: /admin, the control panel at /_/,
// and the agents' pages at /mcp.
//
// They are default pages (app.pages): a blueprint's own front page (the
// courses' catalogue, the newsletter's subscribe page) and any route of
// your own in src/routes.ts for the same path answer first.
export async function addPublicPages(app: App): Promise<void> {
  // The pages' own scripts: public/site/ at /site/.
  const files = await loadAssets(new URL("../../public/site", import.meta.url));
  app.routes.get("/site/:file", (c) => files.response(c.req.param("file"), {}, c.req.raw) ?? c.notFound());
  addFrontPages(app);
  addProfilePage(app);
  addLegalPages(app);
}
