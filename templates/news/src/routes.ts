import { loadAssets, type News } from "@kamubase/newsletter";

// This customer's own routes, added after kamunews's. kamunews's paths
// (/subscribe, /confirm/*, /u/*, /hooks/ses, /admin/*, /_news/*) and the library's (/auth,
// /healthz, ...) are taken; pick paths of your own. Two paths are
// defaults meant to be replaced here: the front door at / and /site.css.
export async function addRoutes(news: News): Promise<void> {
  const { db, routes } = news;
  const files = await loadAssets(new URL("../public", import.meta.url));

  // This site's look: public/site.css, loaded last by every page of the instance,
  // the public subscribe, confirm and unsubscribe pages included.
  routes.get("/site.css", () => files.response("site.css")!);

  // Example: the latest sent newsletters as JSON, for a "past issues" list on
  // the site. campaign_notes comes from migrations/custom_001_campaign_notes.sql.
  // Only sent campaigns, never drafts.
  routes.get("/api/issues", (c) => {
    const issues = db
      .prepare(
        `SELECT c.id, c.subject, c.sent_at, n.note
           FROM campaigns c LEFT JOIN campaign_notes n ON n.campaign_id = c.id
          WHERE c.status = 'sent' ORDER BY c.sent_at DESC LIMIT 10`,
      )
      .all();
    return c.json({ issues });
  });
}
