import { type App, type Context, html, LANG_LOCALES, sha256Hex, type User } from "@kamubase/core";
import type { CourseRow, LessonRow } from "./app.ts";
import { teacherTexts } from "./admintext.ts";

// A completion certificate, the smallest real one: once a student has marked
// every lesson of a course done, /courses/<slug>/certificate shows a page to
// print (or save as PDF from the print dialog) with their name, the course,
// the date of the last lesson and a short id. Nothing is stored: the page is
// made from the progress rows each time. The student sets the name on it
// (it defaults to the address's local part, which is no name for a
// certificate). Deferred: a public verification page for the id.

interface Viewer {
  user: User | null;
  teacher: boolean;
}

export interface CertificateDeps {
  courseBySlug(user: User, slug: string): CourseRow;
  courseLock(viewer: Viewer, course: CourseRow): "sign_in" | "not_enrolled" | null;
  completedIn(viewer: Viewer, courseId: number): Map<number, string>;
  lessonsOf(courseId: number): LessonRow[];
}

export function addCertificate(app: App, d: CertificateDeps): void {
  const { ui, site, db } = app;

  const state = (user: User, slug: string) => {
    const course = d.courseBySlug(user, slug);
    const viewer = { user, teacher: false };
    const lessons = d.lessonsOf(course.id);
    const done = d.completedIn(viewer, course.id);
    const complete = d.courseLock(viewer, course) === null && lessons.length > 0 && lessons.every((l) => done.has(l.id));
    const last = [...done.values()].sort().at(-1) ?? null;
    return { course, complete, last };
  };

  const page = async (c: Context, user: User, slug: string) => {
    // In the request's language; the course's title and the name are as written.
    const lang = app.lang(c);
    const t = teacherTexts(lang).certificate;
    const fmt = new Intl.DateTimeFormat(LANG_LOCALES[lang], { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Helsinki" });
    const { course, complete, last } = state(user, slug);
    const backButton = ui.button({ label: t.back, href: `/courses/${course.slug}`, icon: "chevron-left", variant: "ghost" });
    if (!complete || !last) {
      return app.renderPage(c, {
        title: `${t.title} · ${site.name}`,
        noindex: true,
        main: ui.result({ tone: "neutral", icon: "clock", title: t.notYet.title, text: t.notYet.text, actions: backButton }),
      });
    }
    const name = (db.prepare("SELECT name FROM user WHERE id = ?").get(user.id) as { name: string } | undefined)?.name || user.name;
    const id = (await sha256Hex(`${course.id}:${user.id}`)).slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, "$1-");
    const certificate = html`<article class="lms-certificate" aria-label="${t.heading}">
<p class="lms-certificate-site">${site.name}</p>
<p class="lms-certificate-kind">${t.heading}</p>
<p class="lms-certificate-name">${name}</p>
<p class="lms-certificate-text">${t.completed}</p>
<p class="lms-certificate-course">${course.title}</p>
<p class="lms-certificate-date">${t.on(fmt.format(new Date(last)))}</p>
<p class="lms-certificate-id">${t.id}: <span class="font-mono">${id}</span></p>
</article>`;
    const tools = html`<div class="lms-certificate-tools">${backButton}${ui.button({ label: t.print, icon: "download", variant: "primary", attrs: { "data-lms-print": "" } })}</div>`;
    const nameCard = ui.card({
      title: t.nameTitle,
      description: t.nameText,
      class: "lms-certificate-namecard",
      form: { method: "post", action: `/courses/${course.slug}/certificate` },
      body: html`<div class="lms-add">${ui.input({ label: t.name, name: "name", value: name, required: true, autocomplete: "name", attrs: { maxlength: 120 } })}${ui.button({ label: t.saveName, type: "submit" })}</div>`,
    });
    return app.renderPage(c, {
      title: `${t.title}: ${course.title} · ${site.name}`,
      noindex: true,
      main: html`${tools}${certificate}${nameCard}`,
      styles: ["/assets/certificate.css"],
      scripts: ["/assets/certificate.js"],
    });
  };

  app.routes.get("/courses/:slug/certificate", async (c) => {
    const user = await app.getUser(c);
    const slug = c.req.param("slug");
    if (!user) return c.redirect(`/sign-in?next=${encodeURIComponent(`/courses/${slug}/certificate`)}`, 303);
    return page(c, user, slug);
  });

  app.routes.post("/courses/:slug/certificate", async (c) => {
    const user = await app.requireUser(c);
    const slug = c.req.param("slug");
    const { complete } = state(user, slug);
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const name = typeof body.name === "string" ? body.name.replace(/\s+/g, " ").trim().slice(0, 120) : "";
    // The account's own name: the same the rest of the instance shows.
    if (complete && name) db.prepare("UPDATE user SET name = ? WHERE id = ?").run(name, user.id);
    return c.redirect(`/courses/${slug}/certificate`, 303);
  });
}
