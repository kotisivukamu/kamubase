// The course pages for students: a small client-side router and the views,
// rendered into #app. The page around it (header with the account menu,
// footer) is the app's public shell, drawn by the server
// (src/courses/pages.ts, src/site/shell.ts). Teachers work in the admin
// shell (/admin/courses), server pages.
import { api, ApiError, badge, busy, button, el, errorText, field, icon, infoBox, link, notice, srOnly } from "./dom.js";
import { lang, t } from "./i18n.js";
import { render as renderMarkdown } from "./markdown.js";

const state = { site: { name: document.title, logo_url: null }, me: { user: null, teacher: false } };
// A message that survives one navigation.
let flash = null;

const main = document.getElementById("app");

// ---------- Navigation ----------

export const currentPath = () => location.pathname + location.search + location.hash;
export const signInHref = (next = currentPath()) => `/sign-in?next=${encodeURIComponent(next)}`;

export function navigate(path, replace = false) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  route();
}

export function setFlash(text, kind = "ok") {
  flash = { text, kind };
}

// In the capture phase, so a view's link is taken before the library's
// ui.js treats it as a page load (its loading bar).
document.addEventListener("click", (event) => {
  const a = event.target.closest?.("a[href]");
  if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (a.target || a.hasAttribute("download") || a.origin !== location.origin) return;
  if (a.getAttribute("href").startsWith("#")) return;
  // Only this router's own paths; the admin pages, the account page, the
  // certificate and everything else are server pages.
  if (!routes.some(([re]) => re.test(a.pathname))) return;
  event.preventDefault();
  navigate(a.pathname + a.search + a.hash);
}, true);
window.addEventListener("popstate", () => route());

async function loadMe() {
  state.me = await api("/api/me");
}

// ---------- Views ----------

/** A view: the breadcrumb line goes above the h1, the rest below. */
const page = (title, ...nodes) => {
  const h1 = el("h1", null, title);
  h1.tabIndex = -1;
  const above = nodes.filter((n) => n.classList?.contains("crumbs"));
  const frag = document.createDocumentFragment();
  frag.append(...above, h1, ...nodes.filter((n) => !above.includes(n)));
  return frag;
};

const notFound = () => {
  document.title = `${t.notFoundTitle} · ${state.site.name}`;
  return page(t.notFoundTitle, el("p", null, t.notFound), link("/", t.toFrontPage));
};

/** A view's error: what happened, and a retry. */
const failure = (err) => {
  if (err instanceof ApiError && err.status === 404) return notFound();
  const box = el("div", "stack");
  box.append(notice(errorText(err), "error"), button(t.retry, () => route(), "primary"));
  return box;
};

const description = (text) => el("p", "description", text);

/**
 * The breadcrumb line above a view's h1, in the library's breadcrumb markup
 * (ui.breadcrumbs): links, and the last item as plain text when it has no
 * href. `extra` goes at the line's right end.
 */
const crumbs = (items, extra) => {
  const row = el("div", "crumbs");
  const nav = el("nav", "breadcrumb kb-breadcrumbs");
  nav.setAttribute("aria-label", t.breadcrumbs);
  const ol = el("ol");
  items.forEach((item, i) => {
    if (i > 0) {
      const sep = el("li");
      sep.setAttribute("aria-hidden", "true");
      sep.append(icon("chevron-right"));
      ol.append(sep);
    }
    const li = el("li");
    if (item.href) li.append(link(item.href, item.label));
    else {
      const here = el("span", null, item.label);
      here.setAttribute("aria-current", "page");
      li.append(here);
    }
    ol.append(li);
  });
  nav.append(ol);
  row.append(nav);
  if (extra) row.append(extra);
  return row;
};

/** One item of a muted meta line: an icon and a few words. */
const metaItem = (iconName, text, className = "meta-item") => {
  const span = el("span", className);
  span.append(icon(iconName), el("span", null, text));
  return span;
};

