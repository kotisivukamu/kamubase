// The courses blueprint: a small course platform (courses, lessons with
// videos and files, students, certificates, optional enrolment from shop
// orders). Its code was copied into this repo and is the repo's own: change
// anything. Mounted with `createApp({ blueprints: [courses()] })` in
// src/server.ts; see README.md here for its paths, role and settings.
import { defineBlueprint, type SiteLang } from "@kamubase/core";
import { COURSES_AGENT_INSTRUCTIONS, COURSES_ROLES, type Courses, type CoursesOptions, installCourses } from "./app.ts";
import { teacherTexts } from "./admintext.ts";
import { LANGS } from "./text.ts";

export {
  COURSES_ROLES,
  COURSES_SITE_NAME,
  type Courses,
  type CoursesOptions,
  coursesSignIn,
  DEFAULT_FILE_MAX_BYTES,
  DEFAULT_FILES_PER_LESSON,
  fileKeyName,
  LMS_LIMITS,
  type SyncResult,
} from "./app.ts";

/** What the front door says when KAMUBASE_SITE_INTRO is unset (`createApp({ defaultIntro })`). */
export const COURSES_INTRO: Partial<Record<SiteLang, string>> = { fi: teacherTexts("fi").intro, en: teacherTexts("en").intro };

export const courses = (options: CoursesOptions = {}) =>
  defineBlueprint<Courses>({
    name: "courses",
    migrations: new URL("../../migrations/courses", import.meta.url),
    // Finnish and English texts; an instance set to speak another language stops at the start.
    langs: [...LANGS],
    roles: COURSES_ROLES,
    agentInstructions: COURSES_AGENT_INSTRUCTIONS,
    install: (app) => installCourses(app, options),
  });
