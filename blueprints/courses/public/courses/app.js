// The course pages for students: header, a small client-side router and the
// views. Teachers work in the admin shell (/admin/courses), server pages.
import { api, ApiError, badge, busy, button, el, errorText, field, infoBox, link, notice } from "./dom.js";
import { lang, langNames, t } from "./i18n.js";
import { render as renderMarkdown } from "./markdown.js";

const state = { site: { name: document.title, logo_url: null }, me: { user: null, teacher: false } };
// A message that survives one navigation.
let flash = null;

const root = document.getElementById("app");
const header = el("header", "site-header");
const main = el("main", "main");
main.id = "main";
main.tabIndex = -1;
const skip = link("#main", t.skipToContent, "skip");
// The people who run the courses find their door on every page.
const footer = el("footer", "site-footer");
footer.append(link("/admin", t.staffSignIn, "ghost sm"));
root.append(skip, header, main, footer);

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

document.addEventListener("click", (event) => {
  const a = event.target.closest?.("a");
  if (!a || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (a.target || a.hasAttribute("download") || a.origin !== location.origin) return;
  if (a.getAttribute("href").startsWith("#")) return;
  // The admin pages and the library's pages are server pages, not views of this router.
  if (/^\/(admin|auth|profile|_kamubase)(\/|$)|^\/courses\/[^/]+\/certificate$/.test(a.pathname)) return;
  event.preventDefault();
  navigate(a.pathname + a.search + a.hash);
});
window.addEventListener("popstate", () => route());

// ---------- Header ----------

function renderHeader() {
  const inner = el("div", "header-inner");
  const brand = link("/", null, "brand kb-brand");
  if (state.site.logo_url) {
    const img = el("img", "logo kb-logo");
    img.src = state.site.logo_url;
    img.alt = "";
    brand.append(img);
  } else {
    // The same mark as the library's pages: the name's initial on the accent.
    const mark = el("span", "kb-brand-mark", [...state.site.name.trim()][0]?.toUpperCase() ?? "K");
    mark.setAttribute("aria-hidden", "true");
    brand.append(mark);
  }
  brand.append(el("span", "kb-brand-name", state.site.name));
  const nav = el("nav", "nav");
  nav.setAttribute("aria-label", t.courses);
  const courses = link("/", t.courses, "nav-link");
  if (location.pathname !== "/sign-in") courses.setAttribute("aria-current", "page");
  nav.append(courses);
  // Teachers hold the teacher role: their pages are the admin shell's.
  if (state.me.teacher) nav.append(link("/admin/courses", t.teacher, "nav-link"));
  const account = el("div", "account");
  if (state.me.user) {
    const who = el("span", "who", state.me.user.email);
    who.title = `${t.signedInAs} ${state.me.user.email}`;
    const out = button(t.signOut, async () => {
      out.disabled = true;
      try {
        await api("/auth/sign-out", "POST", {});
      } catch {}
      await loadMe();
      route();
    }, "secondary sm");
    account.append(who, link("/profile", t.account, "ghost sm"), out);
  } else if (location.pathname !== "/sign-in") {
    account.append(link(signInHref(), t.signIn, "secondary sm"));
  }
  inner.append(brand, nav, account);
  const langs = state.site.langs ?? [];
  if (langs.length > 1) inner.append(langSwitch(langs));
  header.replaceChildren(inner);
}

/**
 * The library's language switch (the same markup as its pages): a dropdown
 * (Basecoat's, basecoat.js picks it up when it is added) inside a plain form
 * posting to /_kamubase/lang, which sets the choice and brings the visitor
 * back to this page in the new language.
 */
const LANGUAGES_ICON = ["m5 8 6 6", "m4 14 6-6 2-3", "M2 5h12", "M7 2h1", "m22 22-5-10-5 10", "M14 18h6"];
function langSwitch(langs) {
  const id = "kb-lang";
  const form = el("form", "kb-lang dropdown-menu");
  form.method = "post";
  form.action = "/_kamubase/lang";
  const next = el("input");
  next.type = "hidden";
  next.name = "next";
  next.value = currentPath();
  const trigger = el("button", "kb-lang-trigger");
  trigger.type = "button";
  trigger.id = `${id}-trigger`;
  trigger.setAttribute("aria-haspopup", "menu");
  trigger.setAttribute("aria-controls", `${id}-menu`);
  trigger.setAttribute("aria-expanded", "false");
  trigger.setAttribute("aria-label", `${t.language}: ${langNames[lang] ?? lang}`);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
  for (const d of LANGUAGES_ICON) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  const name = el("span", "kb-lang-name", langNames[lang] ?? lang);
  name.setAttribute("aria-hidden", "true");
  trigger.append(svg, name);
  const popover = el("div");
  popover.setAttribute("data-popover", "");
  popover.setAttribute("aria-hidden", "true");
  popover.dataset.align = "end";
  const menu = el("div");
  menu.setAttribute("role", "menu");
  menu.id = `${id}-menu`;
  menu.setAttribute("aria-labelledby", trigger.id);
  for (const l of langs) {
    const option = el("button", undefined, langNames[l] ?? l);
    option.type = "submit";
    option.name = "lang";
    option.value = l;
    option.lang = l;
    option.tabIndex = -1;
    option.setAttribute("role", "menuitemradio");
    option.setAttribute("aria-checked", l === lang ? "true" : "false");
    menu.append(option);
  }
  popover.append(menu);
  form.append(next, trigger, popover);
  return form;
}

async function loadMe() {
  state.me = await api("/api/me");
  renderHeader();
}

// ---------- Views ----------

/** A view: breadcrumbs and the "lesson n/m" line go above the h1, the rest below. */
const page = (title, ...nodes) => {
  const h1 = el("h1", null, title);
  h1.tabIndex = -1;
  const above = nodes.filter((n) => n.classList?.contains("crumbs") || n.classList?.contains("eyebrow"));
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
    const meta = el("p", "meta");
    meta.append(el("span", null, t.lessonCount(course.lesson_count)));
    if (state.me.user && course.lesson_count > 0) meta.append(el("span", null, t.doneOf(course.completed_count, course.lesson_count)));
    if (!course.published) meta.append(badge(t.draft));
    meta.append(badge(course.access ? t.available : t.courseReason[course.reason], course.access ? "success" : "neutral"));
    card.append(meta);
    if (state.me.user && course.lesson_count > 0) card.append(progressBar(course.completed_count, course.lesson_count));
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

async function viewCourse(slug) {
  const { course, lessons } = await api(`/api/courses/${encodeURIComponent(slug)}`);
  document.title = `${course.title} · ${state.site.name}`;
  const nodes = [];
  const back = el("p", "crumbs");
  back.append(link("/", t.allCourses));
  if (state.me.teacher) back.append(link(`/admin/courses/${course.id}`, t.editCourse));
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

  const done = lessons.filter((l) => l.completed).length;
  if (lessons.length > 0 && state.me.user) {
    const summary = el("div", "summary");
    summary.append(el("span", null, t.doneOf(done, lessons.length)), progressBar(done, lessons.length));
    nodes.push(summary);
    const nextUp = lessons.find((l) => !l.completed && !l.locked);
    if (nextUp) nodes.push(link(lessonHref(course.slug, nextUp.id), done === 0 ? t.start : t.continueWith(nextUp.title), "primary"));
    else if (done === lessons.length) {
      const box = notice(t.courseDone, "ok");
      box.append(link(`/courses/${course.slug}/certificate`, t.certificate, "primary sm"));
      nodes.push(box);
    }
  }

  const h2 = el("h2", null, t.lessons);
  nodes.push(h2);
  if (lessons.length === 0) {
    nodes.push(el("p", "empty", t.noLessons));
  } else {
    const list = el("ol", "lessons");
    for (const lesson of lessons) {
      const item = el("li", lesson.locked ? "lesson locked" : "lesson");
      item.append(el("span", "lesson-no", String(lesson.position)));
      const body = el("div", "lesson-main");
      if (lesson.locked) body.append(el("span", "lesson-title", lesson.title));
      else body.append(link(lessonHref(course.slug, lesson.id), lesson.title, "lesson-title"));
      const meta = el("div", "meta");
      if (lesson.completed) meta.append(badge(`✓ ${t.done}`, "success"));
      if (lesson.free_preview) meta.append(badge(t.freePreview));
      if (lesson.has_video) meta.append(el("span", null, t.video));
      // Locked for the whole course: the box above says why, once.
      if (lesson.locked && lesson.reason !== course.reason) meta.append(el("span", "lock", t.lessonReason[lesson.reason]));
      body.append(meta);
      item.append(body);
      list.append(item);
    }
    nodes.push(list);
  }
  return page(course.title, back, ...nodes);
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
    item.append(a, el("span", "muted", sizeText(file.size)));
    list.append(item);
  }
  box.append(h2, list);
  return box;
}

async function viewLesson(slug, id) {
  const { course, lessons: initial } = await api(`/api/courses/${encodeURIComponent(slug)}`);
  let lessons = initial;
  const index = lessons.findIndex((l) => l.id === Number(id));
  if (index === -1) throw new ApiError(404, null);
  const summary = lessons[index];
  document.title = `${summary.title} · ${state.site.name}`;

  const crumbs = el("p", "crumbs");
  crumbs.append(link(`/courses/${course.slug}`, course.title));
  const position = el("p", "eyebrow", t.lessonNofN(index + 1, lessons.length));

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
    const wrap = el("div", "reading");
    wrap.append(page(summary.title, crumbs, position, el("h2", "sr-only", t.lockedTitle), box));
    return wrap;
  }

  const nodes = [];
  if (lesson.embed) nodes.push(embedPlayer(lesson));
  else if (lesson.has_video) nodes.push(videoPlayer(lesson.id));
  const article = el("div", "prose");
  article.append(renderMarkdown(lesson.body));
  nodes.push(article);
  if (lesson.files?.length) nodes.push(fileList(lesson));

  const doneBox = el("div", "done-box");
  const doneStatus = el("div");
  const pager = el("nav", "pager");
  pager.setAttribute("aria-label", t.lessons);

  const renderPager = () => {
    const prev = lessons[index - 1];
    const next = lessons[index + 1];
    const left = el("div", "pager-prev");
    const right = el("div", "pager-next");
    if (prev) {
      left.append(el("span", "pager-label", t.previous));
      left.append(prev.locked ? el("span", null, prev.title) : link(lessonHref(course.slug, prev.id), prev.title));
    }
    if (next) {
      right.append(el("span", "pager-label", t.next));
      if (next.locked) {
        right.append(el("span", null, next.title));
        right.append(el("span", "lock", next.reason === "previous_lesson" ? t.nextLocked : t.lessonReason[next.reason]));
      } else {
        right.append(link(lessonHref(course.slug, next.id), next.title));
      }
    } else {
      right.append(link(`/courses/${course.slug}`, t.backToCourse));
    }
    pager.replaceChildren(left, right);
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
      doneBox.querySelector("button")?.focus();
    };
    if (lesson.completed) {
      const b = button(t.undoDone, () => busy(b, doneStatus, () => toggle("DELETE")), "secondary");
      doneBox.append(el("p", "done-mark", `✓ ${t.isDone}`), b);
    } else {
      const b = button(t.markDone, () => busy(b, doneStatus, () => toggle("POST")), "primary");
      doneBox.append(b);
    }
    doneBox.append(doneStatus);
  };
  renderDone();
  renderPager();
  nodes.push(doneBox, pager);
  const wrap = el("div", "reading");
  wrap.append(page(lesson.title, crumbs, position, ...nodes));
  return wrap;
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
  renderHeader();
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
    renderHeader();
    main.replaceChildren(failure(err));
    return;
  }
  route();
}
boot();