const progressBar = (done, total) => {
  const bar = el("progress", "progress");
  bar.max = Math.max(total, 1);
  bar.value = done;
  bar.setAttribute("aria-label", t.doneOf(done, total));
  return bar;
};

async function viewCourses() {
  const { courses } = await api("/api/courses");
  const list = el("ul", "cards");
  for (const course of courses) {
    const card = el("li", "card");
    const h2 = el("h2", "card-title");
    h2.append(link(`/courses/${course.slug}`, course.title));
    card.append(h2);
    if (course.description) card.append(el("p", "card-text", course.description));
    // One muted line: how many lessons, how far this person is, and why
    // the lessons are closed when they are. Only a draft gets a badge.
    const meta = el("p", "meta");
    const progress = state.me.user && course.access && course.lesson_count > 0;
    meta.append(el("span", null, t.lessonCount(course.lesson_count)));
    if (progress) meta.append(el("span", null, t.doneOf(course.completed_count, course.lesson_count)));
    if (!course.access) meta.append(metaItem("lock", t.courseReason[course.reason]));
    if (!course.published) meta.append(badge(t.draft));
    card.append(meta);
    if (progress) card.append(progressBar(course.completed_count, course.lesson_count));
    list.append(card);
  }
  document.title = state.site.name;
  if (courses.length === 0) return page(t.courses, el("p", "empty", t.noCourses));
  return page(t.courses, list);
}

const lessonHref = (slug, id) => `/courses/${slug}/lessons/${id}`;

/**
 * A course sold in the shop, for someone without access: where to buy it,
 * and how the purchase reaches them (a mail with the course's link, then a
 * sign-in with the address they ordered with).
 */
function buyBox(course) {
  const box = infoBox("buy");
  const text = course.reason === "sign_in" ? t.buySignedOut : t.buyNotEnrolled(state.me.user?.email ?? "");
  const actions = el("div", "actions");
  const buy = link(course.buy_url, t.buy, "primary");
  buy.rel = "noopener";
  actions.append(buy);
  if (course.reason === "sign_in") actions.append(link(signInHref(), t.signIn, "secondary"));
  box.append(el("p", null, text), actions);
  return box;
}

/**
 * A lesson's place in the list: its number, a check once done, or a lock.
 * The state is also said in words for screen readers.
 */
const lessonMark = (lesson, className) => {
  const mark = el("span", className);
  if (lesson.completed) mark.append(icon("check"), srOnly(t.done));
  else if (lesson.locked) mark.append(icon("lock", t.locked));
  else mark.textContent = String(lesson.position);
  return mark;
};

