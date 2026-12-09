import { type App, loadAssets } from "@kamubase/core";

// This app's own routes. The front page at / is the library's front door
// (sign-in with an emailed code or link, the signed-in person's card, the
// way to the control panel); add a route for "/" here to replace it.
export async function addRoutes(app: App): Promise<void> {
  const { routes } = app;
  const files = await loadAssets(new URL("../public", import.meta.url));

  // This site's look: public/site.css, built from src/ui/site.css by
  // `pnpm build` and loaded last by every page. Until it is built, the
  // library's empty default answers.
  if (files.names.includes("site.css")) routes.get("/site.css", (c) => files.response("site.css", {}, c.req.raw)!);
}
