# Courses (blueprint)

A small course platform: courses, lessons with videos (uploaded, or
embedded from YouTube or Vimeo) and files to download, enrolments by invite
or by purchase (kamucommerce), progress, and a printable completion
certificate. A JSON API, the students' pages built on it, and the teachers'
pages in the library's admin shell (see [Pages](#pages)). This folder was
copied from the kamubase `courses` blueprint when the repo was made (see
`kamubase.json`); it is this repo's own code now, to change as needed.

It is mounted in `src/server.ts` with `createApp({ blueprints: [courses()] })`
(`courses({ files: { maxBytes, perLesson } })` changes the lesson file
limits), next to `auth: coursesSignIn` (students sign in by emailed link
only) and the site name and intro defaults. Its parts:

| Path | What |
| --- | --- |
| `src/courses/index.ts` | The blueprint (`courses()`), `coursesSignIn`, the defaults. |
| `src/courses/app.ts` | `installCourses(app)`: the API, the gates, the order sync and its scheduled job. |
| `src/courses/commerce.ts` | Orders from kamucommerce to enrolments. |
| `src/courses/pages.ts` | The students' pages (in the app's public shell) and `/api/site`, with the CSP. |
| `src/courses/admin.ts`, `admintext.ts` | The teachers' pages under `/admin/courses` and their words. |
| `src/courses/certificate.ts`, `embed.ts`, `text.ts`, `tools.ts` | The certificate, YouTube and Vimeo links, the mails, the agents' tools. |
| `migrations/courses/` | Its tables. |
| `public/courses/` | The students' pages (plain ES modules, no build step), the teachers' CSS and upload script, served at `/assets/*`. |