async function viewCourse(slug) {
  const { course, lessons } = await api(`/api/courses/${encodeURIComponent(slug)}`);
  document.title = `${course.title} · ${state.site.name}`;
  const nodes = [];
  const edit = state.me.teacher ? link(`/admin/courses/${course.id}`, t.editCourse, "ghost sm") : null;
  edit?.prepend(icon("edit"));
  const back = crumbs([{ href: "/", label: t.allCourses }], edit);
  if (course.description) nodes.push(description(course.description));

  if (course.reason && course.buy_url) {
    nodes.push(buyBox(course));
  } else if (course.reason === "sign_in") {
    const box = infoBox();
    box.append(el("p", null, t.courseSignIn), link(signInHref(), t.signIn, "primary"));
    nodes.push(box);
  } else if (course.reason === "not_enrolled") {
    nodes.push(notice(t.courseNotEnrolled(state.me.user.email)));
  }

  // Progress, and the one way on, for someone with access.
  const done = lessons.filter((l) => l.completed).length;
  if (lessons.length > 0 && state.me.user && !course.reason) {
    const block = el("div", "progress-block");
    const status = el("div", "progress-status");
    const nextUp = lessons.find((l) => !l.completed && !l.locked);
    const allDone = done === lessons.length;
    status.append(el("p", "progress-text", allDone ? t.courseDone : t.doneOf(done, lessons.length)), progressBar(done, lessons.length));
    block.append(status);
    if (allDone) block.append(link(`/courses/${course.slug}/certificate`, t.certificate, "primary"));
    else if (nextUp) block.append(link(lessonHref(course.slug, nextUp.id), done === 0 ? t.start : t.continueWith(nextUp.title), "primary"));
    nodes.push(block);
  }

  nodes.push(el("h2", null, t.lessons));
  if (lessons.length === 0) {
    nodes.push(el("p", "empty", t.noLessons));
  } else {
    const list = el("ol", "lessons");
    for (const lesson of lessons) {
      const item = el("li", `lesson${lesson.locked ? " locked" : ""}${lesson.completed ? " done" : ""}`);
      item.append(lessonMark(lesson, "lesson-no"));
      const body = el("div", "lesson-main");
      if (lesson.locked) body.append(el("span", "lesson-title", lesson.title));
      else body.append(link(lessonHref(course.slug, lesson.id), lesson.title, "lesson-title"));
      const meta = el("p", "meta");
      if (lesson.has_video) meta.append(metaItem("video", t.video));
      if (lesson.free_preview) meta.append(metaItem("eye", t.freePreview));
      // Locked for the whole course: the box above says why, once.
      if (lesson.locked && lesson.reason !== course.reason) meta.append(el("span", "lock", t.lessonReason[lesson.reason]));
      if (meta.childElementCount) body.append(meta);
      item.append(body);
      list.append(item);
    }
    nodes.push(list);
  }
  const wrap = el("div", "column");
  wrap.append(page(course.title, back, ...nodes));
  return wrap;
}

/**
 * A native player. The URL comes from the API after the gate and is never put
 * in the page URL; an expired or failing URL is fetched again and playback
 * continues where it was.
 */
export function videoPlayer(lessonId) {
  const wrap = el("div", "video");
  const video = el("video");
  video.controls = true;
  video.preload = "metadata";
  video.playsInline = true;
  const status = el("div", "video-status");
  wrap.append(video, status);
  let failures = 0;

  const load = async (resume) => {
    const at = video.currentTime;
    const playing = !video.paused;
    status.replaceChildren(el("p", "muted", t.loadingVideo));
    try {
      const { url } = await api(`/api/lessons/${lessonId}/video`);
      if (resume) {
        video.addEventListener("loadedmetadata", () => {
          video.currentTime = at;
          if (playing) video.play().catch(() => {});
        }, { once: true });
      }
      video.src = url;
    } catch (err) {
      status.replaceChildren(notice(errorText(err), "error"), button(t.retry, () => load(true)));
    }
  };
  video.addEventListener("loadeddata", () => {
    failures = 0;
    status.replaceChildren();
  });
  video.addEventListener("error", () => {
    // Usually an expired URL. Two fresh tries, then the person decides.
    if (failures++ < 2) {
      load(true);
    } else {
      status.replaceChildren(notice(t.videoFailed, "error"), button(t.retry, () => {
        failures = 0;
        load(true);
      }));
    }
  });
  load(false);
  return wrap;
}

/**
 * A YouTube or Vimeo video: the instance's own player page in a frame. That
 * page alone allows the provider's frame (this shell's CSP does not), and it
 * checks the lesson's gate again.
 */
export function embedPlayer(lesson) {
  const wrap = el("div", "video video-embed");
  const frame = el("iframe");
  frame.src = `/lessons/${lesson.id}/player`;
  frame.title = `${t.video}: ${lesson.title}`;
  frame.allow = "fullscreen; picture-in-picture; encrypted-media";
  frame.allowFullscreen = true;
  wrap.append(frame);
  return wrap;
}

