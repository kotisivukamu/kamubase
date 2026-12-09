import { type App, attrs, localized, localizedRecord, type Context, HTTPException, type Html, html, LANG_LOCALES, raw, type SiteLang, type User } from "@kamubase/core";
import type { Actor, CourseRow, CourseWithCounts, EnrollmentRow, LessonFileRow, LessonRow } from "./app.ts";
import { TEACHER_TEXTS, type TeacherTexts, teacherTexts } from "./admintext.ts";
import { embedOf, embedPageUrl, hasVideo } from "./embed.ts";

// The teachers' pages, in the admin shell on the design system's blueprints:
//   /admin/courses                          list: status tabs, the courses as a table
//   /admin/courses/new                      form: a new course
//   /admin/courses/:id                      form: the course's details, delete
//   /admin/courses/:id/lessons              list: reorder, add, delete
//   /admin/courses/:id/lessons/:lesson      form: a lesson's text, free preview, video (a file or a YouTube/Vimeo link), files
//   /admin/courses/:id/students             list: invite by email, progress, revoke/restore
// Forms post plainly and answer 303 back with ?done=; a validation error
// shows the form again with the message. The operations are the JSON API's
// (app.ts); only the uploads need a script (public/admin-upload.js).

export interface TeacherDeps {
  requireTeacher(c: Context): Promise<User>;
  courseById(id: number): CourseRow;
  lessonById(id: number): LessonRow;
  lessonsOf(courseId: number): LessonRow[];
  enrollmentById(id: number): EnrollmentRow;
  /** Courses with their lesson and (active) student counts, newest first. */
  coursesWithCounts(view: "all" | "published" | "drafts"): CourseWithCounts[];
  // The shared operations (app.ts) audit themselves as `by`; the pages do not audit again.
  createCourse(input: Record<string, unknown>, by: User): CourseRow;
  updateCourse(course: CourseRow, input: Record<string, unknown>, by: User): CourseRow;
  deleteCourse(course: CourseRow, by: User): Promise<void>;
  createLesson(course: CourseRow, input: Record<string, unknown>, by: User): LessonRow;
  updateLesson(lesson: LessonRow, input: Record<string, unknown>, by: User): LessonRow;
  deleteLesson(lesson: LessonRow, by: User): Promise<void>;
  reorderLessons(course: CourseRow, ids: unknown, by: User): void;
  moveLesson(course: CourseRow, lesson: LessonRow, position: number, by: Actor): void;
  enrol(c: Context, course: CourseRow, input: Record<string, unknown>, by: User, notify: boolean): Promise<{ row: EnrollmentRow; created: boolean; changed: boolean; notified: boolean }>;
  removeVideo(lesson: LessonRow, by: User): Promise<void>;
  setEmbed(lesson: LessonRow, input: Record<string, unknown>, by: User): Promise<LessonRow>;
  readyFiles(lessonId: number): LessonFileRow[];
  fileById(id: number): LessonFileRow;
  deleteFile(file: LessonFileRow, by: User): Promise<void>;
  limits: { fileMaxBytes: number; filesPerLesson: number };
  setEnrollment(row: EnrollmentRow, action: "revoke" | "restore", by: User): EnrollmentRow;
}

type Tab = "details" | "lessons" | "students";

/** A slug from a name: lowercase ASCII, digits and dashes (ä → a). */
export function slugify(title: string): string {
  return (
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/, "") || "kurssi"
  );
}

