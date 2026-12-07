import { loadAssets, type Lms } from "@kamubase/courses";

// This customer's own routes, added after the LMS's. The LMS's API paths
// (/api/* listed in its README, /assets/*, /theme.css) and the library's
// (/auth, /healthz, ...) are taken. The page paths (/, /sign-in,
// /courses/*) and /site.css are defaults: a route here wins.
export async function addRoutes(lms: Lms): Promise<void> {
  const { db, routes } = lms;
  const files = await loadAssets(new URL("../public", import.meta.url));

  // This site's look: public/site.css, loaded last by the course pages.
  routes.get("/site.css", () => files.response("site.css")!);

  // The course list at / is the LMS's. To put a page of your own there
  // (the courses stay at /courses/*), add a route for /:
  //
  //   routes.get("/", () => files.response("index.html")!);

  // Example: certificates this customer keeps on top of the LMS's printable
  // one (/courses/<slug>/certificate, made from progress, nothing stored):
  // the signed-in student's certificates, from
  // migrations/custom_001_certificates.sql. Scoped to the caller's own
  // verified address, the same way enrolments are matched.
  routes.get("/api/certificates", async (c) => {
    const user = await lms.requireUser(c);
    if (!user.emailVerified) return c.json({ certificates: [] });
    const certificates = db
      .prepare(
        `SELECT k.id, c.slug, c.title, k.issued_at FROM certificates k JOIN courses c ON c.id = k.course_id
          WHERE k.email = ? ORDER BY k.issued_at`,
      )
      .all(user.email.toLowerCase());
    return c.json({ certificates });
  });
}
