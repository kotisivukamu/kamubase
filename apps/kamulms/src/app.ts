import {
  type App,
  type Config,
  type Context,
  createApp,
  type Env,
  HTTPException,
  randomToken,
  readEnv,
  type SendEmailOverride,
  type ToolSuperadmin,
  type User,
  verifyHmacSha256Hex,
} from "@kamubase/core";
import { magicLink } from "better-auth/plugins";
import { commerceConfig, createSync, type SyncResult } from "./commerce.ts";
import { addTeacherPages } from "./admin.ts";
import { teacherTexts } from "./admintext.ts";
import { addCertificate } from "./certificate.ts";
import { embedOf, hasVideo, parseEmbed } from "./embed.ts";
import { addPages, playerPage } from "./pages.ts";
import { texts } from "./text.ts";
import { addLmsTools, type StudentRow } from "./tools.ts";

export type { SyncResult } from "./commerce.ts";

const DEFAULT_NAME = "Kurssit";
// Short, so a link copied out of the page (or kept after a revoke or a
// refund) soon stops working; the player asks for a new URL when the old
// one fails, and resumes where it was.
const VIDEO_URL_SECONDS = 15 * 60;
const UPLOAD_URL_SECONDS = 3600;
// A lesson file's download link is followed at once (a redirect), so it can be short.
const FILE_URL_SECONDS = 5 * 60;
export const DEFAULT_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const DEFAULT_FILES_PER_LESSON = 20;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;
export const VIDEO_TYPES: Record<string, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };
/** The library's upload limit when KAMUBASE_MAX_UPLOAD_BYTES is not set. */
const DEFAULT_MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

const SLUG = /^[a-z0-9][a-z0-9-]{0,80}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 5000;
const MAX_BODY = 100_000;
const MAX_SKU = 200;
const MAX_URL = 2000;

/** The app's rate limits (AGENTS.md, "Rate limits"); tests change them by name through `config.limits`. */
export const LMS_LIMITS = {
  /** R6: invite mails a teacher sends, over every course; past it, 429. */
  invites: { name: "course invite", by: "account", max: 50, per: 86400, window: "sliding", durable: true },
  /** R6: invite mails to one address, over every course; past it the enrolment is made without a mail. */
  inviteRecipient: { name: "course invite recipient", by: "recipient", max: 3, per: 86400, window: "sliding" },
  /** R7: kamucommerce webhooks with a bad signature, per client; past it, 429 before any work. */
  hookFailure: { name: "commerce hook failure", by: "client", max: 10, per: 3600 },
} as const;

export type { CourseRow, EnrollmentRow, LessonFileRow, LessonRow };

export interface LmsOptions {
  /** Overrides the environment for the library; meant for tests. */
  config?: Config;
  /** Replaces the send-API/log mailer; tests capture messages with it. */
  sendEmail?: SendEmailOverride;
  /** Where KAMULMS_* variables (and, without `config`, the library's) are read from. Default the process environment. */
  env?: Env;
  /** Used for kamucommerce calls; tests stub it. Default the global fetch. */
  fetch?: typeof fetch;
  /** A customer's own migrations folder(s), applied after the LMS's. File names must not repeat the LMS's. */
  migrations?: string | URL | (string | URL)[];
  /** Lesson files: the largest file in bytes (default 25 MiB) and how many one lesson holds (default 20). */
  files?: { maxBytes?: number; perLesson?: number };
}

export type Lms = App & {
  /** Reads orders from kamucommerce and enrols, restores or revokes. Never throws. */
  syncOrders(): Promise<SyncResult>;
};

interface CourseRow {
  id: number;
  slug: string;
  title: string;
  description: string;
  sku: string | null;
  published: number;
  sequential: number;
  restricted: number;
  buy_url: string | null;
  created_at: string;
}

/** A course with its lesson count and active (not revoked) student count. */
export type CourseWithCounts = CourseRow & { lesson_count: number; student_count: number };

interface LessonRow {
  id: number;
  course_id: number;
  position: number;
  title: string;
  body: string;
  video_key: string | null;
  embed_provider: string | null;
  embed_id: string | null;
  embed_hash: string | null;
  free_preview: number;
  created_at: string;
}

interface LessonFileRow {
  id: number;
  lesson_id: number;
  key: string;
  name: string;
  content_type: string;
  size: number;
  ready: number;
  created_at: string;
}

/** A lesson file as students and teachers see it. */
const fileJson = (f: LessonFileRow) => ({ id: f.id, name: f.name, content_type: f.content_type, size: f.size, created_at: f.created_at });

/**
 * A stored file's last key segment from its name: ASCII letters, digits,
 * dots, dashes and underscores (ä → a), starting with a letter or digit, at
 * most 100 characters with the extension kept. The download's file name.
 */
export function fileKeyName(name: string): string {
  const ascii = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-{2,}/g, "-");
  const dot = name.lastIndexOf(".");
  const ext = dot >= 0 && /^\.[A-Za-z0-9]{1,10}$/.test(name.slice(dot)) ? name.slice(dot) : "";
  const stem = ascii(ext ? name.slice(0, dot) : name)
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 100 - ext.length)
    .replace(/[^A-Za-z0-9]+$/, "");
  return (stem || "file") + ext;
}

interface EnrollmentRow {
  id: number;
  course_id: number;
  email: string;
  source: "order" | "manual";
  order_id: string | null;
  revoked_at: string | null;
  notified_at: string | null;
  invited_by: string | null;
  created_at: string;
}

type LockReason = "sign_in" | "not_enrolled" | "previous_lesson";

/** Who does a teacher's operation: a teacher (a user account) or a superadmin through an agent (/mcp). */
export type Actor = User | ToolSuperadmin;
/** The key of an actor's own rate limits: a teacher's account id, or the superadmin's address. */
const actorKey = (by: Actor) => (by.pool === "superadmin" ? `superadmin:${by.email}` : by.id);

/** A student and whether the same account holds the teacher role (as `requireRole` decides for this request). */
interface Viewer {
  user: User | null;
  teacher: boolean;
}

const bad = (message: string) => new HTTPException(400, { message });

export function courseJson(c: CourseRow) {
  return {
    id: c.id,
    slug: c.slug,
    title: c.title,
    description: c.description,
    sku: c.sku,
    published: c.published === 1,
    sequential: c.sequential === 1,
    // Only enrolled students (invited, or bought with the SKU) open it.
    restricted: c.restricted === 1 || c.sku !== null,
    // Where to buy it, for those without access; only with a SKU.
    buy_url: c.buy_url,
    created_at: c.created_at,
  };
}

