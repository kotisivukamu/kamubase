import { loadAssets, type Talk } from "@kamubase/comments";

// This customer's own routes, added after kamutalk's. kamutalk's paths
// (/api/comments, /api/me, /embed.js, ...) and the library's (/auth,
// /healthz, ...) are taken; pick paths of your own. Two paths are defaults
// meant to be replaced here: the front door at / and the stylesheet /site.css.
export async function addRoutes(talk: Talk): Promise<void> {
  const { db, routes } = talk;
  const files = await loadAssets(new URL("../public", import.meta.url));

  // This site's look: public/site.css, loaded last by every page of the instance.
  routes.get("/site.css", () => files.response("site.css")!);

  // The front door at / is the library's (name, intro and logo from
  // KAMUBASE_SITE_*, the commenters' and moderators' sign-in, a quiet link to
  // the control panel at /_/ for superadmins). To replace it with a
  // page of your own, add a route for /, e.g. in the library's page shell:
  //
  //   routes.get("/", async (c) => {
  //     const user = await talk.getUser(c);
  //     return talk.renderPage(c, {
  //       main: `<h1>${escapeHtml(talk.site.name)}</h1><p>${user ? "Tervetuloa" : "Kirjaudu kommentoimaan blogissa."}</p>`,
  //     });
  //   });
  //
  // or with any HTML of your own: `routes.get("/", () => files.response("index.html")!)`.

  // Example: a "latest comments" box for the front page. page_titles comes
  // from migrations/custom_001_page_titles.sql; only visible comments are
  // ever shown here, never pending or hidden ones.
  routes.get("/api/recent", (c) => {
    const comments = db
      .prepare(
        `SELECT c.id, c.page, t.title, u.name AS author, c.body, c.created_at
           FROM comments c JOIN user u ON u.id = c.user_id LEFT JOIN page_titles t ON t.page = c.page
          WHERE c.status = 'visible' ORDER BY c.id DESC LIMIT 10`,
      )
      .all();
    return c.json({ comments });
  });
}