It speaks Finnish and English, per visitor; see [Languages](#languages).

## Languages

The courses have texts in Finnish and English (`langs: ["fi", "en"]` in
`index.ts`). The instance speaks the languages in `KAMUBASE_SITE_LANGS`
(default `fi,en`); `KAMUBASE_SITE_LANG` is the default among them. An
instance set to speak a language the courses lack (for example `sv`) stops
at the start with an error naming it.

- **Pages** answer in the request's language (`app.lang(c)`): a choice made
  with the language switch, else the signed-in person's saved language, else
  the browser's, else the default. The students' shell sets `<html lang>` to
  it, `GET /api/site` returns it as `lang` (and every language as `langs`),
  and the client (`public/courses/i18n.js`) reads it from `<html lang>`. The
  students' header is the app's public header (`src/site/shell.ts`): the
  language switch next to the sign-in link, or the languages in the
  account menu, when there is more than one. The teachers'
  pages, the certificate and the video player page follow the same
  language; the admin shell has the switch in its user menu.
- **Mail**: the sign-in link goes in the language of the page it was asked
  on (`helpers.lang()` in `coursesSignIn`). Mail nobody asked for on a page,
  the invite a teacher (or an agent) sends and the course-ready mail of the
  order sync, goes in the recipient's saved language (`app.userLang`), else
  the default.
- **Agents' tools** answer in English.
- **Content is not translated**: course titles, descriptions, lessons, file
  names, the site's name and intro are shown as written.
- The audit log's labels and the note on deleting a user are in the default
  language (the library takes them as plain strings).
- The video embeds (`embed.ts`) show no text of their own: the provider's
  player picks its own language.

To add a language: copy a dictionary in `text.ts`, `admintext.ts`,
`pages.ts` (`PLAYER_TEXT`) and `public/courses/i18n.js`, translate it, add
the language to `LANGS` in `text.ts` (and to the lookups `texts`,
`teacherTexts` and `i18n.js`'s `lang`), and to `KAMUBASE_SITE_LANGS`.

## Conventions

- All bodies are JSON (`content-type: application/json`). All responses are JSON.
- Errors: `{ "error": "message" }` with 400 (bad input), 401 (not signed in),
  403 (not allowed), 404 (not found or not visible to you), 409 (slug taken).
  Locked lessons add a `reason` field (see [Gates](#gates)).
- The session is a cookie set by Better Auth; send requests with
  `credentials: "include"`. Writes (POST, PUT, PATCH, DELETE) from a browser must
  come from the instance's own origin or one listed in `KAMUBASE_TRUSTED_ORIGINS`.
- Ids are integers, except user ids (strings) and commerce order ids (strings).
- Dates are ISO 8601 UTC strings, e.g. `2026-12-02T10:00:00Z`.
- `body` of a lesson is Markdown source returned as plain text. Render it
  (and sanitise it) in the page.

## Sign-in

Students and teachers are both user accounts (the `/auth` endpoints below);
a teacher holds the `teacher` role (see [Teachers](#teachers)), which only a
superadmin gives, in the control plane. A student session never opens a
teacher route.

Students sign in by an emailed link only. Password sign-up and sign-in are
off.

| Step | Request |
| --- | --- |
| Ask for a link | `POST /auth/sign-in/magic-link` `{ "email": "a@b.fi", "callbackURL": "/courses/leivonta", "errorCallbackURL": "/kirjaudu" }` → `{ "status": true }`. The email has a link to `/auth/magic-link/verify?token=...&callbackURL=...`. `errorCallbackURL` (optional, defaults to `callbackURL`) receives `?error=...` for an expired or used link. |
| Open the link | The browser opens it; Better Auth sets the session cookie and redirects (302) to `callbackURL`. The link is valid 5 minutes and works once. |
| Sign out | `POST /auth/sign-out` `{}` |

Any address can ask for a link, and opening it creates the account. The
address is proven by the link, which is what makes matching purchases by email
safe.

### Teachers

Teachers are users with the `teacher` role. The instance's superadmin (the
owner named by the platform, `KAMUBASE_OWNER_EMAILS`) gives it by address in
the control plane (`/_/users`); it takes effect once that address is proven
by a sign-in link. Teachers sign in at `/sign-in` like students (a role
page sends a signed-out teacher there with `?next=`). Their pages are
`/admin/courses` in the admin shell. Every check for teachers' work goes
through `requireTeacher` in `src/courses/app.ts` (`app.requireRole(c, "teacher")`),
which counts on this instance's own pages only and for a sign-in at most 7
days old.

## Gates

**Courses.** An unpublished course is visible to teachers only. For anyone
else it is missing from `GET /api/courses` and its course, lesson and video
routes answer 404.

**Course access** (`access` / `reason` on a course) for a visible course:

1. A teacher: access.
2. Not signed in: no access, `reason: "sign_in"`.
3. `sku` is null and `restricted` is false: access for every signed-in user.
4. Otherwise (a SKU, or `restricted`: "invited and paying students only")
   access only when a non-revoked enrolment exists for the user's (verified)
   email address, else `reason: "not_enrolled"`.

**Lesson access** (`locked` / `reason` on a lesson). A lesson's body and
video are available when any of these holds:

- the user is a teacher;
- the lesson is `free_preview` (also for anonymous visitors, also in a
  sequential course);
- the user has course access AND, if the course is `sequential`, has
  completed every earlier lesson (lower position) of the course, free
  preview ones included.

Otherwise `locked: true` and `reason` is, checked in this order:

| reason | Meaning | Status on lesson/video/complete routes |
| --- | --- | --- |
| `sign_in` | Not signed in. | 401 |
| `not_enrolled` | Signed in, but the course is restricted (or has a SKU) and the user has no active enrolment. | 403 |
| `previous_lesson` | Sequential course and an earlier lesson is not completed. | 403 |

A locked response is `{ "error": "Sign in required" | "Lesson is locked", "reason": "..." }`.

Marking a lesson complete requires access to it. Uncompleting needs only
sign-in; in a sequential course it locks the later lessons again.

**Lessons added later** (a series that grows, e.g. a monthly recording):
access is the course's, so a lesson added to a published course is open to
every enrolled student at once (in a sequential course once the lessons
before it are done, which for someone up to date they are). Counts follow
the course as it is: `lesson_count`, the progress bars and the teacher's
"n / m" include the new lesson, and the certificate, made from the progress
each time and never stored, shows "not ready yet" until the new lesson is
done too; then it is back, dated by the last lesson done, with the same id.
Nobody is mailed about a new lesson.

## Student API

### `GET /api/me`

Anyone. → `{ "user": { "id": "...", "email": "a@b.fi", "name": "" } | null, "teacher": false }`.
`user` is the signed-in user; `teacher` says whether that account holds the
teacher role for this request (this instance's own pages only).

### `GET /api/courses`

Anyone. Published courses (teachers: all courses), oldest first.

```json
{
  "courses": [
    {
      "id": 1, "slug": "leivonta", "title": "Leivonta", "description": "Perusteet",
      "sku": "COURSE-1", "published": true, "sequential": false, "restricted": true,
      "buy_url": "https://kauppa.customer.fi/tuote/leivonta",
      "created_at": "2026-12-02T10:00:00Z",
      "lesson_count": 5,
      "completed_count": 2,
      "access": false,
      "reason": "not_enrolled"
    }
  ]
}
```

`completed_count` is the caller's completed lessons in the course (0 when
anonymous). `reason` is null when `access` is true. `buy_url` is where the
course is bought (null when the teacher set none); the pages show it as a
button to anyone without access.

### `GET /api/courses/:slug`

Anyone; 404 when the course does not exist or is not visible. Lists every
lesson title, locked or not, in position order. No bodies.

```json
{
  "course": { "id": 1, "slug": "leivonta", "title": "...", "description": "...", "sku": "COURSE-1",
              "published": true, "sequential": true, "restricted": true, "buy_url": null,
              "created_at": "...", "access": true, "reason": null },
  "lessons": [
    { "id": 10, "position": 1, "title": "Esittely", "free_preview": true, "has_video": true,
      "completed": true, "locked": false, "reason": null },
    { "id": 11, "position": 2, "title": "Taikina", "free_preview": false, "has_video": false,
      "completed": false, "locked": true, "reason": "previous_lesson" }
  ]
}
```

### `GET /api/lessons/:id`

Anyone with access to the lesson; otherwise 401/403 with `reason`, 404 when
not visible.

```json
{
  "lesson": {
    "id": 11, "course_id": 1, "course_slug": "leivonta", "position": 2,
    "title": "Taikina", "body": "Markdown source", "free_preview": false,
    "has_video": true, "embed": null,
    "files": [ { "id": 4, "name": "Pohja.docx", "content_type": "application/vnd...", "size": 48213, "created_at": "..." } ],
    "completed": false, "completed_at": null
  }
}
```

`has_video` is true for an uploaded video and for an embedded one. `embed`
is `{ "provider": "youtube" | "vimeo", "id": "...", "hash": null | "..." }`
when the video is a YouTube or Vimeo video (`hash`: an unlisted Vimeo
video's), else null. Play it with the player page below, not with these
fields. A locked lesson answers 401/403 as above, so the id never reaches a
student without access; the course's lesson list says only `has_video`.

### `GET /api/lessons/:id/files/:file`

Anyone with access to the lesson (401/403 with `reason` otherwise; 404 for
a file of another lesson or one not ready). → 302 to a signed URL of the
file, valid 5 minutes (`cache-control: no-store`); use it as a link
(`<a href download>`), never store the target. The file comes down by the
library's rules: from the volume, media, plain text and PDF inline, anything
else (Word, Excel, zip, ...) as an `application/octet-stream` attachment
named after the key's last part; from a bucket, in its uploaded type.

### `GET /lessons/:id/player`

The embedded video's player page (HTML), framed by the lesson page as
`<iframe src="/lessons/:id/player" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen>`.
Same gate as the lesson: 401/403 (locked) and 404 (no such lesson, or no
embed) answer a short notice with no frame and no id. With access it holds
one frame, `https://www.youtube-nocookie.com/embed/<id>?rel=0` or
`https://player.vimeo.com/video/<id>?dnt=1[&h=<hash>]`, and these headers:

    Content-Security-Policy: default-src 'none'; style-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self'
    Referrer-Policy: strict-origin-when-cross-origin
    Cache-Control: no-store

(`frame-src https://player.vimeo.com` for Vimeo.) This is the only page
that allows a third-party frame: the students' shell and the admin pages
keep theirs strict and frame this page from their own origin (allowed by
`default-src 'self'`). The referrer policy sends the provider the
instance's origin only; YouTube's embed refuses to play without a referrer.

### `GET /api/lessons/:id/video`

Anyone with access to the lesson. → `{ "url": "https://...", "expires_in": 900 }`
(`cache-control: no-store`). 404 `{ "error": "Lesson has no video" }` when the
lesson has none, `{ "error": "The lesson's video is embedded, not uploaded" }`
for a YouTube or Vimeo one. The URL is presigned, valid 15 minutes (so a copied link,
or one kept after a revoke or a refund, soon stops working; the page's
player asks again on a playback error and resumes), supports Range requests
and works directly as `<video src>`. Ask for a new one when it expires (e.g.
on a playback error). Never store it.

### `POST /api/lessons/:id/complete`

Signed in with access to the lesson. Body none. → `{ "completed": true }`. Idempotent.

### `DELETE /api/lessons/:id/complete`

Signed in (401 otherwise), lesson visible. → `{ "completed": false }`. Idempotent.

## Teacher API

Every route below needs the teacher role (`requireTeacher`): 401 signed
out, 403 for a signed-in student and for any request another site made.
Teachers also use the student routes above, which show them unpublished
courses and never lock anything.

Course object (`course` below):

```json
{ "id": 1, "slug": "leivonta", "title": "Leivonta", "description": "", "sku": null,
  "published": false, "sequential": false, "restricted": false, "buy_url": null, "created_at": "..." }
```

Lesson object for teachers (`lesson` below):

```json
{ "id": 10, "course_id": 1, "position": 1, "title": "Esittely", "body": "",
  "free_preview": false, "has_video": true,
  "video_key": "videos/1/10/0123456789abcdef.mp4", "embed": null,
  "files": [ { "id": 4, "name": "Pohja.docx", "content_type": "...", "size": 48213, "created_at": "..." } ],
  "created_at": "..." }
```

Field rules (strings are trimmed first):

| Field | Rule |
| --- | --- |
| `slug` | `^[a-z0-9][a-z0-9-]{0,80}$`, unique (409 when taken) |
| `title` | 1-200 characters, one line: control characters and line breaks become a space (a course title goes into the invite mail's subject) |
| `description` | 0-5000 characters |
| `body` | 0-100000 characters |
| `sku` | `null`, `""` (both mean none: open to any signed-in user) or 1-200 characters. Must equal the kamucommerce product SKU exactly. Several courses may share a SKU. |
| `buy_url` | `null`, `""` (both mean none) or an `https://` address with a dotted host and no user info, at most 2000 characters (stored normalised). Only with a `sku`: 400 without one, and clearing the `sku` clears it. |
| `published`, `sequential`, `free_preview` | `true` or `false` |
| `email` | an email address, at most 254 characters, stored lowercased |

### Courses

| Method and path | Body | Response |
| --- | --- | --- |
| `POST /api/teacher/courses` | `{ slug, title, description?, sku?, buy_url?, published?, sequential?, restricted? }` (defaults: `""`, `null`, `null`, `false`, `false`, true when a SKU is given) | 201 `{ course }` |
| `PATCH /api/teacher/courses/:id` | any of the same fields (a `sku` without `restricted` sets it: closed with a SKU, open with null) | `{ course }` |
| `DELETE /api/teacher/courses/:id` | none | `{ "ok": true }`. Deletes its lessons, their videos and files, enrolments, progress and sync records. |

To list courses use `GET /api/courses` (teachers get all, with `published`).

### Lessons

| Method and path | Body | Response |
| --- | --- | --- |
| `GET /api/teacher/courses/:id/lessons` | | `{ course, lessons: [lesson] }` in position order |
| `POST /api/teacher/courses/:id/lessons` | `{ title, body?, free_preview? }` | 201 `{ lesson }`, appended at the end |
| `PATCH /api/teacher/lessons/:id` | any of `title`, `body`, `free_preview` | `{ lesson }` |
| `DELETE /api/teacher/lessons/:id` | none | `{ "ok": true }`. Deletes its stored video, its files and its progress rows; later lessons move up so positions stay 1..n. |
| `PUT /api/teacher/courses/:id/lesson-order` | `{ "lesson_ids": [12, 10, 11] }`: every lesson id of the course exactly once | `{ lessons: [lesson] }` with positions 1..n in that order |

### Videos

Upload is two calls plus the browser's own PUT:

1. `POST /api/teacher/lessons/:id/video-upload` `{ "content_type": "video/mp4" }`
   (allowed: `video/mp4`, `video/webm`, `video/quicktime`) →
   `{ "upload_url": "...", "key": "videos/1/10/0123456789abcdef.mp4", "content_type": "video/mp4", "expires_in": 3600 }`.
2. The browser `PUT`s the file to `upload_url` with header
   `Content-Type` exactly equal to `content_type`. Expect 200. (With a bucket
   this goes straight to Tigris and needs a CORS rule on the bucket; locally it
   goes to the instance's `/_files/`, capped by `KAMUBASE_MAX_UPLOAD_BYTES`.)
3. `PUT /api/teacher/lessons/:id/video` `{ "key": "<key from step 1>" }` →
   `{ lesson }`. Only a key handed out for this lesson is accepted (400
   otherwise). The previous video object, if any, is deleted.

`DELETE /api/teacher/lessons/:id/video` → `{ lesson }` with `has_video: false`;
the object is deleted (or the embed removed).

A YouTube or Vimeo video instead of a file:
`PUT /api/teacher/lessons/:id/embed` `{ "url": "<link or embed code>" }` →
`{ lesson }` with `embed` set. An uploaded video of the lesson is deleted;
uploading a file later (step 3 above) clears the embed. Only the provider,
the id and an unlisted Vimeo video's hash are stored, never the text sent.
Anything that is not one of these is 400
`{ "error": "url must be a YouTube or Vimeo video link" }` (http or https,
or no scheme; no other host, user info or port):

| Provider | Accepted |
| --- | --- |
| YouTube (id: 11 of `A-Z a-z 0-9 _ -`) | `youtube.com/watch?v=ID` (also `www.`, `m.`; other parameters ignored), `youtu.be/ID`, `youtube.com/embed/ID`, `youtube-nocookie.com/embed/ID`, `youtube.com/shorts/ID`, `youtube.com/live/ID`, `youtube.com/v/ID` |
| Vimeo (id: digits; hash: hex) | `vimeo.com/ID`, `vimeo.com/ID/HASH` (unlisted), `vimeo.com/channels/NAME/ID`, `vimeo.com/manage/videos/ID[/HASH]`, `player.vimeo.com/video/ID[?h=HASH]` |
| Either | Embed code (HTML) whose first `<iframe ... src="...">` is one of the above, as the providers' Share > Embed gives it |


The API does not check that step 2 succeeded before step 3; do step 3 only
after the PUT answered 200. An upload never attached stays in storage
unreferenced.

### Lesson files

Files students may download from a lesson (templates, exercises). Limits:
at most 25 MiB a file and 20 files a lesson (`courses({ files: { maxBytes, perLesson } })`).
Upload is three calls plus the browser's own PUT, as for a video:

1. `POST /api/teacher/lessons/:id/file-upload`
   `{ "name": "Pohja ä.docx", "content_type": "application/vnd...", "size": 48213 }`
   → 201 `{ "file": { ... }, "upload_url": "...", "content_type": "...", "size": 48213, "expires_in": 3600 }`.
   `name`: 1-200 characters, one line (shown to students); `content_type`: a
   media type, default `application/octet-stream`; `size`: bytes, at most the
   limit. 400 over the size or when the lesson already has its limit of
   files (ready or still uploading). The file is not shown yet.
2. The browser `PUT`s the file to `upload_url` with `Content-Type` exactly
   `content_type`. The URL is signed for exactly `size` bytes (the browser
   sends the length), so a bigger file is refused by storage.
3. `POST /api/teacher/lesson-files/:id/ready` → `{ file }`. From now on
   students with access see it. Do this only after the PUT answered 200.

`DELETE /api/teacher/lesson-files/:id` → `{ "ok": true }`; the stored file
is deleted. A file never made ready is dropped (with what reached storage)
two hours later, at the next upload. The key is
`files/<course>/<lesson>/<random>/<name in ASCII>`, so the download has a
readable name. Deleting a lesson or a course deletes its files.

### Enrolments

Enrolment object (`enrollment` below):

```json
{ "id": 3, "course_id": 1, "email": "a@b.fi", "source": "order" | "manual",
  "order_id": "uuid" | null, "revoked_at": null | "...", "notified_at": null | "...",
  "created_at": "..." }
```

| Method and path | Body | Response |
| --- | --- | --- |
| `GET /api/teacher/courses/:id/enrollments` | | `{ "lesson_count": 5, "enrollments": [ enrollment + { "user": { "id", "name" } \| null, "completed_count": 2 } ] }`. `user` is the account with that email, null when the person has not signed in yet. Revoked ones are included. |
| `POST /api/teacher/courses/:id/enrollments` | `{ "email": "a@b.fi", "notify"?: true }` | 201 `{ enrollment }` when new; 200 `{ enrollment }` when it existed. A revoked one is restored and becomes `manual` (so a refund of the old order no longer removes it). With `notify` (the invite form always), a new or restored enrolment mails the student the course's link, once per course and address ever (a revoke and a new invite send nothing), and `notified` in the answer says whether this call sent it. Invite mails are limited: 50 a day per teacher (`course invite`, 429 before anything changes) and 3 a day per address over all courses (`course invite recipient`: enrolled without a mail). `invited_by` records the teacher. |
| `POST /api/teacher/enrollments/:id/revoke` | none | `{ enrollment }` with `revoked_at` set |
| `POST /api/teacher/enrollments/:id/restore` | none | `{ enrollment }` with `revoked_at: null` |

Enrolments are by email and can exist before the person has an account. In
an open course (`sku: null`) nobody needs an enrolment, so this list shows
only those added by hand or by orders.

## Agents (MCP)

Every instance serves `/mcp` (the library's, see AGENTS.md "Agents (MCP)"):
for superadmins only, never for teachers or students. `src/tools.ts` adds,
on top of the library's tools, the teachers' pages as tools. Each calls the
same operation as the page and the JSON API (`src/courses/app.ts`: `createCourse`,
`moveLesson`, `setEmbed`, `videoUploadUrl` / `attachVideo`, `startFile` /
`finishFile`, `enrol`, `setEnrollment`, `studentsOf`, `courseLock`, ...), so
the rules and audit actions are the same; rows are the superadmin's with
`via` = `agent: <name>`. Two areas (`app.toolArea`), each granted none,
read or write on the approval page next to the library's: `courses`
("Kurssit": `course_*`, `lesson_*`) and `students` ("Opiskelijat":
`student_*`).

| Tool | Scope | Does |
| --- | --- | --- |
| `course_list` | read | courses with lesson and active student counts, published, restricted, sku, buy_url |
| `course_get` | read | a course and its lessons in order: text, free preview, video (upload key or embed link), files |
| `course_create` / `course_update` | write | `createCourse` / `updateCourse` (slug, title, description, published, sequential, restricted, sku, buy_url) |
| `course_delete` | write, destructive | `deleteCourse`: lessons, videos, files, enrolments and progress go |
| `lesson_add` / `lesson_update` | write | `createLesson` / `updateLesson` (title, Markdown body, free preview) |
| `lesson_move` | write | `moveLesson` to a position (the page's up and down use it too) |
| `lesson_delete` | write, destructive | `deleteLesson` |
| `lesson_video_set_link` | write | `setEmbed`: a YouTube or Vimeo link, the page's rules |
| `lesson_video_upload_url` | write | `videoUploadUrl`: a signed PUT for MP4, WebM or MOV of an exact size (at most the instance's upload limit), an hour |
| `lesson_video_attach` | write | `attachVideo`: the uploaded key becomes the lesson's video |
| `lesson_video_remove` | write, destructive | `removeVideo` (an uploaded file is deleted) |
| `lesson_file_upload_url` / `lesson_file_attach` | write | `startFile` / `finishFile`: the page's file limits |
| `lesson_file_delete` | write, destructive | `deleteFile` |
| `student_list` | read | a course's enrolments: state, source (invite or purchase), order id, account (verified, disabled, last sign-in), progress (completed of lessons, last activity) |
| `student_add` | write | `enrol` by address, with the course mail by default (the invite limits) |
| `student_revoke` / `student_restore` | write | `setEnrollment` |
| `student_status` | read | "X can't see the videos": the account, what the order sync recorded for the address (`commerce_orders`, never the shop's API), and per course the enrolment, progress, access and the reason when refused (`course_unpublished`, `no_account`, `account_disabled`, `email_not_verified`, `revoked`, `not_enrolled`) and the lesson a sequential course still keeps shut |

Results are JSON; titles, lesson texts, file names, names and addresses are
what people wrote.

## Pages

The instance serves its own pages on its own hostname. One HTML shell plus
static ES modules; routing happens in the browser.

| Path | Page |
| --- | --- |
| `/` | Published courses (teachers: all) with lesson count, the person's progress and whether they have access. |
| `/courses/:slug` | Description and lesson list. Without access, one box says why above the list: with a `buy_url`, a "Buy the course" button to it (and sign-in for a visitor), saying the purchase arrives as a mail with this page's link; else the sign-in or "no access" note as before. A lesson locked only by `previous_lesson` says so on its row. With access, the progress and one button on (start, continue, or the certificate once all is done). Each row shows its number, a check once done or a lock while closed. The course-ready email links here. |
| `/courses/:slug/lessons/:id` | Video (an uploaded file in the native player, or the embedded one's player page in a frame), body (Markdown), the lesson's files to download, then one footer row: previous lesson, "mark as done", next lesson (with why it is still closed). Beside the lesson on a wide screen the course's lessons (the current one marked); on a phone they fold under it. |
| `/lessons/:id/player` | Server page: an embedded video's player, framed by the lesson page (see above). |
| `/sign-in?next=<path>` | Email field that sends the magic link back to `next`. An expired or used link returns here with `?error=`. |
| `/courses/:slug/certificate` | Server page: once every lesson is done, a certificate to print (name, course, date of the last lesson, a short id made from the course and the account); the student sets the name on it. Nothing is stored; a verification page for the id is deferred. |

The router leaves `/admin`, `/auth`, `/profile`, `/_kamubase` and the
certificate to the server. The header is the app's own public header
(`src/site/shell.ts`, the same as on the front page and the account
page), drawn by the server around the views: a sign-in link, or the
account menu with the student's account page (`/profile`: delete the
account; progress goes, enrolments stay with the address), "Hallinta"
(`/admin`) for a teacher, the languages and the sign-out.

Teachers' pages (server-rendered in the admin shell; forms post
plainly and answer 303 with `?done=`):

| Path | Page |
| --- | --- |
| `/admin/courses` | List: status tabs, the courses with access, lessons and students. |
| `/admin/courses/new` | Form: name, address (made from the name when empty), description, access (anyone signed in / invited and paying only, with an optional SKU and where to buy), published, lessons in order. |
| `/admin/courses/:id` | The same form, and delete. Tabs to the lessons and students. |
| `/admin/courses/:id/lessons` | The lessons: move up/down, delete (asked first), add. |
| `/admin/courses/:id/lessons/:lesson` | Text (Markdown), free preview, video: upload straight to storage with progress, or a YouTube or Vimeo link (shown with a preview in the player page), replace, remove; files: upload several at once straight to storage, delete. |
| `/admin/courses/:id/students` | Invite by email (the student gets one mail with the course's link), progress, revoke (asked first), restore. |

Serving rules:

- `/`, `/sign-in` and `/courses/*` answer with the
  same page (`app.renderPage`, `cache-control: no-store`): the app's public
  shell around an empty `#app` that `public/courses/app.js` fills. They are default pages (`app.pages`): a
  customer repo's own route for one of these paths wins, e.g. its own landing
  page at `/` while the courses stay at `/courses/*`. Any other unknown path gets the shell
  with status 404 when a browser asks for HTML, else `{ "error": "Not found" }`;
  paths under `/api`, `/auth`, `/auth-password`, `/profile`, `/admin`, `/_`, `/_kamubase`,
  `/_files`, `/hooks` and `/assets` never get the shell.
- `/assets/*` (files in `public/`): `cache-control: public, max-age=300`,
  `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`.
- The page loads the library's `ui.css` and `theme.css` (the accent),
  `/assets/app.css`, and `/site.css` last: the customer repo's own build, so
  a site restyles the pages there.
- The page carries the library's page CSP (`default-src 'self'; script-src 'self' 'inline-speculation-rules'; style-src 'self'; img-src 'self' [logo origin]; [with a bucket: media-src 'self' [bucket];] connect-src 'self' [bucket]; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`),
  `X-Content-Type-Options: nosniff` and `Referrer-Policy: same-origin`. With
  a bucket, `[bucket]` is `https://<BUCKET_NAME>.<host of AWS_ENDPOINT_URL_S3>`,
  where videos play from and uploads go to. No inline scripts or styles anywhere.
- API data is never rendered as HTML. The lesson body is rendered by
  `public/markdown.js` into DOM nodes: paragraphs, `#`/`##`/`###` headings,
  lists, `**bold**`, `*italic*`, `` `code` ``, fenced code blocks, and links
  whose URL is `http:`, `https:` or `mailto:` (anything else stays text).

### `GET /api/site`

Anyone. → `{ "name": "Kurssit", "lang": "fi", "langs": ["fi", "en"], "logo_url": null }`.
What the pages need of the branding below. `lang` is this request's
language, `langs` every language the instance speaks (see [Languages](#languages)).

### Branding

The library's site settings, the same for every app on `@kamubase/core` (see the
repo `AGENTS.md`), read from env:

| Variable | Meaning |
| --- | --- |
| `KAMUBASE_SITE_NAME` | Site name in the header and `<title>`. Default `Kurssit`, at most 80 characters. |
| `KAMUBASE_SITE_LANGS` | The languages, default `fi,en`. The courses have no Swedish: `sv` stops the boot. See [Languages](#languages). |
| `KAMUBASE_SITE_LANG` | The default language, `fi` (default) or `en`: for a visitor nothing else decides for, and mail to an address with no saved language. |
| `KAMUBASE_SITE_ACCENT` | Accent colour, exactly `#rrggbb`. Default `#1f3a5f`. Text on it is white or near black, whichever reads better. Served as CSS variables in the library's `/_kamubase/theme.css`. |
| `KAMUBASE_SITE_LOGO_URL` | Optional logo, an `https:` URL; its origin is added to `img-src`. |

A bad value stops the boot.

## kamucommerce integration

### Settings and secrets

| Name | Where | Meaning |
| --- | --- | --- |
| `KAMULMS_COMMERCE_API_URL` | env | kamucommerce API base, no default; e.g. `https://commerce.example.com` |
| `KAMULMS_COMMERCE_TOKEN` | secret | Bearer token for `/v1` (a shop-scoped token sees only that shop's orders) |
| `KAMULMS_COMMERCE_WEBHOOK_SECRET` | secret | The secret of the webhook registered in kamucommerce for `${KAMUBASE_URL}/hooks/kamucommerce` |

The two secrets are set by the platform as env `KB_SECRET_KAMULMS_COMMERCE_TOKEN`
and `KB_SECRET_KAMULMS_COMMERCE_WEBHOOK_SECRET` (see the repo `AGENTS.md`),
read with `app.secrets`; a change takes effect at the next start.

All three set: the integration is on. Otherwise it is off: the sync does
nothing and `POST /hooks/kamucommerce` answers 404. The 15-minute scheduled
job (`order-sync`) is then a no-op.

### How a purchase becomes an enrolment

A course carries the product `sku`. kamucommerce has no buyer email or order
lines in its webhook events, so the LMS reads orders with
`GET /v1/orders`, four queries per sync:

| Query | Treated as |
| --- | --- |
| `?status=paid` | paid |
| `?status=shipped&awaiting_payment=false` | paid, and re-checked: `paid_at` must be set |
| `?status=refunded` | void |
| `?status=cancelled` | void |

`pending_payment` is never read, and a manual (bank transfer) order shipped
before payment (`status: shipped`, `paid_at: null`) grants nothing until it is
paid. For each order, every course whose `sku` equals a line's `sku`:

- **paid**: no enrolment for (course, order email) → a new `order` enrolment;
  a revoked one → restored (becomes `source: order` of this order); an
  active one → left as it is.
- **void** (refunded or cancelled): the active enrolments that came from this
  order are revoked, unless the same email has another paid order for the
  course, which then keeps the access.

The table `commerce_orders` records the state (`paid`/`void`) and outcome per
(order, course). A pair is acted on again only when the order's state
changes, so syncs are idempotent and a teacher's manual revoke or restore is
not undone by the next sync of the same order.

**Course-ready email**: after each sync, every active `order` enrolment of a
published course that has not been emailed gets one message (in the
recipient's saved language, else the default) with the link `${KAMUBASE_URL}/courses/<slug>`; `notified_at` is set
so it is never sent again. An enrolment to an unpublished course is emailed
once the course is published (at the next sync). A failed send is logged and
retried at the next sync. The page at `/courses/<slug>` must exist and offer
sign-in by magic link.

### When it runs

- `POST /hooks/kamucommerce`: the body is verified first: `x-kamu-signature`
  must be the hex HMAC-SHA256 of the raw body with the webhook secret
  (compared in constant time), else 401. Bodies over 64 KB get 413; a
  client with 10 bad signatures in an hour gets 429 before any work
  (`commerce hook failure`). An event whose `type` starts with
  `order.` runs a sync and answers `{ "ok": true, "synced": true|false }`;
  other events answer `{ "ok": true, "synced": false }`. kamucommerce emits
  `order.paid`, `order.shipped`, `order.cancelled` and `order.refunded`
  (and `order.paid` again when a shipped unpaid order is paid later).
- At boot (`listen()`) and every 15 minutes as the scheduled job
  `order-sync` (`app.cron`), because kamucommerce delivers a webhook once
  with no retries. While the machine sleeps, the platform's tick wakes it at
  the job's due time (the library's "Scheduled jobs"). A failed sync is the
  run's error on the control plane's Schedules page.
- `app.syncOrders()` in code. Calls are serialised, and every call made
  while a run is going shares the one run after it (a burst of webhooks
  costs one more sync, not one each). It never throws: a
  network error or non-200 answer is logged and returned as
  `{ ok: false, error }`.

Limit: `/v1/orders` returns at most the 200 newest orders per query, so an
order is seen only while it is among the 200 newest of its status. With a sync
at every order event and every 15 minutes that is ample for a course shop;
an order that falls out of that window before a sync sees it would have to be
enrolled by hand.

## Other environment

| Variable | Meaning |
| --- | --- |
| `KAMUBASE_SITE_*` | Name, language, accent and logo; see [Branding](#branding). |
| `KAMUBASE_URL` | The instance's public URL and only hostname, e.g. `https://kurssit.customer.fi`. Links in emails use it. |
| `KAMUBASE_TRUSTED_ORIGINS` | Other browser origins allowed to call the API (comma separated). Not needed when the pages are served from the instance's own host. |
| `KAMUBASE_MAIL_URL`, `KAMUBASE_EMAIL_FROM_NAME` | Email sending through the platform send API, with the secret `KAMUBASE_MAIL_TOKEN` (see the repo `AGENTS.md`). Without a URL or token, emails are logged. |
| `BUCKET_NAME`, `AWS_ENDPOINT_URL_S3` | Tigris bucket for videos and lesson files, with the secrets `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. Without `BUCKET_NAME`, they are on the volume. |

## Customise

- **Settings and branding** are the instance's environment, set by the
  platform, not in this repo: the library's site settings, the same for
  every app (`KAMUBASE_SITE_NAME`, `KAMUBASE_SITE_LANG` `fi`/`en`,
  `KAMUBASE_SITE_ACCENT`, `KAMUBASE_SITE_LOGO_URL`), and
  `KAMULMS_COMMERCE_API_URL`. The commerce token and webhook secret are
  secrets, set by the platform (env `KB_SECRET_<NAME>`), never in a file.
- **Look**: `src/ui/site.css` (Tailwind and a shadcn/ui theme block), built
  by `pnpm build` into `public/site.css`, served at `/site.css` by
  `src/routes.ts` and loaded last by the course pages. Set shadcn/ui's tokens in its
  theme block (`--background`, `--foreground`, `--primary`, `--muted`,
  `--border`, `--radius`, ...; dark ones in `.dark`) or add rules;
  `/_kamubase/styleguide` (local, or with `KAMUBASE_STYLEGUIDE=1`) shows
  every part. The pages allow only same-origin
  styles and scripts: no inline `style=` or `<script>`.
- **Your own front page**: the course list at `/` is the LMS's default page.
  A route for `/` in `src/routes.ts` wins over it;
  the courses stay at `/courses/*` and sign-in at `/sign-in`.
- **Secrets** (a third-party API key for your own integration): never in
  the repo. The customer enters it in the Kotisivukamu dashboard, which sets
  it on the server as the environment variable `KB_SECRET_<NAME>` and
  restarts it; code reads it by name with `app.secrets`, at the point of use.
  Locally, export a test value: `KB_SECRET_WEATHER_API_KEY=test-key pnpm dev`.
  ```ts
  routes.get("/api/weather", async (c) => {
    const key = app.secrets.get("WEATHER_API_KEY"); // throws if not set yet
    const res = await fetch(`https://api.weather.example/v1/now?key=${encodeURIComponent(key)}`);
    return c.json(await res.json());
  });
  ```
  Use `app.secrets.find(name)` when the integration is optional.
- **Tables**: add `migrations/app/NNN_*.sql` (or `migrations/courses/` for a change to these tables). A file that has been applied
  must never change; add a new one instead.
- **Routes**: add to `addRoutes` in `src/routes.ts`. Students and teachers
  are both user accounts (`await app.requireUser(c)`); a teacher holds the
  `teacher` role: gate teacher-only routes with
  `await app.requireRole(c, "teacher")`, which counts on this instance's own
  pages only. The courses' paths are taken: `/api/*` as listed above,
  `/assets/*`, `/hooks/kamucommerce`, and the library's
  (`/auth/*`, `/auth-password/*`, `/profile*`, `/admin/*`, `/_/*`,
  `/_kamubase/*`, `/_files/*`, `/healthz`, `/courses/<slug>/certificate`
  and `/lessons/<id>/player`, the embedded video's player page). The page paths (`/`, `/sign-in`,
  `/courses/*`), `/site.css` and the icons are defaults a route here replaces.
- **Teachers** are users with the `teacher` role. The owner
  (`KAMUBASE_OWNER_EMAILS`) is the instance's superadmin: they sign in to the
  control panel at `/_/` by emailed link and give the role by address in
  Users and roles (their own address too, to teach themselves). The teacher
  signs in at `/sign-in` like a student (the header's sign-in link) and
  reaches the admin area from the account menu ("Hallinta"); they work at `/admin/courses` (courses with an optional shop
  link, lessons with an uploaded video or a YouTube/Vimeo link and files
  to download, students: invite by email, progress, revoke), with first steps on the
  admin home `/admin`. Data export, the audit trail, usage and backups are
  in the control panel.
- **Certificates**: the LMS prints a completion certificate at
  `/courses/<slug>/certificate` once every lesson is done (nothing stored;
  `src/courses/certificate.ts`).

## Connect your agent

End users never use MCP: teachers and students connect no agent. A
superadmin can run the courses from their own agent (Claude Code,
claude.ai). The agent acts for the superadmin within the access approved
for it (everything, view only, or a level per area: Courses, Students and
the library's areas), and every change is in the audit trail as theirs,
marked "agent: <name>".

    claude mcp add --transport http courses https://<this instance's host>/mcp

Then run `/mcp` in Claude Code (or `claude mcp login courses`): a browser
opens this instance's control panel sign-in; sign in and approve.
claude.ai: Settings, Connectors, Add custom connector, the same URL.

The tools: the library's (`whoami`, the app's tables, users and roles, files,
the audit log), and the teachers' pages: `course_*` (list, get, create,
update, delete), `lesson_*` (add, update, move, delete; a video from a
YouTube or Vimeo link, or uploaded in two steps: `lesson_video_upload_url`
then `lesson_video_attach`; files the same way), `student_*` (list, add,
revoke, restore) and `student_status`, which tells why someone cannot see a
course (no account, address not proven, revoked, a refunded order, not
enrolled, the course not published). Connected agents are listed on
`/_/account`, where access is removed. A machine-readable list of the tools
is public at `/.well-known/oauth-protected-resource/mcp`.