function enrollmentJson(e: EnrollmentRow) {
  return {
    id: e.id,
    course_id: e.course_id,
    email: e.email,
    source: e.source,
    order_id: e.order_id,
    revoked_at: e.revoked_at,
    notified_at: e.notified_at,
    invited_by: e.invited_by,
    created_at: e.created_at,
  };
}

async function readJson(c: Context): Promise<Record<string, unknown>> {
  const input = await c.req.json().catch(() => null);
  if (input === null || typeof input !== "object" || Array.isArray(input)) throw bad("Body must be a JSON object");
  return input as Record<string, unknown>;
}

export function text(input: Record<string, unknown>, field: string, min: number, max: number): string {
  const value = input[field];
  if (typeof value !== "string") throw bad(`${field} must be a string`);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > max) throw bad(`${field} must be ${min}-${max} characters`);
  return trimmed;
}

/**
 * A one-line text (a title): control characters, line and paragraph
 * separators become one space. A course title goes into mail subjects and
 * texts, where a line break would let it write a mail of its own.
 */
export function line(input: Record<string, unknown>, field: string, min: number, max: number): string {
  const value = input[field];
  if (typeof value !== "string") throw bad(`${field} must be a string`);
  return text({ [field]: value.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, " ").replace(/ {2,}/g, " ") }, field, min, max);
}

export function flag(input: Record<string, unknown>, field: string): number {
  const value = input[field];
  if (typeof value !== "boolean") throw bad(`${field} must be true or false`);
  return value ? 1 : 0;
}

export function slugOf(input: Record<string, unknown>): string {
  const slug = input.slug;
  if (typeof slug !== "string" || !SLUG.test(slug)) {
    throw bad("slug must be lowercase letters, digits and dashes, starting with a letter or digit, at most 81 characters");
  }
  return slug;
}

/** null and "" both mean the course is open to every signed-in user. */
export function skuOf(input: Record<string, unknown>): string | null {
  const sku = input.sku;
  if (sku === null || sku === "") return null;
  if (typeof sku !== "string" || sku.trim() === "" || sku.trim().length > MAX_SKU) {
    throw bad(`sku must be null or a string of 1-${MAX_SKU} characters`);
  }
  return sku.trim();
}

/** null and "" mean none; else an https:// address without user info, at most 2000 characters. */
export function buyUrlOf(input: Record<string, unknown>): string | null {
  const value = input.buy_url;
  if (value === null || value === "") return null;
  const text = typeof value === "string" ? value.trim() : "";
  let url: URL | null = null;
  try {
    url = text && text.length <= MAX_URL ? new URL(text) : null;
  } catch {}
  if (!url || url.protocol !== "https:" || url.username || url.password || !url.hostname.includes(".")) {
    throw bad("buy_url must be null or an https:// address");
  }
  return url.href;
}

export function emailOf(input: Record<string, unknown>): string {
  const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL.test(email)) throw bad("email must be an email address");
  return email;
}

function idParam(c: Context, name: string, what: string): number {
  const id = Number(c.req.param(name));
  if (!Number.isSafeInteger(id) || id <= 0) throw new HTTPException(404, { message: `No such ${what}` });
  return id;
}