/** Bytes as kB or MB. */
const sizeText = (bytes) => {
  const n = new Intl.NumberFormat(lang === "en" ? "en-GB" : "fi-FI", { maximumFractionDigits: 1 });
  return bytes < 1024 * 1024 ? `${n.format(Math.max(1, Math.round(bytes / 1024)))} kB` : `${n.format(bytes / (1024 * 1024))} MB`;
};

/**
 * The lesson's files. Each link goes through the lesson's gate to a
 * short-lived signed URL (a redirect), so a copied link soon stops working.
 */
function fileList(lesson) {
  const box = el("section", "files");
  const h2 = el("h2", null, t.files);
  const list = el("ul", "file-list");
  for (const file of lesson.files) {
    const item = el("li");
    const a = link(`/api/lessons/${lesson.id}/files/${file.id}`, file.name);
    a.setAttribute("download", "");
    a.prepend(icon("download"));
    item.append(a, el("span", "muted", sizeText(file.size)));
    list.append(item);
  }
  box.append(h2, list);
  return box;
}

// The lesson page puts the course's outline beside the lesson from this
// width up (app.css has the same breakpoint); below it the outline folds.
const WIDE = matchMedia("(min-width: 60rem)");

/**
 * The course's lessons beside a lesson: the current one marked, done and
 * locked ones as on the course page. A section on wide screens, a folded
 * <details> on narrow ones; drawn again when the width crosses the line or
 * the lessons change.
 */
function lessonOutline(course, currentId) {
  const aside = el("aside", "lesson-outline");
  aside.setAttribute("aria-label", t.lessons);
  let lessons = [];
  let open = false;
  const draw = () => {
    const list = el("ol", "outline-list");
    for (const lesson of lessons) {
      const item = el("li", `outline-item${lesson.id === currentId ? " current" : ""}${lesson.locked ? " locked" : ""}${lesson.completed ? " done" : ""}`);
      item.append(lessonMark(lesson, "outline-mark"));
      if (lesson.locked) item.append(el("span", "outline-title", lesson.title));
      else {
        const a = link(lessonHref(course.slug, lesson.id), lesson.title, "outline-title");
        if (lesson.id === currentId) a.setAttribute("aria-current", "page");
        item.append(a);
      }
      list.append(item);
    }
    const h2 = el("h2", "outline-heading", t.lessons);
    if (WIDE.matches) {
      aside.replaceChildren(h2, list);
    } else {
      const details = el("details", "outline-details");
      details.open = open;
      details.addEventListener("toggle", () => (open = details.open));
      const summary = el("summary");
      const done = lessons.filter((l) => l.completed).length;
      summary.append(h2, el("span", "outline-count", state.me.user ? t.doneOf(done, lessons.length) : t.lessonCount(lessons.length)));
      details.append(summary, list);
      aside.replaceChildren(details);
    }
  };
  const onWidth = () => (aside.isConnected ? draw() : WIDE.removeEventListener("change", onWidth));
  WIDE.addEventListener("change", onWidth);
  return {
    node: aside,
    update(next) {
      lessons = next;
      draw();
    },
  };
}

/** The lesson's column and the outline beside it. */
const lessonLayout = (outline, ...nodes) => {
  const layout = el("div", "lesson-layout");
  const body = el("div", "lesson-body");
  body.append(...nodes);
  layout.append(body, outline.node);
  return layout;
};

/** A link to the previous or next lesson: a small label above the title. */
const pagerLink = (href, label, title, dir) => {
  const a = link(href, null, "pager-link");
  const top = el("span", "pager-label");
  top.append(el("span", null, label));
  if (dir === "prev") top.prepend(icon("chevron-left"));
  else top.append(icon("chevron-right"));
  a.append(top, el("span", "pager-title", title));
  return a;
};

