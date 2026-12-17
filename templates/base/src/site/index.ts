import type { App } from "@kamubase/core";
import { addFrontPages } from "./front.ts";
import { addLegalPages } from "./legal.ts";
import { addProfilePage } from "./profile.ts";

export { publicShell } from "./shell.ts";

// The app's public pages, all of them this repo's own code: the front page
// and sign-in (front.ts), the account page (profile.ts), privacy and terms
// (legal.ts), and the header, footer and background around every public
// page (shell.ts). The admin side stays the library's: /admin, the control
// panel at /_/, and the agents' pages at /mcp.
//
// They are default pages (app.pages): a blueprint's own front page (the
// courses' catalogue, the newsletter's subscribe page) and any route of
// your own in src/routes.ts for the same path answer first.
export function addPublicPages(app: App): void {
  addFrontPages(app);
  addProfilePage(app);
  addLegalPages(app);
}