export async function createLms(options: LmsOptions = {}): Promise<Lms> {
  const env = options.env ?? readEnv();
  const fileMaxBytes = options.files?.maxBytes ?? DEFAULT_FILE_MAX_BYTES;
  const filesPerLesson = options.files?.perLesson ?? DEFAULT_FILES_PER_LESSON;
  if (!Number.isSafeInteger(fileMaxBytes) || fileMaxBytes < 1) throw new Error("files.maxBytes must be a positive whole number of bytes");
  if (!Number.isSafeInteger(filesPerLesson) || filesPerLesson < 0) throw new Error("files.perLesson must be a whole number");
  const extra = options.migrations === undefined ? [] : Array.isArray(options.migrations) ? options.migrations : [options.migrations];

  const app = await createApp({
    // Teachers are user accounts with the `teacher` role, given by a
    // superadmin in the control plane; they sign in on the front page like
    // students. The role counts on this instance's own pages only (courses,
    // enrolments by address and their mails are too much power to lend to
    // another site).
    roles: [
      {
        name: "teacher",
        label: { fi: "Opettaja", en: "Teacher", sv: "Lärare" },
        description: { fi: "Tekee kursseja ja oppitunteja ja kutsuu opiskelijoita.", en: "Makes courses and lessons and invites students.", sv: "Gör kurser och lektioner och bjuder in studerande." },
      },
    ],
    // Name, language, logo and accent come from KAMUBASE_SITE_*, as for every app.
    site: { name: DEFAULT_NAME },
    appType: "lms",
    agentInstructions:
      "This is a course platform (courses, lessons with videos and files, students). You act as the superadmin: write courses and lessons, add videos (a YouTube or Vimeo link, or an upload in two steps), add and revoke students, and find out why a student cannot see a course with student_status before changing anything. A course is shown to students only when published.",
    defaultIntro: { fi: teacherTexts("fi").intro, en: teacherTexts("en").intro },
    config: options.config,
    env,
    sendEmail: options.sendEmail,
    migrations: [new URL("../migrations", import.meta.url), ...extra],
    // Students sign in by emailed link only: the link proves the address,
    // and a purchase is matched to a student by that address.
    auth: ({ sendEmail }) => ({
      emailAndPassword: { enabled: false },
      plugins: [
        magicLink({
          storeToken: "hashed",
          sendMagicLink: async ({ email, url }) => {
            await sendEmail({ to: email, ...copy.magicLink(url) });
          },
        }),
      ],
    }),
  });
  if (app.site.lang !== "fi" && app.site.lang !== "en") {
    app.close();
    throw new Error(`KAMUBASE_SITE_LANG must be fi or en for @kamubase/courses, not ${app.site.lang}`);
  }
  const copy = texts(app.site.lang);
  const { db, routes, storage } = app;
  let closed = false;

  // ---------- Access ----------

  const viewerOf = async (c: Context): Promise<Viewer> => {
    const user = await app.getUser(c);
    return { user, teacher: user !== null && (await app.getUserWithRole(c, "teacher")) !== null };
  };

  // Every teacher check goes through here: a user holding the `teacher` role.
  const requireTeacher = (c: Context): Promise<User> => app.requireRole(c, "teacher");

  const activeEnrollment = db.prepare(
    "SELECT 1 FROM enrollments WHERE course_id = ? AND email = ? AND revoked_at IS NULL",
  );

  /** Why the viewer cannot open the course's non-preview lessons, or null when they can. */
  const courseLock = (viewer: Viewer, course: CourseRow): "sign_in" | "not_enrolled" | null => {
    if (viewer.teacher) return null;
    if (!viewer.user) return "sign_in";
    if (course.sku === null && course.restricted !== 1) return null;
    // An enrolment is matched by email, so the address must be proven.
    if (!viewer.user.emailVerified) return "not_enrolled";
    return activeEnrollment.get(course.id, viewer.user.email.toLowerCase()) ? null : "not_enrolled";
  };

  const completedIn = (viewer: Viewer, courseId: number): Map<number, string> => {
    if (!viewer.user) return new Map();
    const rows = db
      .prepare(
        `SELECT p.lesson_id, p.completed_at FROM progress p JOIN lessons l ON l.id = p.lesson_id
          WHERE p.user_id = ? AND l.course_id = ?`,
      )
      .all(viewer.user.id, courseId) as { lesson_id: number; completed_at: string }[];
    return new Map(rows.map((r) => [r.lesson_id, r.completed_at]));
  };

  const readyFiles = (lessonId: number) =>
    db.prepare("SELECT * FROM lesson_files WHERE lesson_id = ? AND ready = 1 ORDER BY id").all(lessonId) as unknown as LessonFileRow[];

  const lessonsOf = (courseId: number) =>
    db.prepare("SELECT * FROM lessons WHERE course_id = ? ORDER BY position, id").all(courseId) as unknown as LessonRow[];

  /** Every lesson of the course with its lock state for the viewer. */
  const lessonStates = (viewer: Viewer, course: CourseRow) => {
    const lock = courseLock(viewer, course);
    const completed = completedIn(viewer, course.id);
    let earlierDone = true;
    return lessonsOf(course.id).map((lesson) => {
      let reason: LockReason | null = null;
      if (!viewer.teacher && lesson.free_preview !== 1) {
        if (lock) reason = lock;
        else if (course.sequential === 1 && !earlierDone) reason = "previous_lesson";
      }
      earlierDone &&= completed.has(lesson.id);
      return { lesson, locked: reason !== null, reason, completed_at: completed.get(lesson.id) ?? null };
    });
  };

  const courseBySlug = (viewer: Viewer, slug: string): CourseRow => {
    const course = db.prepare("SELECT * FROM courses WHERE slug = ?").get(slug) as CourseRow | undefined;
    if (!course || (course.published !== 1 && !viewer.teacher)) throw new HTTPException(404, { message: "No such course" });
    return course;
  };

  /** The lesson and its state for the viewer; 404 when its course is not visible to them. */
  const lessonFor = (viewer: Viewer, lessonId: number) => {
    const lesson = db.prepare("SELECT * FROM lessons WHERE id = ?").get(lessonId) as LessonRow | undefined;
    const course = lesson && (db.prepare("SELECT * FROM courses WHERE id = ?").get(lesson.course_id) as CourseRow | undefined);
    if (!lesson || !course || (course.published !== 1 && !viewer.teacher)) {
      throw new HTTPException(404, { message: "No such lesson" });
    }
    const state = lessonStates(viewer, course).find((s) => s.lesson.id === lessonId)!;
    return { course, ...state };
  };

  const locked = (c: Context, reason: LockReason) =>
    c.json({ error: reason === "sign_in" ? "Sign in required" : "Lesson is locked", reason }, reason === "sign_in" ? 401 : 403);

  // ---------- Student API ----------

  routes.get("/api/me", async (c) => {
    const viewer = await viewerOf(c);
    const user = viewer.user && { id: viewer.user.id, email: viewer.user.email, name: viewer.user.name };
    return c.json({ user, teacher: viewer.teacher });
  });

  routes.get("/api/courses", async (c) => {
    const viewer = await viewerOf(c);
    const rows = db
      .prepare(`SELECT * FROM courses ${viewer.teacher ? "" : "WHERE published = 1"} ORDER BY created_at, id`)
      .all() as unknown as CourseRow[];
    const lessonCount = db.prepare("SELECT count(*) AS n FROM lessons WHERE course_id = ?");
    const courses = rows.map((course) => {
      const lock = courseLock(viewer, course);
      return {
        ...courseJson(course),
        lesson_count: (lessonCount.get(course.id) as { n: number }).n,
        completed_count: completedIn(viewer, course.id).size,
        access: lock === null,
        reason: lock,
      };
    });
    return c.json({ courses });
  });

  routes.get("/api/courses/:slug", async (c) => {
    const viewer = await viewerOf(c);
    const course = courseBySlug(viewer, c.req.param("slug"));
    const lock = courseLock(viewer, course);
    const lessons = lessonStates(viewer, course).map(({ lesson, locked, reason, completed_at }) => ({
      id: lesson.id,
      position: lesson.position,
      title: lesson.title,
      free_preview: lesson.free_preview === 1,
      has_video: hasVideo(lesson),
      completed: completed_at !== null,
      locked,
      reason,
    }));
    return c.json({ course: { ...courseJson(course), access: lock === null, reason: lock }, lessons });
  });

  routes.get("/api/lessons/:id", async (c) => {
    const viewer = await viewerOf(c);
    const { course, lesson, reason, completed_at } = lessonFor(viewer, idParam(c, "id", "lesson"));
    if (reason) return locked(c, reason);
    return c.json({
      lesson: {
        id: lesson.id,
        course_id: course.id,
        course_slug: course.slug,
        position: lesson.position,
        title: lesson.title,
        body: lesson.body,
        free_preview: lesson.free_preview === 1,
        has_video: hasVideo(lesson),
        // A YouTube or Vimeo video, played on /lessons/:id/player; null for an uploaded file or none.
        embed: embedOf(lesson),
        // Download each with GET /api/lessons/:id/files/:file.
        files: readyFiles(lesson.id).map(fileJson),
        completed: completed_at !== null,
        completed_at,
      },
    });
  });

  // A lesson file: after the gate, a redirect to a short-lived signed URL.
  routes.get("/api/lessons/:id/files/:file", async (c) => {
    const viewer = await viewerOf(c);
    const { lesson, reason } = lessonFor(viewer, idParam(c, "id", "lesson"));
    if (reason) return locked(c, reason);
    const file = db.prepare("SELECT * FROM lesson_files WHERE id = ? AND lesson_id = ? AND ready = 1").get(idParam(c, "file", "file"), lesson.id) as LessonFileRow | undefined;
    if (!file) throw new HTTPException(404, { message: "No such file" });
    const url = await storage.downloadUrl(file.key, { expiresIn: FILE_URL_SECONDS });
    return c.redirect(url, 302);
  });

  routes.get("/api/lessons/:id/video", async (c) => {
    const viewer = await viewerOf(c);
    const { lesson, reason } = lessonFor(viewer, idParam(c, "id", "lesson"));
    if (reason) return locked(c, reason);
    if (lesson.video_key === null) {
      throw new HTTPException(404, { message: embedOf(lesson) ? "The lesson's video is embedded, not uploaded" : "Lesson has no video" });
    }
    const url = await storage.downloadUrl(lesson.video_key, { expiresIn: VIDEO_URL_SECONDS });
    return c.json({ url, expires_in: VIDEO_URL_SECONDS }, 200, { "cache-control": "no-store" });
  });

  // The embedded video's own page, framed by the lesson page: the only page
  // whose CSP allows the provider's frame origin. The gate is the lesson's,
  // so a locked lesson shows neither the player nor the video id.
  routes.get("/lessons/:id/player", async (c) => {
    const viewer = await viewerOf(c);
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id) || id <= 0) return playerPage(c, app.site, { status: 404 });
    let found: ReturnType<typeof lessonFor>;
    try {
      found = lessonFor(viewer, id);
    } catch {
      return playerPage(c, app.site, { status: 404 });
    }
    if (found.reason) return playerPage(c, app.site, { status: found.reason === "sign_in" ? 401 : 403 });
    const embed = embedOf(found.lesson);
    if (!embed) return playerPage(c, app.site, { status: 404 });
    return playerPage(c, app.site, { status: 200, embed, title: found.lesson.title });
  });

  routes.post("/api/lessons/:id/complete", async (c) => {
    const user = await app.requireUser(c);
    const viewer = { user, teacher: (await app.getUserWithRole(c, "teacher")) !== null };
    const { lesson, reason } = lessonFor(viewer, idParam(c, "id", "lesson"));
    if (reason) return locked(c, reason);
    db.prepare("INSERT OR IGNORE INTO progress (user_id, lesson_id) VALUES (?, ?)").run(user.id, lesson.id);
    return c.json({ completed: true });
  });

  routes.delete("/api/lessons/:id/complete", async (c) => {
    const user = await app.requireUser(c);
    const viewer = { user, teacher: (await app.getUserWithRole(c, "teacher")) !== null };
    const { lesson } = lessonFor(viewer, idParam(c, "id", "lesson"));
    db.prepare("DELETE FROM progress WHERE user_id = ? AND lesson_id = ?").run(user.id, lesson.id);
    return c.json({ completed: false });
  });

  // ---------- Teacher API: courses ----------

  const courseById = (id: number): CourseRow => {
    const course = db.prepare("SELECT * FROM courses WHERE id = ?").get(id) as CourseRow | undefined;
    if (!course) throw new HTTPException(404, { message: "No such course" });
    return course;
  };

  const coursesWithCounts = (view: "all" | "published" | "drafts" = "all"): CourseWithCounts[] =>
    db
      .prepare(
        `SELECT c.*, (SELECT count(*) FROM lessons l WHERE l.course_id = c.id) AS lesson_count,
                (SELECT count(*) FROM enrollments e WHERE e.course_id = c.id AND e.revoked_at IS NULL) AS student_count
           FROM courses c WHERE (? = 'all' OR c.published = ?) ORDER BY c.created_at DESC, c.id DESC`,
      )
      .all(view, view === "published" ? 1 : 0) as unknown as CourseWithCounts[];

  const slugTaken = (slug: string, exceptId = 0) =>
    db.prepare("SELECT 1 FROM courses WHERE slug = ? AND id <> ?").get(slug, exceptId) !== undefined;

  // A failed object delete must not undo the database change; it leaves an orphan file, which is logged.
  const deleteVideo = async (key: string | null) => {
    if (key === null) return;
    try {
      await storage.delete(key);
    } catch (err) {
      console.error(`kamulms: deleting ${key} failed:`, err);
    }
  };

  // The teacher's operations, shared by the JSON API below and the admin
  // pages (admin.ts). Each validates its input and throws a 400/404/409,
  // and records itself in the audit trail as `by` (once, whichever caller).
  const createCourse = (input: Record<string, unknown>, by: Actor): CourseRow => {
    const slug = slugOf(input);
    const title = line(input, "title", 1, MAX_TITLE);
    const description = input.description === undefined ? "" : text(input, "description", 0, MAX_DESCRIPTION);
    const sku = input.sku === undefined ? null : skuOf(input);
    const published = input.published === undefined ? 0 : flag(input, "published");
    const sequential = input.sequential === undefined ? 0 : flag(input, "sequential");
    const restricted = input.restricted === undefined ? (sku === null ? 0 : 1) : flag(input, "restricted");
    const buyUrl = input.buy_url === undefined ? null : buyUrlOf(input);
    if (buyUrl !== null && sku === null) throw bad("buy_url needs a sku: only a course sold in the shop is bought");
    if (slugTaken(slug)) throw new HTTPException(409, { message: "slug is already in use" });
    const result = db
      .prepare("INSERT INTO courses (slug, title, description, sku, published, sequential, restricted, buy_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(slug, title, description, sku, published, sequential, restricted, buyUrl);
    const course = courseById(Number(result.lastInsertRowid));
    app.audit(by, "course.create", course.slug, course.title);
    return course;
  };

  const updateCourse = (course: CourseRow, input: Record<string, unknown>, by: Actor): CourseRow => {
    const next = { ...course };
    if (input.slug !== undefined) next.slug = slugOf(input);
    if (input.title !== undefined) next.title = line(input, "title", 1, MAX_TITLE);
    if (input.description !== undefined) next.description = text(input, "description", 0, MAX_DESCRIPTION);
    if (input.sku !== undefined) next.sku = skuOf(input);
    if (input.published !== undefined) next.published = flag(input, "published");
    if (input.sequential !== undefined) next.sequential = flag(input, "sequential");
    if (input.restricted !== undefined) next.restricted = flag(input, "restricted");
    // A SKU alone (the API before `restricted`) decides both ways: set, the course is closed; null, open.
    else if (input.sku !== undefined) next.restricted = next.sku !== null ? 1 : 0;
    if (input.buy_url !== undefined) next.buy_url = buyUrlOf(input);
    // A course no longer sold has nowhere to be bought.
    if (next.sku === null) {
      if (input.buy_url !== undefined && next.buy_url !== null) throw bad("buy_url needs a sku: only a course sold in the shop is bought");
      next.buy_url = null;
    }
    if (next.slug !== course.slug && slugTaken(next.slug, course.id)) {
      throw new HTTPException(409, { message: "slug is already in use" });
    }
    db.prepare("UPDATE courses SET slug = ?, title = ?, description = ?, sku = ?, published = ?, sequential = ?, restricted = ?, buy_url = ? WHERE id = ?").run(
      next.slug,
      next.title,
      next.description,
      next.sku,
      next.published,
      next.sequential,
      next.restricted,
      next.buy_url,
      course.id,
    );
    app.audit(by, "course.update", next.slug, next.title);
    return courseById(course.id);
  };

  const deleteCourse = async (course: CourseRow, by: Actor) => {
    const keys = lessonsOf(course.id).map((l) => l.video_key);
    const files = (db.prepare("SELECT f.key FROM lesson_files f JOIN lessons l ON l.id = f.lesson_id WHERE l.course_id = ?").all(course.id) as { key: string }[]).map((f) => f.key);
    // Lessons, their files' rows, enrolments, progress and sync records go with it (ON DELETE CASCADE).
    db.prepare("DELETE FROM courses WHERE id = ?").run(course.id);
    app.audit(by, "course.delete", course.slug, course.title);
    for (const key of [...keys, ...files]) await deleteVideo(key);
  };

  routes.post("/api/teacher/courses", async (c) => {
    const teacher = await requireTeacher(c);
    return c.json({ course: courseJson(createCourse(await readJson(c), teacher)) }, 201);
  });

  routes.patch("/api/teacher/courses/:id", async (c) => {
    const teacher = await requireTeacher(c);
    const course = courseById(idParam(c, "id", "course"));
    return c.json({ course: courseJson(updateCourse(course, await readJson(c), teacher)) });
  });

  routes.delete("/api/teacher/courses/:id", async (c) => {
    const teacher = await requireTeacher(c);
    await deleteCourse(courseById(idParam(c, "id", "course")), teacher);
    return c.json({ ok: true });
  });

  // ---------- Teacher API: lessons ----------

  const lessonById = (id: number): LessonRow => {
    const lesson = db.prepare("SELECT * FROM lessons WHERE id = ?").get(id) as LessonRow | undefined;
    if (!lesson) throw new HTTPException(404, { message: "No such lesson" });
    return lesson;
  };

  const lessonJson = (l: LessonRow) => ({
    id: l.id,
    course_id: l.course_id,
    position: l.position,
    title: l.title,
    body: l.body,
    free_preview: l.free_preview === 1,
    has_video: hasVideo(l),
    video_key: l.video_key,
    embed: embedOf(l),
    files: readyFiles(l.id).map(fileJson),
    created_at: l.created_at,
  });

  routes.get("/api/teacher/courses/:id/lessons", async (c) => {
    await requireTeacher(c);
    const course = courseById(idParam(c, "id", "course"));
    return c.json({ course: courseJson(course), lessons: lessonsOf(course.id).map(lessonJson) });
  });

  const createLesson = (course: CourseRow, input: Record<string, unknown>, by: Actor): LessonRow => {
    const title = line(input, "title", 1, MAX_TITLE);
    const body = input.body === undefined ? "" : text(input, "body", 0, MAX_BODY);
    const freePreview = input.free_preview === undefined ? 0 : flag(input, "free_preview");
    const { n } = db.prepare("SELECT coalesce(max(position), 0) AS n FROM lessons WHERE course_id = ?").get(course.id) as { n: number };
    const result = db
      .prepare("INSERT INTO lessons (course_id, position, title, body, free_preview) VALUES (?, ?, ?, ?, ?)")
      .run(course.id, n + 1, title, body, freePreview);
    app.audit(by, "lesson.create", course.slug, title);
    return lessonById(Number(result.lastInsertRowid));
  };

  /** A lesson's change in the audit trail, named by its course. */
  const auditLesson = (by: Actor, action: string, lesson: LessonRow, title = lesson.title) => {
    const course = db.prepare("SELECT slug FROM courses WHERE id = ?").get(lesson.course_id) as { slug: string } | undefined;
    app.audit(by, action, course?.slug, title);
  };

  const updateLesson = (lesson: LessonRow, input: Record<string, unknown>, by: Actor): LessonRow => {
    const title = input.title === undefined ? lesson.title : line(input, "title", 1, MAX_TITLE);
    const body = input.body === undefined ? lesson.body : text(input, "body", 0, MAX_BODY);
    const freePreview = input.free_preview === undefined ? lesson.free_preview : flag(input, "free_preview");
    db.prepare("UPDATE lessons SET title = ?, body = ?, free_preview = ? WHERE id = ?").run(title, body, freePreview, lesson.id);
    auditLesson(by, "lesson.update", lesson, title);
    return lessonById(lesson.id);
  };

  routes.post("/api/teacher/courses/:id/lessons", async (c) => {
    const teacher = await requireTeacher(c);
    const course = courseById(idParam(c, "id", "course"));
    return c.json({ lesson: lessonJson(createLesson(course, await readJson(c), teacher)) }, 201);
  });

  routes.patch("/api/teacher/lessons/:id", async (c) => {
    const teacher = await requireTeacher(c);
    const lesson = lessonById(idParam(c, "id", "lesson"));
    return c.json({ lesson: lessonJson(updateLesson(lesson, await readJson(c), teacher)) });
  });

  const deleteLesson = async (lesson: LessonRow, by: Actor) => {
    const files = (db.prepare("SELECT key FROM lesson_files WHERE lesson_id = ?").all(lesson.id) as { key: string }[]).map((f) => f.key);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM lessons WHERE id = ?").run(lesson.id);
      // Positions stay 1..n without gaps.
      db.prepare("UPDATE lessons SET position = position - 1 WHERE course_id = ? AND position > ?").run(lesson.course_id, lesson.position);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    auditLesson(by, "lesson.delete", lesson);
    await deleteVideo(lesson.video_key);
    for (const key of files) await deleteVideo(key);
  };

  routes.delete("/api/teacher/lessons/:id", async (c) => {
    const teacher = await requireTeacher(c);
    await deleteLesson(lessonById(idParam(c, "id", "lesson")), teacher);
    return c.json({ ok: true });
  });

  const reorderLessons = (course: CourseRow, ids: unknown, by: Actor) => {
    const current = lessonsOf(course.id).map((l) => l.id);
    const valid =
      Array.isArray(ids) &&
      ids.length === current.length &&
      new Set(ids).size === ids.length &&
      ids.every((id) => typeof id === "number" && current.includes(id));
    if (!valid) throw bad("lesson_ids must list every lesson id of the course exactly once");
    const setPosition = db.prepare("UPDATE lessons SET position = ? WHERE id = ?");
    db.exec("BEGIN IMMEDIATE");
    try {
      (ids as number[]).forEach((id, i) => setPosition.run(i + 1, id));
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    app.audit(by, "lesson.reorder", course.slug, course.title);
  };

  /** Moves one lesson to a position (1 is first), the others shifting; the admin page's up and down. */
  const moveLesson = (course: CourseRow, lesson: LessonRow, position: number, by: Actor) => {
    if (lesson.course_id !== course.id) throw new HTTPException(404, { message: "No such lesson" });
    const ids = lessonsOf(course.id).map((l) => l.id);
    if (!Number.isSafeInteger(position) || position < 1 || position > ids.length) throw bad(`position must be 1 to ${ids.length}`);
    const from = ids.indexOf(lesson.id);
    if (from === position - 1) return;
    ids.splice(from, 1);
    ids.splice(position - 1, 0, lesson.id);
    reorderLessons(course, ids, by);
  };

  routes.put("/api/teacher/courses/:id/lesson-order", async (c) => {
    const teacher = await requireTeacher(c);
    const course = courseById(idParam(c, "id", "course"));
    reorderLessons(course, (await readJson(c)).lesson_ids, teacher);
    return c.json({ lessons: lessonsOf(course.id).map(lessonJson) });
  });

  // ---------- Teacher API: videos ----------

  const videoPrefix = (l: LessonRow) => `videos/${l.course_id}/${l.id}/`;

  const uploadMaxBytes = app.config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;

  /**
   * Step 1 of an uploaded video: a fresh key under the lesson and a URL
   * signed for the type (MP4, WebM, MOV) and, when given, the exact size.
   * Nothing changes until step 2 (attachVideo) names the key.
   */
  const videoUploadUrl = async (lesson: LessonRow, contentType: unknown, size?: number) => {
    const ext = typeof contentType === "string" ? VIDEO_TYPES[contentType] : undefined;
    if (!ext) throw bad(`content_type must be one of ${Object.keys(VIDEO_TYPES).join(", ")}`);
    if (size !== undefined && (!Number.isSafeInteger(size) || size < 1 || size > uploadMaxBytes)) throw bad(`size must be 1 to ${uploadMaxBytes} bytes`);
    const key = `${videoPrefix(lesson)}${randomToken(8, "hex")}.${ext}`;
    const url = await storage.uploadUrl(key, { contentType: contentType as string, contentLength: size, expiresIn: UPLOAD_URL_SECONDS });
    return { url, key, contentType: contentType as string, expiresIn: UPLOAD_URL_SECONDS };
  };

  /** Step 2: the uploaded file becomes the lesson's video; one uploaded before it, or an embedded one, goes. */
  const attachVideo = async (lesson: LessonRow, key: unknown, by: Actor): Promise<LessonRow> => {
    // Only a key this lesson was handed out by video-upload.
    const pattern = new RegExp(`^${videoPrefix(lesson)}[0-9a-f]{16}\\.(${Object.values(VIDEO_TYPES).join("|")})$`);
    if (typeof key !== "string" || !pattern.test(key)) throw bad("key must be a key returned by video-upload for this lesson");
    // An uploaded file replaces an embedded video.
    db.prepare("UPDATE lessons SET video_key = ?, embed_provider = NULL, embed_id = NULL, embed_hash = NULL WHERE id = ?").run(key, lesson.id);
    auditLesson(by, "lesson.update", lesson);
    if (lesson.video_key !== key) await deleteVideo(lesson.video_key);
    return lessonById(lesson.id);
  };

  routes.post("/api/teacher/lessons/:id/video-upload", async (c) => {
    await requireTeacher(c);
    const lesson = lessonById(idParam(c, "id", "lesson"));
    const r = await videoUploadUrl(lesson, (await readJson(c)).content_type);
    return c.json({ upload_url: r.url, key: r.key, content_type: r.contentType, expires_in: r.expiresIn });
  });

  routes.put("/api/teacher/lessons/:id/video", async (c) => {
    const teacher = await requireTeacher(c);
    const lesson = lessonById(idParam(c, "id", "lesson"));
    return c.json({ lesson: lessonJson(await attachVideo(lesson, (await readJson(c)).key, teacher)) });
  });

  /** Removes the lesson's video, an uploaded file or an embedded one. */
  const removeVideo = async (lesson: LessonRow, by: Actor) => {
    db.prepare("UPDATE lessons SET video_key = NULL, embed_provider = NULL, embed_id = NULL, embed_hash = NULL WHERE id = ?").run(lesson.id);
    auditLesson(by, "lesson.update", lesson);
    await deleteVideo(lesson.video_key);
  };

  /** A YouTube or Vimeo link as the lesson's video; an uploaded one is deleted. Anything else is a 400. */
  const setEmbed = async (lesson: LessonRow, input: Record<string, unknown>, by: Actor): Promise<LessonRow> => {
    const embed = typeof input.url === "string" ? parseEmbed(input.url) : null;
    if (!embed) throw bad("url must be a YouTube or Vimeo video link");
    db.prepare("UPDATE lessons SET video_key = NULL, embed_provider = ?, embed_id = ?, embed_hash = ? WHERE id = ?").run(embed.provider, embed.id, embed.hash, lesson.id);
    auditLesson(by, "lesson.update", lesson);
    await deleteVideo(lesson.video_key);
    return lessonById(lesson.id);
  };

  routes.put("/api/teacher/lessons/:id/embed", async (c) => {
    const teacher = await requireTeacher(c);
    const lesson = lessonById(idParam(c, "id", "lesson"));
    return c.json({ lesson: lessonJson(await setEmbed(lesson, await readJson(c), teacher)) });
  });

  routes.delete("/api/teacher/lessons/:id/video", async (c) => {
    const teacher = await requireTeacher(c);
    const lesson = lessonById(idParam(c, "id", "lesson"));
    await removeVideo(lesson, teacher);
    return c.json({ lesson: lessonJson(lessonById(lesson.id)) });
  });

  // ---------- Teacher API: lesson files ----------

  const fileById = (id: number): LessonFileRow => {
    const row = db.prepare("SELECT * FROM lesson_files WHERE id = ?").get(id) as LessonFileRow | undefined;
    if (!row) throw new HTTPException(404, { message: "No such file" });
    return row;
  };

  /** Uploads never finished (their URL long expired) are dropped with whatever reached storage. */
  const pruneFiles = async () => {
    const stale = db
      .prepare("DELETE FROM lesson_files WHERE ready = 0 AND created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?) RETURNING key")
      .all(`-${UPLOAD_URL_SECONDS * 2} seconds`) as { key: string }[];
    for (const { key } of stale) await deleteVideo(key);
  };

  /**
   * Step 1 of a lesson file: a row (not ready) and an upload URL signed for
   * exactly this type and size. The limits are checked here, and the size
   * holds because it is part of the URL's signature.
   */
  const startFile = async (lesson: LessonRow, input: Record<string, unknown>) => {
    await pruneFiles();
    const name = line(input, "name", 1, MAX_TITLE);
    const rawType = input.content_type === undefined || input.content_type === "" ? "application/octet-stream" : input.content_type;
    const contentType = typeof rawType === "string" ? rawType.trim().toLowerCase() : "";
    if (!CONTENT_TYPE.test(contentType)) throw bad("content_type must be a media type such as application/pdf");
    const size = input.size;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0 || size > fileMaxBytes) {
      throw bad(`size must be the file's size in bytes, at most ${fileMaxBytes}`);
    }
    const { n } = db.prepare("SELECT count(*) AS n FROM lesson_files WHERE lesson_id = ?").get(lesson.id) as { n: number };
    if (n >= filesPerLesson) throw bad(`A lesson holds at most ${filesPerLesson} files`);
    const key = `files/${lesson.course_id}/${lesson.id}/${randomToken(8, "hex")}/${fileKeyName(name)}`;
    const uploadUrl = await storage.uploadUrl(key, { contentType, contentLength: size, expiresIn: UPLOAD_URL_SECONDS });
    const result = db.prepare("INSERT INTO lesson_files (lesson_id, key, name, content_type, size) VALUES (?, ?, ?, ?, ?)").run(lesson.id, key, name, contentType, size);
    return { file: fileById(Number(result.lastInsertRowid)), uploadUrl };
  };

  /** Step 3: the upload is done; students see the file from now on. */
  const finishFile = (file: LessonFileRow, by: Actor): LessonFileRow => {
    if (db.prepare("UPDATE lesson_files SET ready = 1 WHERE id = ? AND ready = 0").run(file.id).changes > 0) {
      auditLesson(by, "lesson.file_add", lessonById(file.lesson_id), file.name);
    }
    return fileById(file.id);
  };

  const deleteFile = async (file: LessonFileRow, by: Actor) => {
    db.prepare("DELETE FROM lesson_files WHERE id = ?").run(file.id);
    if (file.ready === 1) auditLesson(by, "lesson.file_delete", lessonById(file.lesson_id), file.name);
    await deleteVideo(file.key);
  };

  routes.post("/api/teacher/lessons/:id/file-upload", async (c) => {
    await requireTeacher(c);
    const lesson = lessonById(idParam(c, "id", "lesson"));
    const { file, uploadUrl } = await startFile(lesson, await readJson(c));
    return c.json({ file: fileJson(file), upload_url: uploadUrl, content_type: file.content_type, size: file.size, expires_in: UPLOAD_URL_SECONDS }, 201);
  });

  routes.post("/api/teacher/lesson-files/:id/ready", async (c) => {
    const teacher = await requireTeacher(c);
    return c.json({ file: fileJson(finishFile(fileById(idParam(c, "id", "file")), teacher)) });
  });

  routes.delete("/api/teacher/lesson-files/:id", async (c) => {
    const teacher = await requireTeacher(c);
    await deleteFile(fileById(idParam(c, "id", "file")), teacher);
    return c.json({ ok: true });
  });

  // ---------- Teacher API: enrolments ----------

  const enrollmentById = (id: number): EnrollmentRow => {
    const row = db.prepare("SELECT * FROM enrollments WHERE id = ?").get(id) as EnrollmentRow | undefined;
    if (!row) throw new HTTPException(404, { message: "No such enrollment" });
    return row;
  };

  /** A course's enrolments with the account of the same address (if any) and its progress in the course, oldest first. */
  const studentsOf = (courseId: number): StudentRow[] =>
    db
      .prepare(
        `SELECT e.*, u.id AS user_id, u.name AS user_name, u.emailVerified AS user_verified,
                st.last_sign_in_at AS last_sign_in_at, st.disabled_at AS disabled_at,
                (SELECT count(*) FROM progress p JOIN lessons l ON l.id = p.lesson_id
                  WHERE p.user_id = u.id AND l.course_id = e.course_id) AS completed_count,
                (SELECT max(p.completed_at) FROM progress p JOIN lessons l ON l.id = p.lesson_id
                  WHERE p.user_id = u.id AND l.course_id = e.course_id) AS last_completed_at
           FROM enrollments e LEFT JOIN user u ON lower(u.email) = e.email
                LEFT JOIN _kamubase_user_state st ON st.user_id = u.id
          WHERE e.course_id = ? ORDER BY e.created_at, e.id`,
      )
      .all(courseId) as unknown as StudentRow[];

  routes.get("/api/teacher/courses/:id/enrollments", async (c) => {
    await requireTeacher(c);
    const course = courseById(idParam(c, "id", "course"));
    const rows = studentsOf(course.id);
    const { n } = db.prepare("SELECT count(*) AS n FROM lessons WHERE course_id = ?").get(course.id) as { n: number };
    return c.json({
      lesson_count: n,
      enrollments: rows.map((r) => ({
        ...enrollmentJson(r),
        user: r.user_id === null ? null : { id: r.user_id, name: r.user_name },
        completed_count: r.completed_count,
      })),
    });
  });

  const inviteLimit = app.rateLimit(LMS_LIMITS.invites);
  const inviteRecipientLimit = app.rateLimit(LMS_LIMITS.inviteRecipient);

  /**
   * Enrols an address by hand (an invite), audited when it changed
   * anything. With `notify`, the student gets a mail with the course's
   * link, once per course and address ever: a repeated invite, or one after
   * a revoke, sends nothing. A teacher's invite mails are limited
   * (LMS_LIMITS.invites, 429 before anything changes), and so are one
   * address's (LMS_LIMITS.inviteRecipient: enrolled without a mail).
   * `notified` says whether this call sent one.
   */
  const enrol = async (
    c: Context,
    course: CourseRow,
    input: Record<string, unknown>,
    by: Actor,
    notify: boolean,
  ): Promise<{ row: EnrollmentRow; created: boolean; changed: boolean; notified: boolean }> => {
    const email = emailOf(input);
    const existing = db.prepare("SELECT * FROM enrollments WHERE course_id = ? AND email = ?").get(course.id, email) as EnrollmentRow | undefined;
    // A mail would go: count it against the teacher first, so nothing changes when over.
    if (notify && (!existing || existing.revoked_at !== null) && (existing?.notified_at ?? null) === null) inviteLimit.enforce(c, actorKey(by));
    let row: EnrollmentRow;
    let changed = true;
    if (!existing) {
      const result = db.prepare("INSERT INTO enrollments (course_id, email, source, invited_by) VALUES (?, ?, 'manual', ?)").run(course.id, email, by.email);
      row = enrollmentById(Number(result.lastInsertRowid));
    } else if (existing.revoked_at !== null) {
      // The teacher grants it now, so a refund of an old order no longer takes it away.
      db.prepare("UPDATE enrollments SET revoked_at = NULL, source = 'manual', order_id = NULL, invited_by = ? WHERE id = ?").run(by.email, existing.id);
      row = enrollmentById(existing.id);
    } else {
      row = existing;
      changed = false;
    }
    if (changed) app.audit(by, "enrollment.invite", course.slug, email);
    let notified = false;
    if (notify && changed && row.notified_at === null && inviteRecipientLimit.check(c, email).ok) {
      await app.sendEmail({ to: email, ...copy.invited(course.title, `${app.config.baseUrl.replace(/\/+$/, "")}/courses/${course.slug}`) });
      db.prepare("UPDATE enrollments SET notified_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(row.id);
      notified = true;
    }
    return { row: enrollmentById(row.id), created: !existing, changed, notified };
  };

  const setEnrollment = (row: EnrollmentRow, action: "revoke" | "restore", by: Actor) => {
    const changed =
      action === "revoke"
        ? db.prepare("UPDATE enrollments SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND revoked_at IS NULL").run(row.id).changes
        : db.prepare("UPDATE enrollments SET revoked_at = NULL WHERE id = ? AND revoked_at IS NOT NULL").run(row.id).changes;
    if (changed > 0) {
      const course = db.prepare("SELECT slug FROM courses WHERE id = ?").get(row.course_id) as { slug: string } | undefined;
      app.audit(by, `enrollment.${action}`, course?.slug, row.email);
    }
    return enrollmentById(row.id);
  };

  routes.post("/api/teacher/courses/:id/enrollments", async (c) => {
    const teacher = await requireTeacher(c);
    const course = courseById(idParam(c, "id", "course"));
    const input = await readJson(c);
    const { row, created, notified } = await enrol(c, course, input, teacher, input.notify === true);
    return c.json({ enrollment: enrollmentJson(row), notified }, created ? 201 : 200);
  });

  routes.post("/api/teacher/enrollments/:id/:action{revoke|restore}", async (c) => {
    const teacher = await requireTeacher(c);
    const row = enrollmentById(idParam(c, "id", "enrollment"));
    return c.json({ enrollment: enrollmentJson(setEnrollment(row, c.req.param("action") as "revoke" | "restore", teacher)) });
  });

  // ---------- kamucommerce ----------

  // Resolved at each use from the secrets and env (both fixed since boot).
  const commerce = () => commerceConfig(env, app.secrets);
  const syncOrders = createSync({
    db,
    commerce,
    fetch: options.fetch ?? fetch,
    sendEmail: app.sendEmail,
    texts: copy,
    baseUrl: app.config.baseUrl.replace(/\/+$/, ""),
    isClosed: () => closed,
  });

  // Webhooks are small and read before the signature is checked.
  app.bodyLimit("/hooks/*", 64 * 1024);
  const hookFailures = app.rateLimit(LMS_LIMITS.hookFailure);
  routes.post("/hooks/kamucommerce", async (c) => {
    const settings = commerce();
    if (!settings) throw new HTTPException(404, { message: "Not found" });
    // A client that keeps sending bad signatures is refused before any work.
    const failures = hookFailures.peek(c);
    if (!failures.ok) return app.tooMany(c, failures.retryAfter);
    const raw = new Uint8Array(await c.req.arrayBuffer());
    if (!(await verifyHmacSha256Hex(settings.webhookSecret, raw, c.req.header("x-kamu-signature")))) {
      hookFailures.hit(c);
      throw new HTTPException(401, { message: "Bad signature" });
    }
    let event: { type?: unknown };
    try {
      event = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      throw bad("Body must be JSON");
    }
    if (typeof event?.type !== "string" || !event.type.startsWith("order.")) return c.json({ ok: true, synced: false });
    const result = await syncOrders();
    return c.json({ ok: true, synced: result.ok });
  });

  // ---------- Agents (/mcp, superadmins only) ----------

  addLmsTools(app, {
    copy,
    coursesWithCounts,
    courseById,
    lessonById,
    lessonsOf,
    enrollmentById,
    createCourse,
    updateCourse,
    deleteCourse,
    createLesson,
    updateLesson,
    deleteLesson,
    moveLesson,
    enrol,
    setEnrollment,
    removeVideo,
    setEmbed,
    videoUploadUrl,
    attachVideo,
    readyFiles,
    fileById,
    startFile,
    finishFile,
    deleteFile,
    studentsOf,
    courseLock,
    completedIn,
    commerceOn: () => commerce() !== null,
    limits: { fileMaxBytes, filesPerLesson, uploadMaxBytes, uploadSeconds: UPLOAD_URL_SECONDS },
  });

  // ---------- Pages ----------

  // The teachers' pages in the admin shell, and the students' certificate.
  addTeacherPages(app, {
    copy,
    requireTeacher,
    coursesWithCounts,
    courseById,
    lessonById,
    lessonsOf,
    enrollmentById,
    createCourse,
    updateCourse,
    deleteCourse,
    createLesson,
    updateLesson,
    deleteLesson,
    reorderLessons,
    moveLesson,
    enrol,
    setEnrollment,
    removeVideo,
    setEmbed,
    readyFiles,
    fileById,
    deleteFile,
    limits: { fileMaxBytes, filesPerLesson },
  });
  addCertificate(app, { copy, courseBySlug: (user: User, slug: string) => courseBySlug({ user, teacher: false }, slug), courseLock, completedIn, lessonsOf });

  // Last, so the shell's catch-all never shadows an API route.
  await addPages(app);

  // ---------- Lifecycle ----------

  // Webhooks are delivered once with no retry, so a scheduled job catches
  // what they miss, also while the machine sleeps (the platform's tick wakes
  // it). A no-op while the integration is off; a failed sync is the run's
  // error in the control plane. The webhook and syncOrders() stay the
  // on-demand paths, and the sync's own queue keeps them from overlapping.
  app.cron({
    name: "order-sync",
    title: { fi: "Tilausten synkronointi", en: "Order sync", sv: "Synkronisering av beställningar" },
    schedule: { every: "15m" },
    timeoutSeconds: 120,
    handler: async () => {
      if (!commerce()) return;
      const result = await syncOrders();
      if (!result.ok) throw new Error(result.error ?? "the order sync failed");
    },
  });
  const listen = app.listen;
  const close = app.close;
  return Object.assign(app, {
    syncOrders,
    listen() {
      const server = listen();
      // At start, as before (the scheduled job then runs every 15 minutes).
      void syncOrders();
      return server;
    },
    close() {
      closed = true;
      close();
    },
  });
}