async function viewLesson(slug, id) {
  const { course, lessons: initial } = await api(`/api/courses/${encodeURIComponent(slug)}`);
  let lessons = initial;
  const index = lessons.findIndex((l) => l.id === Number(id));
  if (index === -1) throw new ApiError(404, null);
  const summary = lessons[index];
  document.title = `${summary.title} · ${state.site.name}`;

  const trail = crumbs([{ href: `/courses/${course.slug}`, label: course.title }, { label: t.lessonNofN(index + 1, lessons.length) }]);
  const outline = lessonOutline(course, summary.id);
  outline.update(lessons);

  // The course listing already says whether the lesson is locked, so a
  // locked lesson is explained without asking for it.
  let reason = summary.locked ? summary.reason : null;
  let lesson = null;
  if (!reason) {
    try {
      lesson = (await api(`/api/lessons/${summary.id}`)).lesson;
    } catch (err) {
      if (!(err instanceof ApiError && err.reason)) throw err;
      reason = err.reason;
    }
  }
  if (reason) {
    let box = infoBox();
    if (reason === course.reason && course.buy_url) {
      box = buyBox(course);
    } else {
      box.append(el("p", null, t.lockedExplain[reason] ?? t.failed));
      if (reason === "sign_in") box.append(link(signInHref(), t.signIn, "primary"));
      else box.append(link(`/courses/${course.slug}`, t.backToCourse, "primary"));
    }
    return lessonLayout(outline, page(summary.title, trail, el("h2", "sr-only", t.lockedTitle), box));
  }

  const nodes = [];
  if (lesson.embed) nodes.push(embedPlayer(lesson));
  else if (lesson.has_video) nodes.push(videoPlayer(lesson.id));
  const article = el("div", "prose");
  article.append(renderMarkdown(lesson.body));
  nodes.push(article);
  if (lesson.files?.length) nodes.push(fileList(lesson));

  // One footer row: previous at the left, marking done in the middle, next
  // at the right (with why it is still closed, when it is).
  const footer = el("div", "lesson-footer");
  const prevSlot = el("div", "pager-prev");
  const doneBox = el("div", "done-box");
  const nextSlot = el("div", "pager-next");
  const doneStatus = el("div", "done-status");
  footer.append(prevSlot, doneBox, nextSlot);

  const renderPager = () => {
    const prev = lessons[index - 1];
    const next = lessons[index + 1];
    prevSlot.replaceChildren();
    nextSlot.replaceChildren();
    if (prev && !prev.locked) prevSlot.append(pagerLink(lessonHref(course.slug, prev.id), t.previous, prev.title, "prev"));
    if (!next) {
      nextSlot.append(pagerLink(`/courses/${course.slug}`, t.backToCourse, course.title, "next"));
    } else if (next.locked) {
      const closed = el("div", "pager-link pager-closed");
      const top = el("span", "pager-label");
      top.append(el("span", null, t.next), icon("lock"));
      closed.append(top, el("span", "pager-title", next.title));
      closed.append(el("span", "lock", next.reason === "previous_lesson" ? t.nextLocked : t.lessonReason[next.reason]));
      nextSlot.append(closed);
    } else {
      nextSlot.append(pagerLink(lessonHref(course.slug, next.id), t.next, next.title, "next"));
    }
  };

  const renderDone = () => {
    doneBox.replaceChildren();
    if (!state.me.user) {
      const p = el("p", "muted");
      p.append(link(signInHref(), t.signInToMark));
      doneBox.append(p);
      return;
    }
    const toggle = async (method) => {
      await api(`/api/lessons/${lesson.id}/complete`, method);
      lesson.completed = method === "POST";
      // Completing may open the next lesson of a sequential course.
      lessons = (await api(`/api/courses/${encodeURIComponent(course.slug)}`)).lessons;
      renderDone();
      renderPager();
      outline.update(lessons);
      doneBox.querySelector("button")?.focus();
    };
    if (lesson.completed) {
      const mark = el("p", "done-mark");
      mark.append(icon("check"), el("span", null, t.isDone));
      const b = button(t.undoDone, () => busy(b, doneStatus, () => toggle("DELETE")), "ghost sm");
      doneBox.append(mark, b);
    } else {
      const b = button(t.markDone, () => busy(b, doneStatus, () => toggle("POST")), "primary");
      b.prepend(icon("check"));
      doneBox.append(b);
    }
    doneBox.append(doneStatus);
  };
  renderDone();
  renderPager();
  nodes.push(footer);
  return lessonLayout(outline, page(lesson.title, trail, ...nodes));
}

