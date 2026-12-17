import { type App, loadAssets } from "@kamubase/core";

// This app's own routes. The public pages (/, /sign-in, /profile, /privacy,
// /terms) are in src/site/.
export async function addRoutes(app: App): Promise<void> {
  const { routes } = app;
  const files = await loadAssets(new URL("../public", import.meta.url));

  // This site's look: public/site.css, built from src/ui/site.css by
  // `pnpm build` and loaded last by every page. Until it is built, the
  // library's empty default answers.
  if (files.names.includes("site.css")) routes.get("/site.css", (c) => files.response("site.css", {}, c.req.raw)!);
}