export function addTeacherPages(app: App, d: TeacherDeps): void {
  const { db, ui, routes, site } = app;
  // Each page in the request's language.
  const T = (c: Context): TeacherTexts => teacherTexts(app.lang(c));
  const base = app.config.baseUrl.replace(/\/+$/, "");
  const date = (lang: SiteLang, iso: string) =>
    html`<time datetime="${iso}">${new Intl.DateTimeFormat(LANG_LOCALES[lang], { day: "numeric", month: "short", year: "numeric" }).format(new Date(iso))}</time>`;
  // Uploads go straight to the bucket from the lesson page.
  const bucket = app.config.s3 ? `${new URL(app.config.s3.endpoint).protocol}//${app.config.s3.bucket}.${new URL(app.config.s3.endpoint).host}` : null;
  const styles = ["/assets/admin.css"];

  // ---------- On the admin home ----------
  // Labels the library shows are given in every language; it picks the request's.

  app.addPlace({
    label: localized(TEACHER_TEXTS, (t) => t.courses),
    text: localized(TEACHER_TEXTS, (t) => t.coursesText),
    href: "/admin/courses",
    icon: "book",
    roles: ["teacher"],
  });
  const any = (sql: string) => db.prepare(sql).get() !== undefined;
  app.addSetupStep({
    label: localized(TEACHER_TEXTS, (t) => t.steps.course.title),
    text: localized(TEACHER_TEXTS, (t) => t.steps.course.text),
    href: "/admin/courses/new",
    done: () => any("SELECT 1 FROM courses"),
  });
  app.addSetupStep({
    label: localized(TEACHER_TEXTS, (t) => t.steps.lessons.title),
    text: localized(TEACHER_TEXTS, (t) => t.steps.lessons.text),
    href: "/admin/courses",
    done: () => any("SELECT 1 FROM lessons"),
  });
  app.addSetupStep({
    label: localized(TEACHER_TEXTS, (t) => t.steps.publish.title),
    text: localized(TEACHER_TEXTS, (t) => t.steps.publish.text),
    href: "/admin/courses",
    done: () => any("SELECT 1 FROM courses WHERE published = 1"),
  });
  app.addSetupStep({
    label: localized(TEACHER_TEXTS, (t) => t.steps.students.title),
    text: localized(TEACHER_TEXTS, (t) => t.steps.students.text),
    href: "/admin/courses",
    done: () => any("SELECT 1 FROM enrollments"),
  });
  app.addAuditLabels(localizedRecord(TEACHER_TEXTS, (t) => t.audit));
  app.addUsage({
    label: localized(TEACHER_TEXTS, (t) => t.usageEnrolments),
    perDay: (from) => db.prepare("SELECT substr(created_at, 1, 10) AS day, count(*) AS n FROM enrollments WHERE created_at >= ? GROUP BY day").all(from) as { day: string; n: number }[],
  });
  // Exports read row by row (the control plane writes the CSV in pieces), never a whole table at once.
  const rowsOf = function* (sql: string) {
    for (const r of db.prepare(sql).iterate() as Iterable<Record<string, unknown>>) yield Object.values(r);
  };
  app.addExport({
    id: "courses",
    label: localized(TEACHER_TEXTS, (t) => t.exports.courses.title),
    description: localized(TEACHER_TEXTS, (t) => t.exports.courses.text),
    columns: ["id", "slug", "title", "description", "published", "sequential", "restricted", "sku", "buy_url", "created_at"],
    rows: () => rowsOf("SELECT id, slug, title, description, published, sequential, restricted, sku, buy_url, created_at FROM courses ORDER BY id"),
  });
  app.addExport({
    id: "lessons",
    label: localized(TEACHER_TEXTS, (t) => t.exports.lessons.title),
    description: localized(TEACHER_TEXTS, (t) => t.exports.lessons.text),
    columns: ["id", "course", "position", "title", "free_preview", "has_video", "body"],
    rows: () =>
      rowsOf("SELECT l.id, c.slug, l.position, l.title, l.free_preview, l.video_key IS NOT NULL OR l.embed_provider IS NOT NULL, l.body FROM lessons l JOIN courses c ON c.id = l.course_id ORDER BY c.id, l.position"),
  });
  app.addExport({
    id: "enrollments",
    label: localized(TEACHER_TEXTS, (t) => t.exports.enrollments.title),
    description: localized(TEACHER_TEXTS, (t) => t.exports.enrollments.text),
    columns: ["course", "email", "source", "order_id", "invited_by", "created_at", "revoked_at"],
    rows: () =>
      rowsOf("SELECT c.slug, e.email, e.source, e.order_id, e.invited_by, e.created_at, e.revoked_at FROM enrollments e JOIN courses c ON c.id = e.course_id ORDER BY c.id, e.id"),
  });
  app.addExport({
    id: "progress",
    label: localized(TEACHER_TEXTS, (t) => t.exports.progress.title),
    description: localized(TEACHER_TEXTS, (t) => t.exports.progress.text),
    columns: ["email", "course", "lesson", "completed_at"],
    rows: () =>
      rowsOf(
        "SELECT u.email, c.slug, l.title, p.completed_at FROM progress p JOIN user u ON u.id = p.user_id JOIN lessons l ON l.id = p.lesson_id JOIN courses c ON c.id = l.course_id ORDER BY u.email, c.id, l.position",
      ),
  });
  // Progress rows reference user(id) ON DELETE CASCADE; enrolments are the address's, kept.
  app.onUserDelete(() => {}, localized(TEACHER_TEXTS, (t) => t.deleteNote));

  // ---------- Shared ----------

  const form = async (c: Context): Promise<Record<string, string>> => {
    const body = await c.req.parseBody().catch(() => ({}));
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(body)) if (typeof v === "string") out[k] = v;
    return out;
  };
  const idOf = (c: Context, name: string) => {
    const id = Number(c.req.param(name));
    if (!Number.isSafeInteger(id) || id <= 0) throw new HTTPException(404, { message: "Not found" });
    return id;
  };
  const flash = (c: Context): Html | "" => {
    const t = T(c);
    const done = c.req.query("done") as keyof TeacherTexts["done"] | undefined;
    return done && t.done[done] ? ui.alert({ tone: "success", text: t.done[done] }) : "";
  };
  /** A validation error of an operation in the teacher's words. */
  const errorText = (t: TeacherTexts, err: unknown): string => {
    // A rate limit's 429 is the library's to answer (its own page).
    if (!(err instanceof HTTPException) || err.status >= 500 || err.status === 429) throw err;
    const m = err.message;
    if (m.includes("already in use")) return t.errors.slugTaken;
    if (m.startsWith("slug")) return t.errors.slugInvalid;
    if (m.startsWith("title")) return t.errors.title;
    if (m.startsWith("sku")) return t.errors.sku;
    if (m.startsWith("buy_url needs")) return t.errors.buyUrlSku;
    if (m.startsWith("buy_url")) return t.errors.buyUrl;
    if (m.startsWith("email")) return t.errors.email;
    return t.errors.failed;
  };
  /** Bytes as kB or MB, in the page's language. */
  const sizeText = (lang: SiteLang, bytes: number) => {
    const n = new Intl.NumberFormat(LANG_LOCALES[lang], { maximumFractionDigits: 1 });
    if (bytes < 1024 * 1024) return `${n.format(Math.max(1, Math.round(bytes / 1024)))} kB`;
    return `${n.format(bytes / (1024 * 1024))} MB`;
  };
  const count = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  const back = (c: Context, path: string, done: keyof TeacherTexts["done"]) => c.redirect(`${path}${path.includes("?") ? "&" : "?"}done=${done}`, 303);

  const tabs = (t: TeacherTexts, course: CourseRow, current: Tab) =>
    ui.tabs(
      [
        { label: t.details, href: `/admin/courses/${course.id}`, current: current === "details" },
        { label: t.lessons, href: `/admin/courses/${course.id}/lessons`, current: current === "lessons", count: count("SELECT count(*) AS n FROM lessons WHERE course_id = ?", course.id) },
        {
          label: t.students,
          href: `/admin/courses/${course.id}/students`,
          current: current === "students",
          count: count("SELECT count(*) AS n FROM enrollments WHERE course_id = ? AND revoked_at IS NULL", course.id),
        },
      ],
      course.title,
    );
  const crumbs = (t: TeacherTexts, course?: CourseRow, ...more: { label: string; href?: string }[]) => [
    { label: t.courses, href: "/admin/courses" },
    ...(course ? [{ label: course.title, href: more.length ? `/admin/courses/${course.id}` : undefined }] : []),
    ...more,
  ];
  const statusBadge = (t: TeacherTexts, course: CourseRow) => (course.published === 1 ? ui.badge(t.live, "success") : ui.badge(t.draft, "neutral"));
  const accessText = (t: TeacherTexts, course: CourseRow) => (course.sku ? t.accessSold(course.sku) : course.restricted === 1 ? t.accessEnrolled : t.accessOpen);
  const studentView = (t: TeacherTexts, course: CourseRow) => ui.button({ label: t.viewAsStudent, icon: "external", href: `/courses/${course.slug}`, attrs: { target: "_blank", rel: "noopener" } });

  // ---------- Courses ----------

  routes.get("/admin/courses", async (c) => {
    const t = T(c);
    await d.requireTeacher(c);
    const view = (["published", "drafts"] as const).find((v) => v === c.req.query("status")) ?? "all";
    const rows = d.coursesWithCounts(view);
    const n = { all: count("SELECT count(*) AS n FROM courses"), published: count("SELECT count(*) AS n FROM courses WHERE published = 1") };
    const counts = { all: n.all, published: n.published, drafts: n.all - n.published };
    const empty = t.coursesEmpty[view];
    const newButton = ui.button({ label: t.newCourse, icon: "plus", variant: "primary", href: "/admin/courses/new" });
    const main = html`${flash(c)}${ui.tabs(
      (["all", "published", "drafts"] as const).map((v) => ({ label: t[v], href: v === "all" ? "/admin/courses" : `/admin/courses?status=${v}`, current: v === view, count: counts[v] })),
      t.tabsLabel,
    )}${ui.table({
      caption: t.courses,
      columns: [{ label: t.course, primary: true }, { label: t.status }, { label: t.access }, { label: t.lessons, numeric: true }, { label: t.students, numeric: true }],
      rows: rows.map((r) => [
        html`<a class="lms-row-link" href="/admin/courses/${r.id}">${r.title}</a><span class="font-mono lms-slug">/courses/${r.slug}</span>`,
        statusBadge(t, r),
        accessText(t, r),
        String(r.lesson_count),
        String(r.student_count),
      ]),
      empty: ui.empty({ icon: "book", title: empty.title, text: empty.text, actions: view === "all" ? newButton : undefined }),
    })}`;
    return app.renderAppPage(c, { title: t.courses, description: t.coursesDescription, actions: n.all > 0 ? newButton : undefined, main, styles });
  });

  /** The course form: new (no course) or an existing one's details. */
  const courseForm = (t: TeacherTexts, values: Partial<CourseRow>, error: string | null, existing: CourseRow | null) => {
    const restricted = values.restricted === 1 || Boolean(values.sku);
    const formId = "lms-course-form";
    // Saved in the background (region "course", and the page header for a new title or state); a plain post without JavaScript.
    return html`${error ? ui.alert({ tone: "danger", text: error, role: "alert" }) : ""}<form id="${formId}" class="grid gap-4 lms-form" method="post" action="${existing ? `/admin/courses/${existing.id}` : "/admin/courses"}"${raw(attrs(ui.partial(existing ? ["course", "kb-page-header"] : ["course"])))}>
${ui.formSection({
  title: t.sectionBasics.title,
  description: t.sectionBasics.text,
  body: html`${ui.input({ label: t.title, name: "title", value: values.title ?? "", required: true, full: true, attrs: { maxlength: 200 } })}
${ui.input({ label: t.slug, name: "slug", value: values.slug ?? "", mono: true, optional: !existing, required: Boolean(existing), full: true, hint: existing ? t.slugHint(base) : `${t.slugHintNew} ${t.slugHint(base)}`, attrs: { pattern: "[a-z0-9][a-z0-9\\-]{0,80}", maxlength: 81 } })}
${ui.textarea({ label: t.description, name: "description", value: values.description ?? "", rows: 3, optional: true, hint: t.descriptionHint, full: true, attrs: { maxlength: 5000 } })}`,
})}
${ui.formSection({
  title: t.sectionAccess.title,
  description: t.sectionAccess.text,
  body: html`<div class="kb-field-full">${ui.radios({
    legend: t.accessLegend,
    name: "access",
    value: restricted ? "enrolled" : "open",
    options: [
      { value: "open", label: t.accessOpenLabel, hint: t.accessOpenHint },
      { value: "enrolled", label: t.accessEnrolledLabel, hint: t.accessEnrolledHint },
    ],
  })}</div>
${ui.input({ label: t.sku, name: "sku", value: values.sku ?? "", mono: true, optional: true, hint: t.skuHint, full: true, attrs: { maxlength: 200 } })}
${ui.input({ label: t.buyUrl, name: "buy_url", value: values.buy_url ?? "", type: "url", optional: true, hint: t.buyUrlHint, full: true, attrs: { maxlength: 2000, placeholder: "https://" } })}`,
})}
${ui.formSection({
  title: t.sectionPublish.title,
  description: t.sectionPublish.text,
  body: html`<div class="kb-field-full lms-switches">${ui.checkbox({ label: t.publishedLabel, name: "published", value: "1", checked: values.published === 1, hint: t.publishedHint, switch: true })}
${ui.checkbox({ label: t.sequentialLabel, name: "sequential", value: "1", checked: values.sequential === 1, hint: t.sequentialHint, switch: true })}</div>`,
})}
${ui.saveBar({
  form: formId,
  actions: html`${ui.button({ label: t.cancel, href: existing ? `/admin/courses/${existing.id}` : "/admin/courses", variant: "ghost" })}${ui.button({ label: existing ? t.save : t.create, type: "submit", variant: "primary" })}`,
})}
</form>`;
  };

  /** Form fields as the operations' input. */
  const courseInput = (f: Record<string, string>, existing: CourseRow | null): Record<string, unknown> => {
    const title = (f.title ?? "").trim();
    let slug = (f.slug ?? "").trim();
    if (!slug && !existing) {
      slug = slugify(title);
      for (let i = 2; db.prepare("SELECT 1 FROM courses WHERE slug = ?").get(slug); i++) slug = `${slugify(title).slice(0, 55)}-${i}`;
    }
    const restricted = f.access === "enrolled";
    return {
      title,
      slug,
      description: f.description ?? "",
      restricted,
      sku: restricted ? (f.sku ?? "").trim() : null,
      buy_url: restricted ? (f.buy_url ?? "").trim() : null,
      published: f.published === "1",
      sequential: f.sequential === "1",
    };
  };
  const asRow = (input: Record<string, unknown>): Partial<CourseRow> => ({
    title: String(input.title ?? ""),
    slug: String(input.slug ?? ""),
    description: String(input.description ?? ""),
    sku: (input.sku as string | null) || null,
    buy_url: (input.buy_url as string | null) || null,
    restricted: input.restricted ? 1 : 0,
    published: input.published ? 1 : 0,
    sequential: input.sequential ? 1 : 0,
  });

  routes.get("/admin/courses/new", async (c) => {
    const t = T(c);
    await d.requireTeacher(c);
    return app.renderAppPage(c, { title: t.newCourse, breadcrumbs: crumbs(t, undefined, { label: t.newCourse }), width: "narrow", main: ui.region("course", courseForm(t, { restricted: 0 }, null, null)), styles });
  });

  routes.post("/admin/courses", async (c) => {
    const t = T(c);
    const teacher = await d.requireTeacher(c);
    const input = courseInput(await form(c), null);
    try {
      const course = d.createCourse(input, teacher);
      return back(c, `/admin/courses/${course.id}/lessons`, "created");
    } catch (err) {
      return app.renderAppPage(c, { title: t.newCourse, breadcrumbs: crumbs(t, undefined, { label: t.newCourse }), width: "narrow", status: 400, main: ui.region("course", courseForm(t, asRow(input), errorText(t, err), null)), styles });
    }
  });

  const detailsPage = (c: Context, t: TeacherTexts, course: CourseRow, values: Partial<CourseRow>, error: string | null) =>
    app.renderAppPage(c, {
      title: course.title,
      description: html`${statusBadge(t, course)} <span class="text-muted-foreground">${accessText(t, course)}</span>`,
      breadcrumbs: crumbs(t, course),
      actions: studentView(t, course),
      width: "narrow",
      status: error ? 400 : 200,
      main: html`${tabs(t, course, "details")}${ui.region("course", html`${flash(c)}${courseForm(t, values, error, course)}`)}${ui.card({
        tone: "danger",
        title: t.deleteTitle,
        description: t.deleteText,
        class: "lms-danger",
        form: { method: "post", action: `/admin/courses/${course.id}/delete`, "data-kb-confirm": t.deleteConfirm(course.title), "data-kb-confirm-danger": "", "data-kb-confirm-label": t.deleteButton },
        footer: { actions: ui.button({ label: t.deleteButton, type: "submit", variant: "danger", icon: "trash", size: "sm" }) },
      })}`,
      styles,
    });

  routes.get("/admin/courses/:id{[0-9]+}", async (c) => {
    const t = T(c);
    await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    return detailsPage(c, t, course, course, null);
  });

  routes.post("/admin/courses/:id{[0-9]+}", async (c) => {
    const t = T(c);
    const teacher = await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    const input = courseInput(await form(c), course);
    try {
      d.updateCourse(course, input, teacher);
      return back(c, `/admin/courses/${course.id}`, "saved");
    } catch (err) {
      return detailsPage(c, t, course, { ...course, ...asRow(input) }, errorText(t, err));
    }
  });

  routes.post("/admin/courses/:id{[0-9]+}/delete", async (c) => {
    const teacher = await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    await d.deleteCourse(course, teacher);
    return back(c, "/admin/courses", "deleted");
  });

  // ---------- Lessons ----------

  routes.get("/admin/courses/:id{[0-9]+}/lessons", async (c) => {
    const t = T(c);
    await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    const lessons = d.lessonsOf(course.id);
    const move = (l: LessonRow, dir: "up" | "down", disabled: boolean) =>
      html`<form method="post" action="/admin/courses/${course.id}/lessons/${l.id}/move" class="lms-inline">${ui.button({
        label: dir === "up" ? t.moveUp : t.moveDown,
        icon: dir === "up" ? "arrow-up" : "arrow-down",
        iconOnly: true,
        size: "sm",
        variant: "ghost",
        type: "submit",
        disabled,
        attrs: { name: "dir", value: dir },
      })}</form>`;
    const table = ui.table({
      caption: t.lessons,
      columns: [{ label: "#", numeric: true }, { label: t.lesson, primary: true }, { label: t.features }, { label: "", actions: true }],
      rows: lessons.map((l, i) => [
        String(l.position),
        html`<a class="lms-row-link" href="/admin/courses/${course.id}/lessons/${l.id}">${l.title}</a>`,
        html`<span class="lms-badges">${l.free_preview === 1 ? ui.badge(t.freePreview, "accent") : ""}${hasVideo(l) ? ui.badge(html`${ui.icon("eye")} ${t.video}`, "neutral") : ""}</span>`,
        html`${move(l, "up", i === 0)}${move(l, "down", i === lessons.length - 1)}<form method="post" action="/admin/courses/${course.id}/lessons/${l.id}/delete" class="lms-inline" data-kb-confirm="${t.removeLessonConfirm}" data-kb-confirm-danger="">${ui.button({ label: t.remove, icon: "trash", iconOnly: true, size: "sm", variant: "ghost", type: "submit" })}</form>`,
      ]),
      empty: ui.empty({ icon: "layers", title: t.lessonsEmpty.title, text: t.lessonsEmpty.text, bare: true }),
    });
    const add = ui.card({
      title: t.addLesson,
      description: t.addLessonHint,
      form: { method: "post", action: `/admin/courses/${course.id}/lessons` },
      body: html`<div class="lms-add">${ui.input({ label: t.lessonTitle, name: "title", required: true, attrs: { maxlength: 200 } })}${ui.button({ label: t.add, type: "submit", variant: lessons.length ? "secondary" : "primary", icon: "plus" })}</div>`,
    });
    return app.renderAppPage(c, {
      title: course.title,
      description: t.lessonsDescription,
      breadcrumbs: crumbs(t, course, { label: t.lessons }),
      actions: studentView(t, course),
      main: html`${tabs(t, course, "lessons")}${flash(c)}${table}${add}`,
      styles,
    });
  });

  routes.post("/admin/courses/:id{[0-9]+}/lessons", async (c) => {
    const t = T(c);
    const teacher = await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    const f = await form(c);
    try {
      const lesson = d.createLesson(course, { title: f.title ?? "" }, teacher);
      return back(c, `/admin/courses/${course.id}/lessons/${lesson.id}`, "lessonAdded");
    } catch (err) {
      errorText(t, err);
      return back(c, `/admin/courses/${course.id}/lessons`, "saved");
    }
  });

  const lessonOf = (c: Context): { course: CourseRow; lesson: LessonRow } => {
    const course = d.courseById(idOf(c, "id"));
    const lesson = d.lessonById(idOf(c, "lesson"));
    if (lesson.course_id !== course.id) throw new HTTPException(404, { message: "No such lesson" });
    return { course, lesson };
  };

  routes.post("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}/move", async (c) => {
    const teacher = await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    const lessons = d.lessonsOf(course.id);
    const to = lessons.findIndex((l) => l.id === lesson.id) + 1 + ((await form(c)).dir === "up" ? -1 : 1);
    if (to >= 1 && to <= lessons.length) d.moveLesson(course, lesson, to, teacher);
    return back(c, `/admin/courses/${course.id}/lessons`, "moved");
  });

  routes.post("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}/delete", async (c) => {
    const teacher = await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    await d.deleteLesson(lesson, teacher);
    return back(c, `/admin/courses/${course.id}/lessons`, "lessonDeleted");
  });

  const lessonPage = (c: Context, course: CourseRow, lesson: LessonRow, values: LessonRow, error: string | null) => {
    const lang = app.lang(c);
    const t = teacherTexts(lang);
    const formId = "lms-lesson-form";
    const lessonForm = html`${error ? ui.alert({ tone: "danger", text: error, role: "alert" }) : ""}<form id="${formId}" class="grid gap-4 lms-form" method="post" action="/admin/courses/${course.id}/lessons/${lesson.id}">
${ui.formSection({
  title: t.sectionContent.title,
  description: t.sectionContent.text,
  body: html`${ui.input({ label: t.lessonTitle, name: "title", value: values.title, required: true, full: true, attrs: { maxlength: 200 } })}
${ui.textarea({ label: t.body, name: "body", value: values.body, rows: 16, hint: t.bodyHint, full: true, attrs: { maxlength: 100000, class: "textarea lms-body" } })}
<div class="kb-field-full">${ui.checkbox({ label: t.freePreviewLabel, name: "free_preview", value: "1", checked: values.free_preview === 1, hint: t.freePreviewHint, switch: true })}</div>`,
})}
${ui.saveBar({ form: formId, actions: html`${ui.button({ label: t.cancel, href: `/admin/courses/${course.id}/lessons`, variant: "ghost" })}${ui.button({ label: t.save, type: "submit", variant: "primary" })}` })}
</form>`;
    const embed = embedOf(lesson);
    const state = embed
      ? html`${ui.icon("check-circle")} <span>${t.embedSet(embed.provider === "youtube" ? "YouTube" : "Vimeo")} <a href="${embedPageUrl(embed)}" target="_blank" rel="noopener noreferrer">${t.embedOpen}</a></span>`
      : lesson.video_key
        ? html`${ui.icon("check-circle")} ${t.videoSet}`
        : html`<span class="text-muted-foreground">${t.videoNone}</span>`;
    // The preview is the students' own player page (it alone allows the provider's frame).
    const preview = embed
      ? html`<div class="lms-embed"><iframe src="/lessons/${lesson.id}/player" title="${lesson.title}" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe></div>`
      : "";
    const embedError = c.req.query("error") === "embed" ? ui.alert({ tone: "danger", text: t.errors.embed, role: "alert" }) : "";
    const video = ui.card({
      title: t.videoTitle,
      description: t.videoText,
      body: html`<p class="lms-video-state">${state}</p>${preview}
<form method="post" action="/admin/courses/${course.id}/lessons/${lesson.id}/embed" class="lms-embed-form">${embedError}<div class="lms-add">${ui.input({ label: t.embedLabel, name: "url", type: "text", hint: t.embedHint, attrs: { maxlength: 2000, inputmode: "url", autocomplete: "off" } })}${ui.button({ label: t.embedSave, type: "submit", variant: "secondary" })}</div></form>
<div class="lms-upload" data-lms-upload="${lesson.id}" data-uploading="${t.videoUploading}" data-uploaded="${t.videoUploaded}" data-failed="${t.videoFailed}">
<div class="field"><label for="lms-video-file">${t.videoFile}</label><input class="input" id="lms-video-file" type="file" accept="video/mp4,video/webm,video/quicktime"></div>
${ui.button({ label: lesson.video_key ? t.videoReplace : t.videoUpload, icon: "plus", attrs: { "data-lms-upload-start": "" } })}
<p class="text-sm text-muted-foreground lms-upload-status" role="status" aria-live="polite"></p>
${ui.progress({ value: 0, max: 100 })}
</div>`,
      footer: hasVideo(lesson)
        ? {
            actions: html`<form method="post" action="/admin/courses/${course.id}/lessons/${lesson.id}/video/delete" data-kb-confirm="${t.videoRemoveConfirm}" data-kb-confirm-danger="">${ui.button({ label: t.videoRemove, type: "submit", variant: "danger-outline", size: "sm", icon: "trash" })}</form>`,
          }
        : undefined,
    });
    const files = d.readyFiles(lesson.id);
    const room = Math.max(0, d.limits.filesPerLesson - files.length);
    const filesCard = ui.card({
      title: t.filesTitle,
      description: t.filesText(sizeText(lang, d.limits.fileMaxBytes), d.limits.filesPerLesson),
      body: html`${files.length
        ? html`<ul class="lms-files">${files.map(
            (f) => html`<li><a href="/api/lessons/${lesson.id}/files/${f.id}" download>${f.name}</a> <span class="text-muted-foreground">${sizeText(lang, f.size)}</span><form method="post" action="/admin/courses/${course.id}/lessons/${lesson.id}/files/${f.id}/delete" class="lms-inline" data-kb-confirm="${t.fileRemoveConfirm(f.name)}" data-kb-confirm-danger="">${ui.button({ label: t.remove, icon: "trash", iconOnly: true, size: "sm", variant: "ghost", type: "submit" })}</form></li>`,
          )}</ul>`
        : html`<p class="text-muted-foreground">${t.filesNone}</p>`}
<div class="lms-upload" data-lms-files="${lesson.id}" data-max-bytes="${d.limits.fileMaxBytes}" data-room="${room}" data-uploading="${t.videoUploading}" data-uploaded="${t.filesUploaded}" data-failed="${t.filesFailed}" data-too-big="${t.filesTooBig(sizeText(lang, d.limits.fileMaxBytes))}" data-too-many="${t.filesTooMany(d.limits.filesPerLesson)}">
<div class="field"><label for="lms-files-input">${t.filesPick}</label><input class="input" id="lms-files-input" type="file" multiple${room === 0 ? raw(" disabled") : ""}></div>
${ui.button({ label: t.filesUpload, icon: "plus", disabled: room === 0, attrs: { "data-lms-upload-start": "" } })}
<p class="text-sm text-muted-foreground lms-upload-status" role="status" aria-live="polite"></p>
${ui.progress({ value: 0, max: 100 })}
</div>`,
    });
    return app.renderAppPage(c, {
      title: lesson.title,
      description: `${t.lesson} ${lesson.position}`,
      breadcrumbs: crumbs(t, course, { label: t.lessons, href: `/admin/courses/${course.id}/lessons` }, { label: lesson.title }),
      actions: ui.button({ label: t.previewLesson, icon: "external", href: `/courses/${course.slug}/lessons/${lesson.id}`, attrs: { target: "_blank", rel: "noopener" } }),
      width: "narrow",
      status: error ? 400 : 200,
      main: html`${flash(c)}${lessonForm}${video}${filesCard}`,
      styles,
      scripts: ["/assets/admin-upload.js"],
      allow: bucket ? { connect: [bucket] } : undefined,
    });
  };

  routes.get("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}", async (c) => {
    await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    return lessonPage(c, course, lesson, lesson, null);
  });

  routes.post("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}", async (c) => {
    const t = T(c);
    const teacher = await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    const f = await form(c);
    const input = { title: f.title ?? "", body: (f.body ?? "").replace(/\r\n/g, "\n"), free_preview: f.free_preview === "1" };
    try {
      d.updateLesson(lesson, input, teacher);
      return back(c, `/admin/courses/${course.id}/lessons/${lesson.id}`, "saved");
    } catch (err) {
      return lessonPage(c, course, lesson, { ...lesson, title: input.title, body: input.body, free_preview: input.free_preview ? 1 : 0 }, errorText(t, err));
    }
  });

  routes.post("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}/embed", async (c) => {
    const t = T(c);
    const teacher = await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    const path = `/admin/courses/${course.id}/lessons/${lesson.id}`;
    try {
      await d.setEmbed(lesson, { url: (await form(c)).url ?? "" }, teacher);
    } catch (err) {
      errorText(t, err);
      return c.redirect(`${path}?error=embed`, 303);
    }
    return back(c, path, "embedSaved");
  });

  routes.post("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}/files/:file{[0-9]+}/delete", async (c) => {
    const teacher = await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    const file = d.fileById(idOf(c, "file"));
    if (file.lesson_id !== lesson.id) throw new HTTPException(404, { message: "No such file" });
    await d.deleteFile(file, teacher);
    return back(c, `/admin/courses/${course.id}/lessons/${lesson.id}`, "fileRemoved");
  });

  routes.post("/admin/courses/:id{[0-9]+}/lessons/:lesson{[0-9]+}/video/delete", async (c) => {
    const teacher = await d.requireTeacher(c);
    const { course, lesson } = lessonOf(c);
    await d.removeVideo(lesson, teacher);
    return back(c, `/admin/courses/${course.id}/lessons/${lesson.id}`, "videoRemoved");
  });

  // ---------- Students ----------

  routes.get("/admin/courses/:id{[0-9]+}/students", async (c) => {
    const t = T(c);
    await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    const lang = app.lang(c);
    const lessonCount = count("SELECT count(*) AS n FROM lessons WHERE course_id = ?", course.id);
    const rows = db
      .prepare(
        `SELECT e.*, u.name AS user_name,
                (SELECT count(*) FROM progress p JOIN lessons l ON l.id = p.lesson_id WHERE p.user_id = u.id AND l.course_id = e.course_id) AS completed
           FROM enrollments e LEFT JOIN user u ON lower(u.email) = e.email
          WHERE e.course_id = ? ORDER BY e.revoked_at IS NOT NULL, e.created_at DESC, e.id DESC`,
      )
      .all(course.id) as unknown as (EnrollmentRow & { user_name: string | null; completed: number })[];
    const error = c.req.query("error") === "email" ? ui.alert({ tone: "danger", text: t.errors.email, role: "alert" }) : "";
    const invite = ui.card({
      title: t.inviteTitle,
      description: t.inviteText,
      form: { method: "post", action: `/admin/courses/${course.id}/students` },
      body: html`<div class="lms-add">${ui.input({ label: t.inviteEmail, name: "email", type: "email", required: true, autocomplete: "off" })}${ui.button({ label: t.inviteButton, type: "submit", variant: "primary", icon: "mail" })}</div>`,
    });
    const action = (r: EnrollmentRow) =>
      r.revoked_at === null
        ? html`<form method="post" action="/admin/courses/${course.id}/students/${r.id}/revoke" class="lms-inline" data-kb-confirm="${t.revokeConfirm}">${ui.button({ label: t.revoke, size: "sm", variant: "ghost", type: "submit" })}</form>`
        : html`<form method="post" action="/admin/courses/${course.id}/students/${r.id}/restore" class="lms-inline">${ui.button({ label: t.restore, size: "sm", variant: "secondary", type: "submit" })}</form>`;
    const table = ui.table({
      caption: t.students,
      columns: [{ label: t.student, primary: true }, { label: t.source }, { label: t.progress }, { label: t.added }, { label: t.status }, { label: "", actions: true }],
      rows: rows.map((r) => [
        html`<span class="lms-student"><strong>${r.email}</strong><span class="text-muted-foreground">${r.user_name ?? t.notSignedIn}</span></span>`,
        r.source === "order" ? ui.badge(t.sourceOrder, "accent") : ui.badge(t.sourceManual, "neutral"),
        lessonCount > 0 ? ui.progress({ value: r.completed, max: lessonCount, text: `${r.completed} / ${lessonCount}` }) : html`<span class="text-muted-foreground">–</span>`,
        date(lang, r.created_at),
        r.revoked_at === null ? ui.badge(t.active, "success") : ui.badge(t.revoked, "danger"),
        action(r),
      ]),
      empty: ui.empty({ icon: "users", title: t.studentsEmpty.title, text: t.studentsEmpty.text, bare: true }),
    });
    const openNote = course.sku === null && course.restricted !== 1 ? ui.alert({ tone: "neutral", text: t.openCourseNote }) : "";
    return app.renderAppPage(c, {
      title: course.title,
      description: t.studentsDescription,
      breadcrumbs: crumbs(t, course, { label: t.students }),
      actions: studentView(t, course),
      main: html`${tabs(t, course, "students")}${flash(c)}${error}${openNote}${invite}${table}`,
      styles,
    });
  });

  routes.post("/admin/courses/:id{[0-9]+}/students", async (c) => {
    const t = T(c);
    const teacher = await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    const f = await form(c);
    try {
      const { changed, notified } = await d.enrol(c, course, { email: f.email ?? "" }, teacher, true);
      return back(c, `/admin/courses/${course.id}/students`, !changed ? "alreadyInvited" : notified ? "invited" : "addedNoMail");
    } catch (err) {
      errorText(t, err);
      return c.redirect(`/admin/courses/${course.id}/students?error=email`, 303);
    }
  });

  routes.post("/admin/courses/:id{[0-9]+}/students/:enrollment{[0-9]+}/:action{revoke|restore}", async (c) => {
    const teacher = await d.requireTeacher(c);
    const course = d.courseById(idOf(c, "id"));
    const row = d.enrollmentById(idOf(c, "enrollment"));
    if (row.course_id !== course.id) throw new HTTPException(404, { message: "No such enrollment" });
    const action = c.req.param("action") as "revoke" | "restore";
    d.setEnrollment(row, action, teacher);
    return back(c, `/admin/courses/${course.id}/students`, action === "revoke" ? "revoked" : "restored");
  });
}