function viewSignIn() {
  const params = new URLSearchParams(location.search);
  let next = params.get("next") || "/";
  // Only a path on this site, never another origin: parsed the way the
  // browser will (it strips tabs and newlines, reads "\\" as "/").
  try {
    const url = new URL(next, location.origin);
    next = !next.startsWith("/") || /[\u0000-\u001f\u007f\\]/.test(next) || url.origin !== location.origin ? "/" : url.pathname + url.search + url.hash;
  } catch {
    next = "/";
  }
  document.title = `${t.signInTitle} · ${state.site.name}`;

  if (state.me.user) {
    return page(t.signInTitle, el("p", null, t.alreadySignedIn(state.me.user.email)), link(next, t.continue, "primary"));
  }
  const box = el("div", "narrow");
  const showForm = (email = "") => {
    const form = el("form", "form");
    const intro = el("p", null, t.signInIntro);
    const f = field(t.email);
    f.input.type = "email";
    f.input.name = "email";
    f.input.required = true;
    f.input.maxLength = 254;
    f.input.autocomplete = "email";
    f.input.value = email;
    const submit = el("button", "primary", t.sendLink);
    submit.type = "submit";
    const status = el("div");
    if (params.get("error")) status.append(notice(t.linkInvalid, "error"));
    form.append(intro, f.wrap, submit, status);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const address = f.input.value.trim();
      busy(submit, status, async () => {
        submit.textContent = t.sending;
        try {
          await api("/auth/sign-in/magic-link", "POST", {
            email: address,
            callbackURL: next,
            errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`,
          });
        } finally {
          submit.textContent = t.sendLink;
        }
        const sent = el("div", "stack");
        const h2 = el("h2", null, t.checkEmail);
        h2.tabIndex = -1;
        sent.append(h2, el("p", null, t.linkSent(address)), button(t.useOther, () => showForm(address), "secondary"));
        box.replaceChildren(sent);
        h2.focus();
      });
    });
    box.replaceChildren(form);
  };
  showForm();
  return page(t.signInTitle, box);
}

function signInNeeded(text) {
  const box = infoBox();
  box.append(el("p", null, text), link(signInHref(), t.signIn, "primary"));
  return page(t.signInTitle, box);
}

// ---------- Router ----------

const routes = [
  [/^\/$/, viewCourses],
  [/^\/sign-in$/, viewSignIn],
  [/^\/courses\/([a-z0-9][a-z0-9-]*)$/, viewCourse],
  [/^\/courses\/([a-z0-9][a-z0-9-]*)\/lessons\/(\d+)$/, viewLesson],
];

let seq = 0;
export async function route() {
  const mine = ++seq;
  const shown = flash;
  flash = null;
  const loading = el("p", "muted", t.loading);
  loading.setAttribute("role", "status");
  main.replaceChildren(loading);
  let content;
  try {
    const match = routes.map(([re, view]) => [re.exec(location.pathname), view]).find(([m]) => m);
    if (!match) content = notFound();
    else content = await match[1](...match[0].slice(1));
  } catch (err) {
    content = failure(err);
  }
  if (mine !== seq) return;
  const nodes = [];
  if (shown) nodes.push(notice(shown.text, shown.kind));
  main.replaceChildren(...nodes, content);
  main.querySelector("h1")?.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function boot() {
  try {
    const [site] = await Promise.all([api("/api/site"), loadMe()]);
    state.site = site;
  } catch (err) {
    main.replaceChildren(failure(err));
    return;
  }
  route();
}
boot();
