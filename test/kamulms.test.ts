import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileKeyName, LMS_LIMITS } from "../blueprints/courses/src/courses/index.ts";
import { createLms, type LmsOptions } from "./blueprint-apps.ts";
import { csrfHeaders } from "./helpers.ts";

const HOST = "kurssit.example.fi";
const BASE = `https://${HOST}`;
const COMMERCE = "https://commerce.test";
const TOKEN = "kc_test_token";
const SECRET = "whsec_test";

interface Mail {
  to: string;
  subject: string;
  text: string;
}

interface StubOrder {
  id: string;
  email: string;
  status: "pending_payment" | "paid" | "shipped" | "cancelled" | "refunded";
  payment_mode: "stripe" | "manual";
  paid_at: string | null;
  lines: { sku: string; title: string; qty: number }[];
}

/** A stand-in for kamucommerce's GET /v1/orders, filtering the way ORDERS_WITH_LINES_SQL does. */
function commerceStub() {
  const orders: StubOrder[] = [];
  const requests: string[] = [];
  let failWith: number | "network" | null = null;
  const fetchStub: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    requests.push(url.pathname + url.search);
    if (failWith === "network") throw new TypeError("fetch failed");
    if (failWith !== null) return new Response("{}", { status: failWith });
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${TOKEN}`);
    assert.equal(url.origin + url.pathname, `${COMMERCE}/v1/orders`);
    const status = url.searchParams.get("status");
    const ap = url.searchParams.get("awaiting_payment");
    const awaiting = (o: StubOrder) =>
      o.payment_mode === "manual" && o.paid_at === null && (o.status === "pending_payment" || o.status === "shipped");
    const list = orders.filter(
      (o) => (status === null || o.status === status) && (ap === null || awaiting(o) === (ap === "true")),
    );
    return Response.json({ orders: list.map((o) => ({ ...o, awaiting_payment: awaiting(o) })) });
  };
  return {
    orders,
    requests,
    fetch: fetchStub,
    fail(how: number | "network" | null) {
      failWith = how;
    },
  };
}

const commerceEnv = {
  KAMULMS_COMMERCE_API_URL: `${COMMERCE}/`,
  KB_SECRET_KAMULMS_COMMERCE_TOKEN: TOKEN,
  KB_SECRET_KAMULMS_COMMERCE_WEBHOOK_SECRET: SECRET,
};

async function setup(options: Partial<LmsOptions> = {}) {
  const mail: Mail[] = [];
  const stub = commerceStub();
  const dataDir = mkdtempSync(join(tmpdir(), "kamulms-"));
  const app = await createLms({
    config: {
      dataDir,
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [],
      instanceId: "",
      // The first teacher: the platform names the instance's owner.
      ownerEmails: ["ope@example.fi"],
    },
    sendEmail: async (m) => void mail.push(m),
    env: commerceEnv,
    fetch: stub.fetch,
    ...options,
  });
  const csrf = csrfHeaders({ fetch: (r) => app.fetch(r) }, BASE);
  const call = async (path: string, method = "GET", body?: unknown, cookie = "", headers: Record<string, string> = {}) => {
    // A page of the instance sends the control plane's form token with its writes.
    if (!("kb-csrf" in headers)) headers = { ...(await csrf(path, method, cookie)), ...headers };
    const res = await app.fetch(
      new Request(`${BASE}${path}`, {
        method,
        headers: {
          host: HOST,
          origin: BASE,
          cookie,
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    return { res, data: (await res.clone().json().catch(() => ({}))) as any };
  };
  const linkIn = (m: Mail) => /^(https:\/\/\S+)$/m.exec(m.text)![1]!;
  const signIn = async (email: string) => {
    const before = mail.length;
    const req = await call("/auth/sign-in/magic-link", "POST", { email, callbackURL: "/" });
    assert.equal(req.res.status, 200, JSON.stringify(req.data));
    const sent = mail.slice(before).filter((m) => m.to === email && m.text.includes("/auth/magic-link/verify"));
    assert.equal(sent.length, 1);
    const url = new URL(linkIn(sent[0]!));
    const verify = await call(url.pathname + url.search);
    assert.equal(verify.res.status, 302);
    const cookie = verify.res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    assert.ok(cookie.includes("session_token"));
    return cookie;
  };
  /** The platform-named superadmin's control plane session (made once per setup). */
  let superadminCookie = "";
  const superadmin = async () => {
    if (superadminCookie) return superadminCookie;
    const before = mail.length;
    assert.equal((await call("/_/auth/sign-in/magic-link", "POST", { email: "ope@example.fi", callbackURL: "/_/" })).res.status, 200);
    const sent = mail.slice(before).find((m) => m.to === "ope@example.fi" && m.text.includes("/_/auth/"));
    assert.ok(sent, "a control plane link");
    const url = new URL(linkIn(sent));
    const verify = await call(url.pathname + url.search);
    superadminCookie = verify.res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    assert.ok(superadminCookie.includes("kamubase-superadmin.session_token"));
    return superadminCookie;
  };
  /** A teacher is a user with the teacher role: a superadmin gives it by address, the teacher signs in by link like a student. */
  const teacher = async (email = "ope@example.fi") => {
    const sa = await superadmin();
    const invite = await app.fetch(
      new Request(`${BASE}/_/users/invite`, {
        method: "POST",
        headers: { host: HOST, origin: BASE, cookie: sa, "content-type": "application/x-www-form-urlencoded", ...(await csrf("/_/users/invite", "POST", sa)) },
        body: new URLSearchParams({ email, role: "teacher" }).toString(),
        redirect: "manual",
      }),
    );
    assert.match(invite.headers.get("location") ?? "", /done=(invited|granted)/);
    return signIn(email);
  };
  const hook = (body: string, signature?: string) =>
    call("/hooks/kamucommerce", "POST", body, "", {
      origin: "",
      "x-kamu-event": "order.paid",
      ...(signature !== undefined ? { "x-kamu-signature": signature } : {}),
    });
  return { app, mail, stub, call, signIn, teacher, superadmin, hook, linkIn };
}

const sign = (body: string, secret = SECRET) => createHmac("sha256", secret).update(body).digest("hex");

/** A published, paid course with a free preview first lesson and one paid lesson. */
async function seedCourse(ctx: Awaited<ReturnType<typeof setup>>, ope: string, extra: Record<string, unknown> = {}) {
  const course = await ctx.call(
    "/api/teacher/courses",
    "POST",
    { slug: "leivonta", title: "Leivonta", description: "Perusteet", sku: "COURSE-1", published: true, ...extra },
    ope,
  );
  assert.equal(course.res.status, 201, JSON.stringify(course.data));
  const id = course.data.course.id as number;
  const preview = await ctx.call(`/api/teacher/courses/${id}/lessons`, "POST", { title: "Esittely", body: "Tervetuloa", free_preview: true }, ope);
  const paid = await ctx.call(`/api/teacher/courses/${id}/lessons`, "POST", { title: "Taikina", body: "Jauhot ja vesi" }, ope);
  assert.equal(paid.res.status, 201);
  return { id, preview: preview.data.lesson.id as number, paid: paid.data.lesson.id as number };
}

const paidOrder = (id: string, email: string, sku = "COURSE-1"): StubOrder => ({
  id,
  email,
  status: "paid",
  payment_mode: "stripe",
  paid_at: "2026-12-01T10:00:00Z",
  lines: [{ sku, title: "Kurssi", qty: 1 }],
});

// ---------- Sign-in ----------

test("sign-in is by magic link only, with the Finnish email; password sign-up is refused", async () => {
  const ctx = await setup();
  const { call, mail, signIn, app } = ctx;
  const me0 = await call("/api/me");
  assert.deepEqual(me0.data, { user: null, teacher: false });

  const cookie = await signIn("Anna@Example.fi");
  const m = mail.at(-1)!;
  assert.equal(m.to.toLowerCase(), "anna@example.fi");
  assert.equal(m.subject, "Kirjautumislinkki");
  assert.match(m.text, /voimassa rajoitetun ajan ja toimii kerran/);
  assert.doesNotMatch(m.text + m.subject, /[!\u2013\u2014]/);

  const me = await call("/api/me", "GET", undefined, cookie);
  assert.equal(me.data.user.email, "anna@example.fi");
  assert.equal(me.data.teacher, false);

  const signUp = await call("/auth/sign-up/email", "POST", { email: "x@example.fi", password: "correct horse battery", name: "X" });
  assert.equal(signUp.res.status, 400);
  const pw = await call("/auth/sign-in/email", "POST", { email: "anna@example.fi", password: "whatever whatever" });
  assert.notEqual(pw.res.status, 200);
  app.close();
});

test("KAMUBASE_SITE_LANG=en makes English the default; an instance speaking Swedish stops at the start", async () => {
  const ctx = await setup({ env: { KAMUBASE_SITE_LANG: "en" } });
  await ctx.signIn("en@example.com");
  assert.equal(ctx.mail.at(-1)!.subject, "Sign-in link");
  assert.match(ctx.mail.at(-1)!.text, /valid for a limited time and works once/);
  ctx.app.close();
  await assert.rejects(setup({ env: { KAMUBASE_SITE_LANGS: "fi,en,sv" } }), /blueprint courses has no texts in sv \(it has fi, en\)/);
  await assert.rejects(setup({ env: { KAMUBASE_SITE_LANG: "sv" } }), /blueprint courses has no texts in sv/);
});

// ---------- Languages ----------

test("languages: the sign-in mail goes in the page's language; the shell, /api/site and the teachers' pages follow the request", async () => {
  const ctx = await setup();
  const { call, mail, app } = ctx;
  const EN = { "accept-language": "en-GB,en;q=0.9" };
  const html = { accept: "text/html" };

  // Asked for on an English page (the browser's language): an English link.
  assert.equal((await call("/auth/sign-in/magic-link", "POST", { email: "eva@example.com", callbackURL: "/" }, "", EN)).res.status, 200);
  assert.equal(mail.at(-1)!.subject, "Sign-in link");
  // The switch's cookie wins over the browser's language.
  assert.equal((await call("/auth/sign-in/magic-link", "POST", { email: "eva@example.com", callbackURL: "/" }, "__Host-kb_lang=fi", EN)).res.status, 200);
  assert.equal(mail.at(-1)!.subject, "Kirjautumislinkki");

  // The students' shell and /api/site: the request's language, every language in `langs`.
  assert.match(await (await call("/", "GET", undefined, "", { ...html, ...EN })).res.text(), /<html lang="en">/);
  assert.match(await (await call("/courses/x", "GET", undefined, "__Host-kb_lang=fi", { ...html, ...EN })).res.text(), /<html lang="fi">/);
  assert.match(await (await call("/", "GET", undefined, "", html)).res.text(), /<html lang="fi">/);
  assert.deepEqual((await call("/api/site", "GET", undefined, "", EN)).data, { name: "Kurssit", lang: "en", langs: ["fi", "en"], logo_url: null });
  assert.equal((await call("/api/site", "GET", undefined, "__Host-kb_lang=en")).data.lang, "en");
  assert.equal((await call("/api/site")).data.lang, "fi");

  // The teachers' pages: the teacher's saved language (made on a Finnish page), or the switch's choice.
  const ope = await ctx.teacher();
  const fi = await (await call("/admin/courses", "GET", undefined, ope, html)).res.text();
  assert.match(fi, /<html lang="fi"/);
  assert.match(fi, /Uusi kurssi/);
  const en = await (await call("/admin/courses", "GET", undefined, `${ope}; __Host-kb_lang=en`, html)).res.text();
  assert.match(en, /<html lang="en"/);
  assert.match(en, /New course/);
  assert.doesNotMatch(en, /Uusi kurssi/);
  const course = await call("/api/teacher/courses", "POST", { slug: "leivonta", title: "Leivonta", published: true }, ope);
  const id = course.data.course.id as number;
  await call(`/api/teacher/courses/${id}/lessons`, "POST", { title: "Esittely" }, ope);
  const lessonsEn = await (await call(`/admin/courses/${id}/lessons`, "GET", undefined, `${ope}; __Host-kb_lang=en`, html)).res.text();
  assert.match(lessonsEn, /Add a lesson/);

  // The certificate page (not earned yet) and the admin home's place, in either language.
  const certEn = await (await call("/courses/leivonta/certificate", "GET", undefined, `${ope}; __Host-kb_lang=en`, html)).res.text();
  assert.match(certEn, /The certificate is not ready yet/);
  const certFi = await (await call("/courses/leivonta/certificate", "GET", undefined, ope, html)).res.text();
  assert.match(certFi, /<html lang="fi"/);
  assert.match(certFi, /Todistus ei ole vielä valmis/);
  const homeEn = await (await call("/admin", "GET", undefined, `${ope}; __Host-kb_lang=en`, html)).res.text();
  assert.match(homeEn, /Courses, lessons/);
  app.close();
});

test("languages: an invite goes in the student's saved language, else the default", async () => {
  const ctx = await setup();
  const { call, mail, app } = ctx;
  const ope = await ctx.teacher();
  const course = await call("/api/teacher/courses", "POST", { slug: "kutsu", title: "Kutsukurssi", published: true, sku: null }, ope);
  const id = course.data.course.id as number;

  // Eva made her account on an English page: her saved language is English.
  assert.equal((await call("/auth/sign-in/magic-link", "POST", { email: "eva@example.com", callbackURL: "/" }, "", { "accept-language": "en" })).res.status, 200);
  const url = new URL(ctx.linkIn(mail.at(-1)!));
  assert.equal((await call(url.pathname + url.search, "GET", undefined, "", { "accept-language": "en" })).res.status, 302);

  // The (Finnish) teacher invites her and an address with no account.
  for (const email of ["eva@example.com", "uusi@example.fi"]) {
    const res = await call(`/api/teacher/courses/${id}/enrollments`, "POST", { email, notify: true }, ope);
    assert.equal(res.res.status, 201, JSON.stringify(res.data));
  }
  assert.equal(mail.find((m) => m.to === "eva@example.com" && /course/.test(m.subject))?.subject, "You have been added to a course: Kutsukurssi");
  assert.equal(mail.find((m) => m.to === "uusi@example.fi")?.subject, "Sinut on lisätty kurssille: Kutsukurssi");
  app.close();
});

// ---------- Visibility and gates ----------

test("anonymous visitors see published courses and free-preview lessons only", async () => {
  const ctx = await setup();
  const { call, app, teacher } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  await call("/api/teacher/courses", "POST", { slug: "luonnos", title: "Luonnos" }, ope);

  const list = await call("/api/courses");
  assert.deepEqual(list.data.courses.map((c: any) => c.slug), ["leivonta"]);
  assert.equal(list.data.courses[0].access, false);
  assert.equal(list.data.courses[0].reason, "sign_in");
  assert.equal(list.data.courses[0].lesson_count, 2);
  assert.equal(list.data.courses[0].completed_count, 0);
  assert.equal((await call("/api/courses/luonnos")).res.status, 404);
  // The teacher sees the draft too.
  const teacherList = await call("/api/courses", "GET", undefined, ope);
  assert.deepEqual(teacherList.data.courses.map((c: any) => c.slug).sort(), ["leivonta", "luonnos"]);
  assert.equal((await call("/api/courses/luonnos", "GET", undefined, ope)).res.status, 200);

  const course = await call("/api/courses/leivonta");
  assert.deepEqual(
    course.data.lessons.map((l: any) => [l.title, l.locked, l.reason, l.free_preview]),
    [
      ["Esittely", false, null, true],
      ["Taikina", true, "sign_in", false],
    ],
  );
  assert.ok(!("body" in course.data.lessons[0]), "the list has no bodies");
  const preview = await call(`/api/lessons/${ids.preview}`);
  assert.equal(preview.res.status, 200);
  assert.equal(preview.data.lesson.body, "Tervetuloa");
  const paid = await call(`/api/lessons/${ids.paid}`);
  assert.equal(paid.res.status, 401);
  assert.equal(paid.data.reason, "sign_in");
  assert.ok(!("lesson" in paid.data));
  app.close();
});

test("a signed-in student who has not bought the course is locked out with reason not_enrolled; an open course needs only sign-in", async () => {
  const ctx = await setup();
  const { call, app, teacher, signIn } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const bert = await signIn("bert@example.fi");

  const course = await call("/api/courses/leivonta", "GET", undefined, bert);
  assert.equal(course.data.course.access, false);
  assert.equal(course.data.course.reason, "not_enrolled");
  assert.equal(course.data.lessons[1].reason, "not_enrolled");
  const lesson = await call(`/api/lessons/${ids.paid}`, "GET", undefined, bert);
  assert.equal(lesson.res.status, 403);
  assert.deepEqual(lesson.data, { error: "Lesson is locked", reason: "not_enrolled" });
  assert.equal((await call(`/api/lessons/${ids.paid}/complete`, "POST", undefined, bert)).res.status, 403);

  // sku null: open to every signed-in user.
  await call(`/api/teacher/courses/${ids.id}`, "PATCH", { sku: null }, ope);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, bert)).res.status, 200);
  assert.equal((await call(`/api/lessons/${ids.paid}`)).data.reason, "sign_in");
  app.close();
});

test("sequential courses unlock lesson by lesson", async () => {
  const ctx = await setup();
  const { call, app, teacher, signIn } = ctx;
  const ope = await teacher();
  const course = await call("/api/teacher/courses", "POST", { slug: "sarja", title: "Sarja", published: true, sequential: true }, ope);
  const id = course.data.course.id;
  const lessons: number[] = [];
  for (const title of ["Yksi", "Kaksi", "Kolme"]) {
    lessons.push((await call(`/api/teacher/courses/${id}/lessons`, "POST", { title }, ope)).data.lesson.id);
  }
  const s = await signIn("s@example.fi");
  const reasons = async () => (await call("/api/courses/sarja", "GET", undefined, s)).data.lessons.map((l: any) => l.reason);
  assert.deepEqual(await reasons(), [null, "previous_lesson", "previous_lesson"]);
  assert.equal((await call(`/api/lessons/${lessons[1]}`, "GET", undefined, s)).data.reason, "previous_lesson");
  assert.equal((await call(`/api/lessons/${lessons[1]}/complete`, "POST", undefined, s)).res.status, 403);

  assert.deepEqual((await call(`/api/lessons/${lessons[0]}/complete`, "POST", undefined, s)).data, { completed: true });
  assert.deepEqual(await reasons(), [null, null, "previous_lesson"]);
  await call(`/api/lessons/${lessons[1]}/complete`, "POST", undefined, s);
  assert.deepEqual(await reasons(), [null, null, null]);
  const list = await call("/api/courses", "GET", undefined, s);
  assert.equal(list.data.courses[0].completed_count, 2);

  // Undoing the first lesson locks the later ones again.
  assert.deepEqual((await call(`/api/lessons/${lessons[0]}/complete`, "DELETE", undefined, s)).data, { completed: false });
  assert.deepEqual(await reasons(), [null, "previous_lesson", "previous_lesson"]);
  // Teachers are never gated.
  assert.deepEqual((await call("/api/courses/sarja", "GET", undefined, ope)).data.lessons.map((l: any) => l.locked), [false, false, false]);
  app.close();
});

// ---------- Commerce sync ----------

test("a paid order enrols the buyer once, emails once, and a second sync changes nothing", async () => {
  const ctx = await setup();
  const { call, app, teacher, signIn, stub, mail } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  stub.orders.push(paidOrder("o-1", "Ostaja@Example.fi"), paidOrder("o-other", "x@example.fi", "OTHER-SKU"));

  const before = mail.length;
  const first = await app.syncOrders();
  assert.equal(first.ok, true);
  assert.equal(first.enrolled, 1);
  assert.equal(first.emailed, 1);
  assert.deepEqual(stub.requests.slice(0, 4), [
    "/v1/orders?status=paid",
    "/v1/orders?status=shipped&awaiting_payment=false",
    "/v1/orders?status=refunded",
    "/v1/orders?status=cancelled",
  ]);
  assert.equal(mail.length, before + 1);
  const ready = mail.at(-1)!;
  assert.equal(ready.to, "ostaja@example.fi");
  assert.match(ready.text, new RegExp(`^${BASE}/courses/leivonta$`, "m"));
  assert.doesNotMatch(ready.text + ready.subject, /[!\u2013\u2014]/);

  const again = await app.syncOrders();
  assert.deepEqual({ ...again, orders: 0 }, { ok: true, orders: 0, enrolled: 0, restored: 0, revoked: 0, emailed: 0 });
  assert.equal(mail.length, before + 1);
  const rows = app.db.prepare("SELECT email, source, order_id, revoked_at FROM enrollments").all();
  assert.deepEqual(JSON.parse(JSON.stringify(rows)), [{ email: "ostaja@example.fi", source: "order", order_id: "o-1", revoked_at: null }]);

  // The buyer signs in with the same address and has access.
  const buyer = await signIn("ostaja@example.fi");
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, buyer)).res.status, 200);
  assert.equal((await call("/api/courses", "GET", undefined, buyer)).data.courses[0].access, true);
  app.close();
});

test("a refunded or cancelled order revokes what it granted; a teacher's revoke survives later syncs", async () => {
  const ctx = await setup();
  const { call, app, teacher, signIn, stub } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const order = paidOrder("o-1", "r@example.fi");
  stub.orders.push(order);
  await app.syncOrders();
  const r = await signIn("r@example.fi");
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, r)).res.status, 200);

  order.status = "refunded";
  const refunded = await app.syncOrders();
  assert.equal(refunded.revoked, 1);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, r)).data.reason, "not_enrolled");
  assert.equal((await app.syncOrders()).revoked, 0);

  // A second, paid order of the same person restores access; a cancelled
  // first order does not take it away again.
  const second = paidOrder("o-2", "r@example.fi");
  stub.orders.push(second);
  assert.equal((await app.syncOrders()).restored, 1);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, r)).res.status, 200);

  // The teacher revokes by hand: the still-paid order is not re-applied.
  const list = await call(`/api/teacher/courses/${ids.id}/enrollments`, "GET", undefined, ope);
  const enrollmentId = list.data.enrollments[0].id;
  await call(`/api/teacher/enrollments/${enrollmentId}/revoke`, "POST", undefined, ope);
  await app.syncOrders();
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, r)).data.reason, "not_enrolled");

  // Cancelled orders revoke too.
  await call(`/api/teacher/enrollments/${enrollmentId}/restore`, "POST", undefined, ope);
  second.status = "cancelled";
  assert.equal((await app.syncOrders()).revoked, 1);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, r)).data.reason, "not_enrolled");
  app.close();
});

test("a refund of one of two paid orders keeps the access", async () => {
  const ctx = await setup();
  const { app, teacher, stub } = ctx;
  await seedCourse(ctx, await teacher());
  const a = paidOrder("o-a", "two@example.fi");
  stub.orders.push(a, paidOrder("o-b", "two@example.fi"));
  await app.syncOrders();
  a.status = "refunded";
  const result = await app.syncOrders();
  assert.equal(result.revoked, 0);
  const row = app.db.prepare("SELECT order_id, revoked_at FROM enrollments").get() as { order_id: string; revoked_at: null };
  assert.equal(row.revoked_at, null);
  assert.equal(row.order_id, "o-b");
  app.close();
});

test("orders awaiting payment grant nothing; a shipped order counts once it is paid", async () => {
  const ctx = await setup();
  const { app, teacher, stub, mail } = ctx;
  await seedCourse(ctx, await teacher());
  const pending: StubOrder = { ...paidOrder("o-p", "p@example.fi"), status: "pending_payment", payment_mode: "manual", paid_at: null };
  const shippedUnpaid: StubOrder = { ...paidOrder("o-s", "s@example.fi"), status: "shipped", payment_mode: "manual", paid_at: null };
  stub.orders.push(pending, shippedUnpaid);
  const before = mail.length;
  const result = await app.syncOrders();
  assert.equal(result.enrolled, 0);
  assert.equal(mail.length, before);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM enrollments").get() as { n: number }).n, 0);

  // The bank transfer arrives after shipping: paid_at is set, status stays shipped.
  shippedUnpaid.paid_at = "2026-12-02T09:00:00Z";
  const paid = await app.syncOrders();
  assert.equal(paid.enrolled, 1);
  assert.equal(mail.at(-1)!.to, "s@example.fi");
  app.close();
});

test("the course-ready email waits until the course is published", async () => {
  const ctx = await setup();
  const { app, call, teacher, stub, mail } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope, { published: false });
  stub.orders.push(paidOrder("o-1", "early@example.fi"));
  const before = mail.length;
  assert.equal((await app.syncOrders()).enrolled, 1);
  assert.equal(mail.length, before);
  await call(`/api/teacher/courses/${ids.id}`, "PATCH", { published: true }, ope);
  assert.equal((await app.syncOrders()).emailed, 1);
  assert.equal((await app.syncOrders()).emailed, 0);
  assert.equal(mail.length, before + 1);
  app.close();
});

test("a failed sync logs and does not crash", async (t) => {
  const ctx = await setup();
  const { app, stub } = ctx;
  const errors = t.mock.method(console, "error", () => {});
  stub.fail(500);
  const r1 = await app.syncOrders();
  assert.equal(r1.ok, false);
  assert.match(r1.error!, /answered 500/);
  stub.fail("network");
  const r2 = await app.syncOrders();
  assert.equal(r2.ok, false);
  assert.match(r2.error!, /fetch failed/);
  assert.equal(errors.mock.callCount(), 2);
  stub.fail(null);
  assert.equal((await app.syncOrders()).ok, true);
  app.close();
});

test("the webhook needs a valid signature and an order event triggers the sync", async () => {
  const ctx = await setup();
  const { app, hook, teacher, stub } = ctx;
  await seedCourse(ctx, await teacher());
  stub.orders.push(paidOrder("o-1", "hook@example.fi"));
  const body = JSON.stringify({ id: "1", type: "order.paid", payload: { order_id: "o-1" }, created_at: "2026-12-02T10:00:00Z" });

  assert.equal((await hook(body)).res.status, 401);
  assert.equal((await hook(body, sign(body, "wrong"))).res.status, 401);
  assert.equal((await hook(body + " ", sign(body))).res.status, 401);
  assert.equal(stub.requests.length, 0);

  const ok = await hook(body, sign(body));
  assert.equal(ok.res.status, 200);
  assert.deepEqual(ok.data, { ok: true, synced: true });
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM enrollments").get() as { n: number }).n, 1);

  const other = JSON.stringify({ id: "2", type: "product.out_of_stock", payload: {} });
  const ignored = await hook(other, sign(other));
  assert.deepEqual(ignored.data, { ok: true, synced: false });
  assert.equal(stub.requests.length, 4);
  app.close();
});

test("without the commerce variables there is no hook and no sync", async () => {
  const ctx = await setup({ env: { KAMULMS_COMMERCE_API_URL: COMMERCE, KB_SECRET_KAMULMS_COMMERCE_TOKEN: TOKEN } });
  const body = JSON.stringify({ type: "order.paid" });
  assert.equal((await ctx.hook(body, sign(body))).res.status, 404);
  const result = await ctx.app.syncOrders();
  assert.equal(result.ok, false);
  assert.equal(ctx.stub.requests.length, 0);
  ctx.app.close();
});

test("the commerce token and webhook secret are secrets (env KB_SECRET_<NAME>)", async () => {
  const ctx = await setup({
    env: { KAMULMS_COMMERCE_API_URL: COMMERCE, KB_SECRET_KAMULMS_COMMERCE_TOKEN: TOKEN, KB_SECRET_KAMULMS_COMMERCE_WEBHOOK_SECRET: "whsec_secret" },
  });
  const body = JSON.stringify({ type: "order.paid" });
  assert.equal((await ctx.hook(body, sign(body))).res.status, 401);
  const hooked = await ctx.hook(body, sign(body, "whsec_secret"));
  assert.equal(hooked.res.status, 200);
  assert.deepEqual(hooked.data, { ok: true, synced: true });
  // The stub asserts the bearer token is TOKEN on every request.
  assert.equal(ctx.stub.requests.length, 4);
  ctx.app.close();
});

test("plain env variables named like the commerce secrets are not read", async () => {
  const ctx = await setup({ env: { KAMULMS_COMMERCE_API_URL: COMMERCE, KAMULMS_COMMERCE_TOKEN: TOKEN, KAMULMS_COMMERCE_WEBHOOK_SECRET: SECRET } });
  const body = JSON.stringify({ type: "order.paid" });
  assert.equal((await ctx.hook(body, sign(body))).res.status, 404);
  assert.equal((await ctx.app.syncOrders()).ok, false);
  assert.equal(ctx.stub.requests.length, 0);
  ctx.app.close();
});

// ---------- Videos ----------

test("a video URL is handed out only after the gate, and replaced or deleted videos are removed from storage", async () => {
  const ctx = await setup();
  const { app, call, teacher, signIn, stub } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const put = async (lessonId: number) => {
    const up = await call(`/api/teacher/lessons/${lessonId}/video-upload`, "POST", { content_type: "video/mp4" }, ope);
    assert.equal(up.res.status, 200, JSON.stringify(up.data));
    assert.match(up.data.key, new RegExp(`^videos/${ids.id}/${lessonId}/[0-9a-f]{16}\\.mp4$`));
    const url = new URL(up.data.upload_url);
    const res = await app.fetch(
      new Request(url, { method: "PUT", headers: { host: HOST, "content-type": "video/mp4" }, body: "fake video bytes" }),
    );
    assert.equal(res.status, 200);
    const attach = await call(`/api/teacher/lessons/${lessonId}/video`, "PUT", { key: up.data.key }, ope);
    assert.equal(attach.res.status, 200);
    assert.equal(attach.data.lesson.has_video, true);
    return up.data.key as string;
  };
  const exists = async (key: string) => {
    const url = new URL(await app.storage.downloadUrl(key));
    return (await app.fetch(new Request(url, { headers: { host: HOST } }))).status === 200;
  };

  const first = await put(ids.paid);
  // Anonymous and not-enrolled: no URL.
  const anon = await call(`/api/lessons/${ids.paid}/video`);
  assert.equal(anon.res.status, 401);
  assert.ok(!("url" in anon.data));
  const student = await signIn("v@example.fi");
  assert.equal((await call(`/api/lessons/${ids.paid}/video`, "GET", undefined, student)).res.status, 403);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, student)).data.reason, "not_enrolled");
  // The lesson list says a video exists without exposing it.
  const listed = (await call("/api/courses/leivonta", "GET", undefined, student)).data.lessons[1];
  assert.equal(listed.has_video, true);
  assert.ok(!("video_key" in listed));

  stub.orders.push(paidOrder("o-v", "v@example.fi"));
  await app.syncOrders();
  const video = await call(`/api/lessons/${ids.paid}/video`, "GET", undefined, student);
  assert.equal(video.res.status, 200);
  // A13: 15 minutes, so a copied link soon dies (also after a revoke or a refund).
  assert.equal(video.data.expires_in, 15 * 60);
  const got = await app.fetch(new Request(video.data.url, { headers: { host: HOST } }));
  assert.equal(await got.text(), "fake video bytes");
  // No video on the preview lesson.
  assert.equal((await call(`/api/lessons/${ids.preview}/video`, "GET", undefined, student)).res.status, 404);

  // Replacing deletes the old object.
  const second = await put(ids.paid);
  assert.equal(await exists(first), false);
  assert.equal(await exists(second), true);
  // A key from another lesson, or a made-up one, is refused.
  const other = await call(`/api/teacher/lessons/${ids.preview}/video-upload`, "POST", { content_type: "video/webm" }, ope);
  assert.match(other.data.key, /\.webm$/);
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}/video`, "PUT", { key: other.data.key }, ope)).res.status, 400);
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}/video`, "PUT", { key: "../app.db" }, ope)).res.status, 400);
  assert.equal(
    (await call(`/api/teacher/lessons/${ids.paid}/video-upload`, "POST", { content_type: "text/html" }, ope)).res.status,
    400,
  );

  // Deleting the lesson deletes its video.
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}`, "DELETE", undefined, ope)).res.status, 200);
  assert.equal(await exists(second), false);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, ope)).res.status, 404);
  app.close();
});

test("an embedded YouTube or Vimeo video: stored as provider and id, shown on a player page behind the lesson's gate", async () => {
  const ctx = await setup();
  const { app, call, teacher, signIn, stub } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const html = { accept: "text/html" };

  // Anything but a YouTube or Vimeo link is refused, and nothing is stored.
  for (const url of ["https://example.com/v.mp4", "<iframe src=\"https://evil.example/embed/x\"></iframe>", 42]) {
    const r = await call(`/api/teacher/lessons/${ids.paid}/embed`, "PUT", { url }, ope);
    assert.equal(r.res.status, 400);
    assert.equal(r.data.error, "url must be a YouTube or Vimeo video link");
  }
  const set = await call(`/api/teacher/lessons/${ids.paid}/embed`, "PUT", { url: "https://youtu.be/dQw4w9WgXcQ?si=abc" }, ope);
  assert.equal(set.res.status, 200, JSON.stringify(set.data));
  assert.deepEqual(set.data.lesson.embed, { provider: "youtube", id: "dQw4w9WgXcQ", hash: null });
  assert.equal(set.data.lesson.has_video, true);
  assert.equal(set.data.lesson.video_key, null);
  const row = app.db.prepare("SELECT embed_provider, embed_id, embed_hash, video_key FROM lessons WHERE id = ?").get(ids.paid) as Record<string, unknown>;
  assert.deepEqual({ ...row }, { embed_provider: "youtube", embed_id: "dQw4w9WgXcQ", embed_hash: null, video_key: null });

  // Locked: the list says there is a video, nothing tells which; the player page has no frame and no id.
  const student = await signIn("e@example.fi");
  for (const cookie of ["", student]) {
    const listed = (await call("/api/courses/leivonta", "GET", undefined, cookie)).data.lessons[1];
    assert.equal(listed.has_video, true);
    assert.ok(!("embed" in listed));
    const lesson = await call(`/api/lessons/${ids.paid}`, "GET", undefined, cookie);
    assert.equal(lesson.res.status, cookie ? 403 : 401);
    assert.ok(!JSON.stringify(lesson.data).includes("dQw4w9WgXcQ"));
    const player = await call(`/lessons/${ids.paid}/player`, "GET", undefined, cookie, html);
    assert.equal(player.res.status, cookie ? 403 : 401);
    const body = await player.res.text();
    assert.ok(!body.includes("dQw4w9WgXcQ") && !body.includes("<iframe"), body);
    assert.doesNotMatch(player.res.headers.get("content-security-policy")!, /frame-src/);
  }
  assert.equal((await call("/lessons/99999/player", "GET", undefined, student, html)).res.status, 404);
  // A lesson without an embed has no player either.
  assert.equal((await call(`/lessons/${ids.preview}/player`, "GET", undefined, student, html)).res.status, 404);

  // With access: the lesson carries the embed, the player page frames youtube-nocookie and allows only that origin.
  stub.orders.push(paidOrder("o-e", "e@example.fi"));
  await app.syncOrders();
  const open = await call(`/api/lessons/${ids.paid}`, "GET", undefined, student);
  assert.deepEqual(open.data.lesson.embed, { provider: "youtube", id: "dQw4w9WgXcQ", hash: null });
  assert.equal(open.data.lesson.has_video, true);
  const video = await call(`/api/lessons/${ids.paid}/video`, "GET", undefined, student);
  assert.equal(video.res.status, 404);
  const player = await call(`/lessons/${ids.paid}/player`, "GET", undefined, student, html);
  assert.equal(player.res.status, 200);
  assert.equal(
    player.res.headers.get("content-security-policy"),
    "default-src 'none'; style-src 'self'; frame-src https://www.youtube-nocookie.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self'",
  );
  assert.equal(player.res.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
  assert.equal(player.res.headers.get("cache-control"), "no-store");
  const frame = await player.res.text();
  assert.match(frame, /<iframe src="https:\/\/www\.youtube-nocookie\.com\/embed\/dQw4w9WgXcQ\?rel=0" title="Taikina"/);
  assert.ok(!/<script| style=/.test(frame));
  // The students' shell itself stays without any third-party frame.
  const shell = await call(`/courses/leivonta/lessons/${ids.paid}`, "GET", undefined, student, html);
  assert.doesNotMatch(shell.res.headers.get("content-security-policy")!, /frame-src|youtube|vimeo/);

  // An unlisted Vimeo video keeps its hash; the player is Vimeo's with Do Not Track.
  await call(`/api/teacher/lessons/${ids.paid}/embed`, "PUT", { url: "https://vimeo.com/76979871/8f2a9c1d3e" }, ope);
  const vimeo = await call(`/lessons/${ids.paid}/player`, "GET", undefined, student, html);
  assert.match(vimeo.res.headers.get("content-security-policy")!, /; frame-src https:\/\/player\.vimeo\.com; /);
  assert.match(await vimeo.res.text(), /src="https:\/\/player\.vimeo\.com\/video\/76979871\?dnt=1&amp;h=8f2a9c1d3e"/);

  // An uploaded file replaces the embed; an embed replaces (and deletes) an uploaded file.
  const up = await call(`/api/teacher/lessons/${ids.paid}/video-upload`, "POST", { content_type: "video/mp4" }, ope);
  await app.fetch(new Request(up.data.upload_url, { method: "PUT", headers: { host: HOST, "content-type": "video/mp4" }, body: "bytes" }));
  const attached = await call(`/api/teacher/lessons/${ids.paid}/video`, "PUT", { key: up.data.key }, ope);
  assert.equal(attached.data.lesson.embed, null);
  assert.equal(attached.data.lesson.has_video, true);
  await call(`/api/teacher/lessons/${ids.paid}/embed`, "PUT", { url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }, ope);
  const gone = await app.fetch(new Request(await app.storage.downloadUrl(up.data.key), { headers: { host: HOST } }));
  assert.equal(gone.status, 404);
  // Removing the video removes the embed too.
  const removed = await call(`/api/teacher/lessons/${ids.paid}/video`, "DELETE", undefined, ope);
  assert.equal(removed.data.lesson.has_video, false);
  assert.equal(removed.data.lesson.embed, null);

  // The admin form: a good link is saved, a bad one is told in the teacher's words.
  const lessonPath = `/admin/courses/${ids.id}/lessons/${ids.paid}`;
  const badPost = await form(ctx, `${lessonPath}/embed`, { url: "https://example.com/x" }, ope);
  assert.equal(badPost.headers.get("location"), `${lessonPath}?error=embed`);
  assert.match(await (await page(ctx, `${lessonPath}?error=embed`, ope)).text(), /Linkki ei kelpaa/);
  const goodPost = await form(ctx, `${lessonPath}/embed`, { url: '<iframe src="https://player.vimeo.com/video/76979871?h=8f2a9c1d3e"></iframe>' }, ope);
  assert.equal(goodPost.headers.get("location"), `${lessonPath}?done=embedSaved`);
  const admin = await (await page(ctx, lessonPath, ope)).text();
  assert.match(admin, /Video tulee palvelusta Vimeo/);
  assert.match(admin, new RegExp(`<iframe src="/lessons/${ids.paid}/player"`));
  assert.match(admin, /href="https:\/\/vimeo\.com\/76979871\/8f2a9c1d3e"/);
  assert.ok(!/ style=|<script>/.test(admin));
  app.close();
});

test("lesson files: the teacher uploads within the limits, students with access get short-lived links, files go with the lesson and the course", async () => {
  const ctx = await setup({ files: { maxBytes: 64, perLesson: 3 } });
  const { app, call, teacher, signIn, stub } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const putBytes = (url: string, type: string, body: string) =>
    app.fetch(new Request(url, { method: "PUT", headers: { host: HOST, "content-type": type, "content-length": String(Buffer.byteLength(body)) }, body }));
  /** The three steps, as the admin page's script does them. */
  const upload = async (lessonId: number, name: string, type: string, body: string) => {
    const start = await call(`/api/teacher/lessons/${lessonId}/file-upload`, "POST", { name, content_type: type, size: Buffer.byteLength(body) }, ope);
    assert.equal(start.res.status, 201, JSON.stringify(start.data));
    assert.equal((await putBytes(start.data.upload_url, type, body)).status, 200);
    const ready = await call(`/api/teacher/lesson-files/${start.data.file.id}/ready`, "POST", undefined, ope);
    assert.equal(ready.res.status, 200);
    return start.data.file.id as number;
  };

  const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  const template = await upload(ids.paid, "Hinnoittelupohja ä.docx", docx, "PK fake docx");
  const pdf = await upload(ids.paid, "Ohje.pdf", "application/pdf", "%PDF-1.4 fake");
  const key = (id: number) => (app.db.prepare("SELECT key FROM lesson_files WHERE id = ?").get(id) as { key: string }).key;
  assert.match(key(template), new RegExp(`^files/${ids.id}/${ids.paid}/[0-9a-f]{16}/Hinnoittelupohja-a\\.docx$`));

  // Limits: the size (also signed into the URL), the count (a pending upload counts), the type's form.
  const tooBig = await call(`/api/teacher/lessons/${ids.paid}/file-upload`, "POST", { name: "iso.pdf", content_type: "application/pdf", size: 65 }, ope);
  assert.equal(tooBig.res.status, 400);
  assert.match(tooBig.data.error, /at most 64/);
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}/file-upload`, "POST", { name: "x", content_type: "not a type", size: 1 }, ope)).res.status, 400);
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}/file-upload`, "POST", { name: "", size: 1 }, ope)).res.status, 400);
  const third = await call(`/api/teacher/lessons/${ids.paid}/file-upload`, "POST", { name: "kolmas.txt", size: 5 }, ope);
  assert.equal(third.res.status, 201);
  assert.equal(third.data.content_type, "application/octet-stream");
  // The URL takes exactly the size it was given.
  assert.equal((await putBytes(third.data.upload_url, "application/octet-stream", "much longer than five")).status, 413);
  const full = await call(`/api/teacher/lessons/${ids.paid}/file-upload`, "POST", { name: "neljas.txt", size: 1 }, ope);
  assert.equal(full.res.status, 400);
  assert.match(full.data.error, /at most 3 files/);
  // Not ready yet: nobody sees it. Deleting it makes room again.
  assert.equal((await call(`/api/teacher/courses/${ids.id}/lessons`, "GET", undefined, ope)).data.lessons[1].files.length, 2);
  assert.equal((await call(`/api/teacher/lesson-files/${third.data.file.id}`, "DELETE", undefined, ope)).res.status, 200);
  // A student cannot start, finish or delete one.
  const student = await signIn("f@example.fi");
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}/file-upload`, "POST", { name: "x.txt", size: 1 }, student)).res.status, 403);
  assert.equal((await call(`/api/teacher/lesson-files/${pdf}`, "DELETE", undefined, student)).res.status, 403);

  // Locked: no list, no link.
  for (const cookie of ["", student]) {
    const lesson = await call(`/api/lessons/${ids.paid}`, "GET", undefined, cookie);
    assert.ok(!("files" in lesson.data));
    assert.equal((await call(`/api/lessons/${ids.paid}/files/${pdf}`, "GET", undefined, cookie)).res.status, cookie ? 403 : 401);
  }
  // With access: the list, and a redirect to a five-minute link; a file of another lesson is not reachable through this one.
  stub.orders.push(paidOrder("o-f", "f@example.fi"));
  await app.syncOrders();
  const lesson = (await call(`/api/lessons/${ids.paid}`, "GET", undefined, student)).data.lesson;
  assert.deepEqual(
    lesson.files.map((f: Record<string, unknown>) => [f.name, f.content_type, f.size]),
    [["Hinnoittelupohja ä.docx", docx, 12], ["Ohje.pdf", "application/pdf", 13]],
  );
  const link = await call(`/api/lessons/${ids.paid}/files/${template}`, "GET", undefined, student);
  assert.equal(link.res.status, 302);
  const signed = new URL(link.res.headers.get("location")!);
  assert.ok(Math.abs(Number(signed.searchParams.get("exp")) - (Date.now() / 1000 + 300)) < 5, "five minutes");
  const got = await app.fetch(new Request(signed, { headers: { host: HOST } }));
  assert.equal(await got.text(), "PK fake docx");
  // The library's download rules: not media, so an attachment under the key's name.
  assert.equal(got.headers.get("content-type"), "application/octet-stream");
  assert.equal(got.headers.get("content-disposition"), 'attachment; filename="Hinnoittelupohja-a.docx"');
  assert.equal((await call(`/api/lessons/${ids.preview}/files/${template}`, "GET", undefined, student)).res.status, 404);

  // The admin page lists them; deleting a file deletes its stored object.
  const adminPath = `/admin/courses/${ids.id}/lessons/${ids.paid}`;
  const admin = await (await page(ctx, adminPath, ope)).text();
  assert.match(admin, /Hinnoittelupohja ä\.docx/);
  assert.match(admin, /data-lms-files="\d+"[^>]* data-max-bytes="64" data-room="1"/);
  const pdfKey = key(pdf);
  const del = await form(ctx, `${adminPath}/files/${pdf}/delete`, {}, ope);
  assert.equal(del.headers.get("location"), `${adminPath}?done=fileRemoved`);
  const exists = async (k: string) => (await app.fetch(new Request(await app.storage.downloadUrl(k), { headers: { host: HOST } }))).status === 200;
  assert.equal(await exists(pdfKey), false);

  // Deleting the lesson deletes its files; so does deleting a course.
  const templateKey = key(template);
  assert.equal((await call(`/api/teacher/lessons/${ids.paid}`, "DELETE", undefined, ope)).res.status, 200);
  assert.equal(await exists(templateKey), false);
  const kept = await upload(ids.preview, "pohja.txt", "text/plain", "hei");
  const keptKey = key(kept);
  assert.equal((await call(`/api/teacher/courses/${ids.id}`, "DELETE", undefined, ope)).res.status, 200);
  assert.equal(await exists(keptKey), false);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM lesson_files").get() as { n: number }).n, 0);
  app.close();
});

test("lesson files: a key's file name from the teacher's", () => {
  assert.equal(fileKeyName("Hinnoittelupohja ä.docx"), "Hinnoittelupohja-a.docx");
  assert.equal(fileKeyName("../../etc/passwd"), "etc-passwd");
  assert.equal(fileKeyName(".hidden"), "file.hidden");
  assert.equal(fileKeyName("ÄÖÅ"), "AOA");
  assert.equal(fileKeyName("日本語.pdf"), "file.pdf");
  assert.equal(fileKeyName(`${"a".repeat(300)}.xlsx`), `${"a".repeat(95)}.xlsx`);
  assert.equal(fileKeyName("tiedosto"), "tiedosto");
});

test("a course for sale carries where to buy it: https only, only with a SKU, shown to those without access", async () => {
  const ctx = await setup();
  const { app, call, teacher, signIn, stub } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope, { buy_url: "https://kauppa.example.fi/tuote/leivonta" });
  const course = (await call(`/api/courses/leivonta`)).data.course;
  assert.equal(course.buy_url, "https://kauppa.example.fi/tuote/leivonta");
  assert.equal(course.reason, "sign_in");
  // The lesson titles stay listed; only the free preview opens.
  const listed = (await call("/api/courses/leivonta")).data.lessons;
  assert.deepEqual(listed.map((l: { title: string; locked: boolean }) => [l.title, l.locked]), [["Esittely", false], ["Taikina", true]]);
  assert.equal((await call("/api/courses")).data.courses[0].buy_url, "https://kauppa.example.fi/tuote/leivonta");

  for (const buy_url of ["http://kauppa.example.fi/x", "javascript:alert(1)", "https://user:pw@kauppa.example.fi/", "kauppa.example.fi", "https://localhost/x", 7, `https://kauppa.example.fi/${"x".repeat(2000)}`]) {
    const r = await call(`/api/teacher/courses/${ids.id}`, "PATCH", { buy_url }, ope);
    assert.equal(r.res.status, 400, String(buy_url));
    assert.match(r.data.error, /^buy_url must be/);
  }
  // Only a course with a SKU is bought: without one it is refused, and clearing the SKU clears it.
  const open = await call("/api/teacher/courses", "POST", { slug: "avoin", title: "Avoin", buy_url: "https://kauppa.example.fi/x" }, ope);
  assert.equal(open.res.status, 400);
  assert.match(open.data.error, /^buy_url needs a sku/);
  const cleared = await call(`/api/teacher/courses/${ids.id}`, "PATCH", { sku: null }, ope);
  assert.equal(cleared.data.course.buy_url, null);
  await call(`/api/teacher/courses/${ids.id}`, "PATCH", { sku: "COURSE-1", buy_url: "https://kauppa.example.fi/tuote/leivonta" }, ope);
  assert.equal((await call(`/api/teacher/courses/${ids.id}`, "PATCH", { buy_url: "" }, ope)).data.course.buy_url, null);

  // The admin form: saved with the SKU, a bad one is told in the teacher's words.
  const fields = { title: "Leivonta", slug: "leivonta", access: "enrolled", sku: "COURSE-1", published: "1" };
  assert.equal((await form(ctx, `/admin/courses/${ids.id}`, { ...fields, buy_url: "https://kauppa.example.fi/tuote/leivonta" }, ope)).status, 303);
  assert.equal((app.db.prepare("SELECT buy_url FROM courses WHERE id = ?").get(ids.id) as { buy_url: string }).buy_url, "https://kauppa.example.fi/tuote/leivonta");
  const badForm = await form(ctx, `/admin/courses/${ids.id}`, { ...fields, buy_url: "http://kauppa.example.fi" }, ope);
  assert.equal(badForm.status, 400);
  assert.match(await badForm.text(), /Ostosivun osoitteen pitää alkaa https:\/\//);
  const noSku = await form(ctx, `/admin/courses/${ids.id}`, { ...fields, sku: "", buy_url: "https://kauppa.example.fi/x" }, ope);
  assert.match(await noSku.text(), /Ostosivun osoite tarvitsee tuotekoodin/);
  assert.match(await (await page(ctx, `/admin/courses/${ids.id}`, ope)).text(), /name="buy_url"[^>]*value="https:\/\/kauppa\.example\.fi\/tuote\/leivonta"|value="https:\/\/kauppa\.example\.fi\/tuote\/leivonta"[^>]*name="buy_url"/);

  // A signed-in student without access sees it too; after buying, access as before.
  const student = await signIn("b@example.fi");
  const before = (await call("/api/courses/leivonta", "GET", undefined, student)).data.course;
  assert.deepEqual([before.reason, before.buy_url], ["not_enrolled", "https://kauppa.example.fi/tuote/leivonta"]);
  stub.orders.push(paidOrder("o-b", "b@example.fi"));
  await app.syncOrders();
  assert.equal((await call("/api/courses/leivonta", "GET", undefined, student)).data.course.access, true);
  app.close();
});

// ---------- Teacher API ----------

test("teacher routes refuse anonymous callers, students, and a superadmin's control plane session", async () => {
  const ctx = await setup();
  const { app, call, teacher, signIn, superadmin } = ctx;
  const ids = await seedCourse(ctx, await teacher());
  const student = await signIn("st@example.fi");
  // The superadmin (the same address as the teacher) acts in the app only through a user account with the role.
  const controlPlane = await superadmin();
  const routes: [string, string, unknown?][] = [
    ["POST", "/api/teacher/courses", { slug: "x", title: "X" }],
    ["PATCH", `/api/teacher/courses/${ids.id}`, { title: "X" }],
    ["DELETE", `/api/teacher/courses/${ids.id}`],
    ["GET", `/api/teacher/courses/${ids.id}/lessons`],
    ["POST", `/api/teacher/courses/${ids.id}/lessons`, { title: "X" }],
    ["PATCH", `/api/teacher/lessons/${ids.paid}`, { title: "X" }],
    ["DELETE", `/api/teacher/lessons/${ids.paid}`],
    ["PUT", `/api/teacher/courses/${ids.id}/lesson-order`, { lesson_ids: [ids.paid, ids.preview] }],
    ["POST", `/api/teacher/lessons/${ids.paid}/video-upload`, { content_type: "video/mp4" }],
    ["PUT", `/api/teacher/lessons/${ids.paid}/video`, { key: "x" }],
    ["DELETE", `/api/teacher/lessons/${ids.paid}/video`],
    ["GET", `/api/teacher/courses/${ids.id}/enrollments`],
    ["POST", `/api/teacher/courses/${ids.id}/enrollments`, { email: "a@example.fi" }],
    ["POST", "/api/teacher/enrollments/1/revoke"],
    ["POST", "/api/teacher/enrollments/1/restore"],
  ];
  for (const [method, path, body] of routes) {
    assert.equal((await call(path, method, body)).res.status, 401, `${method} ${path} anonymous`);
    assert.equal((await call(path, method, body, student)).res.status, 403, `${method} ${path} student`);
    assert.equal((await call(path, method, body, controlPlane)).res.status, 401, `${method} ${path} superadmin session`);
  }
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM lessons").get() as { n: number }).n, 2);
  app.close();
});

test("teachers enrol by hand, revoke and restore, and see each person's progress", async () => {
  const ctx = await setup();
  const { app, call, teacher, signIn } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const add = await call(`/api/teacher/courses/${ids.id}/enrollments`, "POST", { email: " Manu@Example.FI " }, ope);
  assert.equal(add.res.status, 201);
  assert.equal(add.data.enrollment.email, "manu@example.fi");
  assert.equal(add.data.enrollment.source, "manual");
  // Adding again is not a duplicate.
  assert.equal((await call(`/api/teacher/courses/${ids.id}/enrollments`, "POST", { email: "manu@example.fi" }, ope)).res.status, 200);

  const manu = await signIn("manu@example.fi");
  await call(`/api/lessons/${ids.preview}/complete`, "POST", undefined, manu);
  await call(`/api/lessons/${ids.paid}/complete`, "POST", undefined, manu);
  const list = await call(`/api/teacher/courses/${ids.id}/enrollments`, "GET", undefined, ope);
  assert.equal(list.data.lesson_count, 2);
  assert.equal(list.data.enrollments.length, 1);
  assert.equal(list.data.enrollments[0].completed_count, 2);
  assert.equal(typeof list.data.enrollments[0].user.id, "string");

  const id = add.data.enrollment.id;
  const revoked = await call(`/api/teacher/enrollments/${id}/revoke`, "POST", undefined, ope);
  assert.ok(revoked.data.enrollment.revoked_at);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, manu)).data.reason, "not_enrolled");
  const restored = await call(`/api/teacher/enrollments/${id}/restore`, "POST", undefined, ope);
  assert.equal(restored.data.enrollment.revoked_at, null);
  assert.equal((await call(`/api/lessons/${ids.paid}`, "GET", undefined, manu)).res.status, 200);
  assert.equal((await call("/api/teacher/enrollments/9999/revoke", "POST", undefined, ope)).res.status, 404);
  app.close();
});

test("teachers edit, reorder and delete lessons and courses", async () => {
  const ctx = await setup();
  const { app, call, teacher } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const third = (await call(`/api/teacher/courses/${ids.id}/lessons`, "POST", { title: "Kolmas" }, ope)).data.lesson.id;
  const order = await call(`/api/teacher/courses/${ids.id}/lesson-order`, "PUT", { lesson_ids: [third, ids.preview, ids.paid] }, ope);
  assert.deepEqual(order.data.lessons.map((l: any) => [l.id, l.position]), [
    [third, 1],
    [ids.preview, 2],
    [ids.paid, 3],
  ]);
  assert.equal((await call(`/api/teacher/courses/${ids.id}/lesson-order`, "PUT", { lesson_ids: [third, ids.preview] }, ope)).res.status, 400);
  assert.equal(
    (await call(`/api/teacher/courses/${ids.id}/lesson-order`, "PUT", { lesson_ids: [third, third, ids.paid] }, ope)).res.status,
    400,
  );

  const edited = await call(`/api/teacher/lessons/${ids.paid}`, "PATCH", { title: "Uusi", free_preview: true }, ope);
  assert.equal(edited.data.lesson.title, "Uusi");
  assert.equal(edited.data.lesson.body, "Jauhot ja vesi");
  assert.equal(edited.data.lesson.free_preview, true);

  await call(`/api/teacher/lessons/${ids.preview}`, "DELETE", undefined, ope);
  const after = await call(`/api/teacher/courses/${ids.id}/lessons`, "GET", undefined, ope);
  assert.deepEqual(after.data.lessons.map((l: any) => l.position), [1, 2]);

  const patched = await call(`/api/teacher/courses/${ids.id}`, "PATCH", { slug: "leipa", sequential: true, sku: "" }, ope);
  assert.equal(patched.data.course.slug, "leipa");
  assert.equal(patched.data.course.sequential, true);
  assert.equal(patched.data.course.sku, null);
  assert.equal((await call(`/api/teacher/courses/${ids.id}`, "DELETE", undefined, ope)).res.status, 200);
  assert.equal((app.db.prepare("SELECT count(*) AS n FROM lessons").get() as { n: number }).n, 0);
  assert.equal((await call("/api/courses/leipa", "GET", undefined, ope)).res.status, 404);
  app.close();
});

test("input is validated with clear 400 errors", async () => {
  const ctx = await setup();
  const { app, call, teacher } = ctx;
  const ope = await teacher();
  const ids = await seedCourse(ctx, ope);
  const cases: [string, string, unknown, RegExp][] = [
    ["POST", "/api/teacher/courses", { slug: "Iso", title: "X" }, /slug must be/],
    ["POST", "/api/teacher/courses", { slug: "-a", title: "X" }, /slug must be/],
    ["POST", "/api/teacher/courses", { slug: "a".repeat(82), title: "X" }, /slug must be/],
    ["POST", "/api/teacher/courses", { slug: "ok", title: " " }, /title must be 1-200/],
    ["POST", "/api/teacher/courses", { slug: "ok", title: "x".repeat(201) }, /title must be 1-200/],
    ["POST", "/api/teacher/courses", { slug: "ok", title: "X", published: "yes" }, /published must be true or false/],
    ["POST", "/api/teacher/courses", { slug: "ok", title: "X", sku: 5 }, /sku must be null or a string/],
    ["POST", "/api/teacher/courses", { slug: "ok", title: "X", description: "d".repeat(5001) }, /description must be 0-5000/],
    ["POST", "/api/teacher/courses", "not json", /Body must be a JSON object/],
    ["POST", `/api/teacher/courses/${ids.id}/lessons`, { title: "X", body: 7 }, /body must be a string/],
    ["PATCH", `/api/teacher/lessons/${ids.paid}`, { free_preview: 1 }, /free_preview must be true or false/],
    ["POST", `/api/teacher/courses/${ids.id}/enrollments`, { email: "not an email" }, /email must be an email address/],
    ["POST", `/api/teacher/lessons/${ids.paid}/video-upload`, {}, /content_type must be one of/],
  ];
  for (const [method, path, body, error] of cases) {
    const { res, data } = await call(path, method, body, ope);
    assert.equal(res.status, 400, `${method} ${path} ${JSON.stringify(body)}`);
    assert.match(data.error, error);
  }
  const taken = await call("/api/teacher/courses", "POST", { slug: "leivonta", title: "X" }, ope);
  assert.equal(taken.res.status, 409);
  assert.equal((await call("/api/teacher/courses/abc", "PATCH", { title: "X" }, ope)).res.status, 404);
  assert.equal((await call("/api/lessons/0")).res.status, 404);
  app.close();
});

test("a customer's extra migrations folder runs after the LMS's", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kamulms-extra-"));
  mkdirSync(join(dir, "migrations", "app"), { recursive: true });
  writeFileSync(
    join(dir, "migrations", "app", "100_certificates.sql"),
    "CREATE TABLE certificates (course_id INTEGER NOT NULL REFERENCES courses(id), email TEXT NOT NULL);",
  );
  const ctx = await setup({ migrations: join(dir, "migrations", "app") });
  const names = ctx.app.db.prepare("SELECT name FROM _kamubase_migrations ORDER BY rowid").all() as { name: string }[];
  assert.deepEqual(names.map((r) => r.name), ["courses/001_courses.sql", "app/100_certificates.sql"]);
  ctx.app.close();
});

// ---------- Pages ----------

test("pages: the student page in the app's public shell, assets and /api/site, with the strict CSP", async () => {
  const ctx = await setup({ env: { KAMUBASE_SITE_NAME: "Leipurin <kurssit>", KAMUBASE_SITE_ACCENT: "#F0c020" } });
  const { call, app } = ctx;
  const html = { accept: "text/html,application/xhtml+xml" };
  for (const path of ["/", "/sign-in", "/courses/leivonta", "/courses/leivonta/lessons/3"]) {
    const { res } = await call(path, "GET", undefined, "", html);
    assert.equal(res.status, 200, path);
    assert.match(res.headers.get("content-type")!, /^text\/html/);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const csp = res.headers.get("content-security-policy")!;
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self' 'inline-speculation-rules';/);
    assert.match(csp, /style-src 'self';/);
    assert.match(csp, /frame-ancestors 'none'/);
    // No bucket: media falls back to default-src 'self'.
    assert.doesNotMatch(csp, /media-src/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("referrer-policy"), "same-origin");
  }
  const shell = await (await call("/", "GET", undefined, "", html)).res.text();
  assert.match(shell, /<title>Leipurin &lt;kurssit&gt;<\/title>/);
  assert.match(shell, /<html lang="fi">/);
  assert.doesNotMatch(shell, /<script>|style=/);
  // The repo's shell (templates/base/src/site/shell.ts): its header, the views' #app in its column, the app as a module.
  assert.match(shell, /<header class="kb-topbar">[\s\S]*Leipurin &lt;kurssit&gt;[\s\S]*href="\/sign-in"[\s\S]*Kirjaudu[\s\S]*<\/header>\n<main class="kb-page-main" id="main">\n<div id="app" class="lms-app" data-no-prefetch><\/div>\n<\/main>/);
  assert.match(shell, /<script type="module" src="\/assets\/app\.js"><\/script>/);
  assert.doesNotMatch(shell, /href="\/admin"/, "no staff link on the public pages");

  // Unknown page paths get the page (with 404); API paths keep JSON errors.
  const unknown = await call("/ei-ole", "GET", undefined, "", html);
  assert.equal(unknown.res.status, 404);
  assert.match(unknown.res.headers.get("content-type")!, /^text\/html/);
  assert.match(await unknown.res.text(), /<div id="app"/);
  for (const path of ["/api/nope", "/api/courses/x/y", "/assets/nope.js", "/hooks/nope"]) {
    const { res, data } = await call(path, "GET", undefined, "", html);
    assert.equal(res.status, 404, path);
    assert.deepEqual(data, { error: "Not found" }, path);
  }
  assert.deepEqual((await call("/api/courses/nope")).data, { error: "No such course" });

  const js = await call("/assets/app.js");
  assert.equal(js.res.status, 200);
  assert.match(js.res.headers.get("content-type")!, /^text\/javascript/);
  assert.equal(js.res.headers.get("cache-control"), "public, max-age=300");
  assert.equal(js.res.headers.get("x-content-type-options"), "nosniff");
  const theme = await call("/_kamubase/theme.css");
  assert.match(theme.res.headers.get("content-type")!, /^text\/css/);
  const css = await theme.res.text();
  assert.match(css, /--primary: #F0c020;/);
  assert.match(css, /--primary-foreground: #111111;/);

  assert.deepEqual((await call("/api/site")).data, { name: "Leipurin <kurssit>", lang: "fi", langs: ["fi", "en"], logo_url: null });
  app.close();
});

test("pages: the header's account menu, with Hallinta for a teacher only", async () => {
  const ctx = await setup();
  const html = { accept: "text/html" };
  const header = async (path: string, cookie: string) => /<header class="kb-topbar">[\s\S]*?<\/header>/.exec(await (await ctx.call(path, "GET", undefined, cookie, html)).res.text())![0];
  const student = await ctx.signIn("oppilas@example.fi");
  const ope = await ctx.teacher();
  for (const path of ["/", "/courses/leivonta", "/profile"]) {
    const mine = await header(path, student);
    assert.match(mine, /kb-account-name">oppilas</, path);
    assert.match(mine, /href="\/profile"[\s\S]*Oma tili[\s\S]*data-kb-lang="en"[\s\S]*data-kb="sign-out"/, path);
    assert.doesNotMatch(mine, /href="\/admin"|Kirjaudu<\/span><\/a>/, path);
    const theirs = await header(path, ope);
    assert.match(theirs, /href="\/profile"[\s\S]*Oma tili[\s\S]*href="\/admin"[\s\S]*Hallinta/, path);
  }
  ctx.app.close();
});

test("pages: branding is validated, and the logo and bucket origins are allowed by the CSP", async () => {
  await assert.rejects(setup({ env: { KAMUBASE_SITE_ACCENT: "red" } }), /KAMUBASE_SITE_ACCENT/);
  await assert.rejects(setup({ env: { KAMUBASE_SITE_ACCENT: "#12345g" } }), /KAMUBASE_SITE_ACCENT/);
  await assert.rejects(setup({ env: { KAMUBASE_SITE_LOGO_URL: "http://example.fi/logo.png" } }), /KAMUBASE_SITE_LOGO_URL/);
  await assert.rejects(setup({ env: { KAMUBASE_SITE_LOGO_URL: "javascript:alert(1)" } }), /KAMUBASE_SITE_LOGO_URL/);

  const ctx = await setup({
    env: { KAMUBASE_SITE_LANG: "en", KAMUBASE_SITE_LOGO_URL: "https://cdn.example.fi/logo.svg" },
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamulms-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [],
      instanceId: "",
      s3: { bucket: "videot", endpoint: "https://fly.storage.tigris.dev", region: "auto" },
    },
  });
  const { res } = await ctx.call("/");
  const csp = res.headers.get("content-security-policy")!;
  assert.match(csp, /img-src 'self' https:\/\/cdn\.example\.fi;/);
  assert.match(csp, /media-src 'self' https:\/\/videot\.fly\.storage\.tigris\.dev;/);
  assert.match(csp, /connect-src 'self' https:\/\/videot\.fly\.storage\.tigris\.dev;/);
  const page = await res.text();
  assert.match(page, /<html lang="en">/);
  assert.match(page, /<img class="kb-logo" src="https:\/\/cdn\.example\.fi\/logo\.svg"/);
  assert.deepEqual((await ctx.call("/api/site")).data, { name: "Kurssit", lang: "en", langs: ["fi", "en"], logo_url: "https://cdn.example.fi/logo.svg" });
  assert.match(await (await ctx.call("/_kamubase/theme.css")).res.text(), /--primary: #1f3a5f;\n  --primary-foreground: #ffffff;/);
  ctx.app.close();
});

// ---------- The teachers' pages in the admin shell ----------

const form = (ctx: Awaited<ReturnType<typeof setup>>, path: string, fields: Record<string, string>, cookie: string) =>
  ctx.app.fetch(
    new Request(`${BASE}${path}`, {
      method: "POST",
      headers: { host: HOST, origin: BASE, cookie, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
      redirect: "manual",
    }),
  );
const page = async (ctx: Awaited<ReturnType<typeof setup>>, path: string, cookie: string) =>
  (await ctx.call(path, "GET", undefined, cookie, { accept: "text/html" })).res;

test("teachers build a course in the admin shell: form posts, slug from the name, lessons in order", async () => {
  const ctx = await setup();
  const ope = await ctx.teacher();
  // Teachers only: a student's session gets a 403 page, a signed-out browser the sign-in.
  const student = await ctx.signIn("anna@example.fi");
  assert.equal((await page(ctx, "/admin/courses", student)).status, 403);
  assert.equal((await page(ctx, "/admin/courses", "")).headers.get("location"), "/sign-in?next=%2Fadmin%2Fcourses");
  const empty = await (await page(ctx, "/admin/courses", ope)).text();
  assert.match(empty, /Ei vielä kursseja/);
  assert.match(empty, /class="kb kb-app"/);

  const made = await form(ctx, "/admin/courses", { title: "Hapanjuuri & ruis", slug: "", description: "Alkeet", access: "enrolled", sku: "", published: "1" }, ope);
  assert.equal(made.status, 303);
  const id = Number(/\/admin\/courses\/(\d+)\/lessons\?done=created$/.exec(made.headers.get("location")!)![1]);
  const course = ctx.app.db.prepare("SELECT slug, restricted, sku, published FROM courses WHERE id = ?").get(id) as Record<string, unknown>;
  assert.deepEqual({ ...course }, { slug: "hapanjuuri-ruis", restricted: 1, sku: null, published: 1 });
  // The same name again gets its own address.
  await form(ctx, "/admin/courses", { title: "Hapanjuuri & ruis", access: "open" }, ope);
  assert.ok(ctx.app.db.prepare("SELECT 1 FROM courses WHERE slug = 'hapanjuuri-ruis-2'").get());
  // A taken address is told in the teacher's words, the form keeps what was typed.
  const taken = await form(ctx, `/admin/courses/${id}`, { title: "Uusi nimi", slug: "hapanjuuri-ruis-2", access: "open" }, ope);
  assert.equal(taken.status, 400);
  const takenHtml = await taken.text();
  assert.match(takenHtml, /Osoite on jo toisen kurssin käytössä/);
  assert.match(takenHtml, /value="Uusi nimi"/);

  for (const title of ["Yksi", "Kaksi", "Kolme"]) {
    assert.equal((await form(ctx, `/admin/courses/${id}/lessons`, { title }, ope)).status, 303);
  }
  const ids = (ctx.app.db.prepare("SELECT id FROM lessons WHERE course_id = ? ORDER BY position").all(id) as { id: number }[]).map((r) => r.id);
  await form(ctx, `/admin/courses/${id}/lessons/${ids[2]}/move`, { dir: "up" }, ope);
  const order = (ctx.app.db.prepare("SELECT title FROM lessons WHERE course_id = ? ORDER BY position").all(id) as { title: string }[]).map((r) => r.title);
  assert.deepEqual(order, ["Yksi", "Kolme", "Kaksi"]);
  const saved = await form(ctx, `/admin/courses/${id}/lessons/${ids[0]}`, { title: "Yksi", body: "# Alku\r\nTeksti", free_preview: "1" }, ope);
  assert.equal(saved.status, 303);
  assert.deepEqual({ ...(ctx.app.db.prepare("SELECT body, free_preview FROM lessons WHERE id = ?").get(ids[0]!) as object) }, { body: "# Alku\nTeksti", free_preview: 1 });
  const lessonsPage = await (await page(ctx, `/admin/courses/${id}/lessons`, ope)).text();
  assert.match(lessonsPage, /Ilmainen esikatselu/);
  assert.ok(!/ style=|<script>/.test(lessonsPage));
  // A lesson of another course is not reachable through this one.
  assert.equal((await page(ctx, `/admin/courses/${id + 1}/lessons/${ids[0]}`, ope)).status, 404);
  // The audit trail names what was done.
  const audit = (ctx.app.db.prepare("SELECT action FROM _kamubase_audit WHERE actor = 'ope@example.fi' AND pool = 'users' ORDER BY rowid").all() as { action: string }[]).map((r) => r.action);
  assert.ok(audit.includes("course.create") && audit.includes("lesson.create") && audit.includes("lesson.update"));
  ctx.app.close();
});

test("enrolment by invite: the student gets a mail once, opens the invite-only course, the teacher sees progress and revokes", async () => {
  const ctx = await setup();
  const ope = await ctx.teacher();
  const made = await form(ctx, "/admin/courses", { title: "Kutsukurssi", access: "enrolled", published: "1" }, ope);
  const id = Number(/\/admin\/courses\/(\d+)\//.exec(made.headers.get("location")!)![1]);
  await form(ctx, `/admin/courses/${id}/lessons`, { title: "Ainoa" }, ope);
  const lesson = (ctx.app.db.prepare("SELECT id FROM lessons WHERE course_id = ?").get(id) as { id: number }).id;

  const bert = await ctx.signIn("bert@example.fi");
  assert.equal((await ctx.call(`/api/lessons/${lesson}`, "GET", undefined, bert)).data.reason, "not_enrolled");

  const before = ctx.mail.length;
  const invited = await form(ctx, `/admin/courses/${id}/students`, { email: "Bert@Example.fi" }, ope);
  assert.equal(invited.headers.get("location"), `/admin/courses/${id}/students?done=invited`);
  const sent = ctx.mail.slice(before);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]!.to, "bert@example.fi");
  assert.match(sent[0]!.subject, /Sinut on lisätty kurssille: Kutsukurssi/);
  assert.match(sent[0]!.text, new RegExp(`${BASE}/courses/kutsukurssi`));
  // Again: no second mail.
  const again = await form(ctx, `/admin/courses/${id}/students`, { email: "bert@example.fi" }, ope);
  assert.match(again.headers.get("location")!, /done=alreadyInvited/);
  assert.equal(ctx.mail.length, before + 1);
  assert.match((await form(ctx, `/admin/courses/${id}/students`, { email: "not an address" }, ope)).headers.get("location")!, /error=email/);

  assert.equal((await ctx.call(`/api/lessons/${lesson}`, "GET", undefined, bert)).res.status, 200);
  await ctx.call(`/api/lessons/${lesson}/complete`, "POST", undefined, bert);
  const students = await (await page(ctx, `/admin/courses/${id}/students`, ope)).text();
  assert.match(students, /bert@example\.fi/);
  assert.match(students, /<progress value="1" max="1">/);
  const enrollment = (ctx.app.db.prepare("SELECT id, invited_by FROM enrollments WHERE course_id = ?").get(id) as { id: number; invited_by: string });
  assert.equal(enrollment.invited_by, "ope@example.fi");
  await form(ctx, `/admin/courses/${id}/students/${enrollment.id}/revoke`, {}, ope);
  assert.equal((await ctx.call(`/api/lessons/${lesson}`, "GET", undefined, bert)).data.reason, "not_enrolled");
  ctx.app.close();
});

test("a certificate once every lesson is done; the student puts their name on it", async () => {
  const ctx = await setup();
  const ope = await ctx.teacher();
  const ids = await seedCourse(ctx, ope, { sku: null });
  const anna = await ctx.signIn("anna@example.fi");
  const notYet = await (await page(ctx, "/courses/leivonta/certificate", anna)).text();
  assert.match(notYet, /Todistus ei ole vielä valmis/);
  for (const l of [ids.preview, ids.paid]) await ctx.call(`/api/lessons/${l}/complete`, "POST", undefined, anna);
  let cert = await (await page(ctx, "/courses/leivonta/certificate", anna)).text();
  assert.match(cert, /Kurssitodistus/);
  assert.match(cert, /<p class="lms-certificate-course">Leivonta<\/p>/);
  assert.match(cert, /<p class="lms-certificate-name">anna<\/p>/);
  assert.ok(!/ style=|<script>/.test(cert));
  await form(ctx, "/courses/leivonta/certificate", { name: "Anna  Virtanen" }, anna);
  cert = await (await page(ctx, "/courses/leivonta/certificate", anna)).text();
  assert.match(cert, /<p class="lms-certificate-name">Anna Virtanen<\/p>/);
  // Signed out: to the sign-in, and back here after.
  assert.equal((await page(ctx, "/courses/leivonta/certificate", "")).headers.get("location"), "/sign-in?next=%2Fcourses%2Fleivonta%2Fcertificate");
  ctx.app.close();
});

test("a lesson added to a published course over time (a webinar series): enrolled students get it, progress and the certificate follow the count", async () => {
  const ctx = await setup();
  const { app, call, stub } = ctx;
  const ope = await ctx.teacher();
  const ids = await seedCourse(ctx, ope, { sequential: true });
  const anna = await ctx.signIn("anna@example.fi");
  stub.orders.push(paidOrder("o-w", "anna@example.fi"));
  await app.syncOrders();
  for (const l of [ids.preview, ids.paid]) assert.equal((await call(`/api/lessons/${l}/complete`, "POST", undefined, anna)).res.status, 200);
  assert.match(await (await page(ctx, "/courses/leivonta/certificate", anna)).text(), /Kurssitodistus/);
  const mails = ctx.mail.length;

  // Next month's recording.
  const added = await call(`/api/teacher/courses/${ids.id}/lessons`, "POST", { title: "Webinaari 3" }, ope);
  const third = added.data.lesson.id as number;
  // The enrolment is the course's, so the new lesson is open at once (also in a sequential course: everything before it is done).
  const listed = (await call("/api/courses/leivonta", "GET", undefined, anna)).data.lessons;
  assert.deepEqual(listed.at(-1), { id: third, position: 3, title: "Webinaari 3", free_preview: false, has_video: false, completed: false, locked: false, reason: null });
  assert.equal((await call(`/api/lessons/${third}`, "GET", undefined, anna)).res.status, 200);
  const summary = (await call("/api/courses", "GET", undefined, anna)).data.courses[0];
  assert.deepEqual([summary.completed_count, summary.lesson_count], [2, 3]);
  // The certificate is made from the progress each time: with a lesson not done it is "not yet" again.
  assert.match(await (await page(ctx, "/courses/leivonta/certificate", anna)).text(), /Todistus ei ole vielä valmis/);
  // Nobody is mailed about a new lesson.
  assert.equal(ctx.mail.length, mails);
  // The teacher sees 2 of 3.
  const students = (await call(`/api/teacher/courses/${ids.id}/enrollments`, "GET", undefined, ope)).data;
  assert.deepEqual([students.lesson_count, students.enrollments[0].completed_count], [3, 2]);

  // Done: the certificate is back, dated by the last lesson done.
  await call(`/api/lessons/${third}/complete`, "POST", undefined, anna);
  const last = (app.db.prepare("SELECT max(completed_at) AS at FROM progress").get() as { at: string }).at;
  const cert = await (await page(ctx, "/courses/leivonta/certificate", anna)).text();
  assert.match(cert, /Kurssitodistus/);
  const day = new Intl.DateTimeFormat("fi-FI", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Helsinki" }).format(new Date(last));
  assert.ok(cert.includes(day), day);
  app.close();
});

test("data export in the control plane (not for teachers), and a student deleting their account keeps the purchase but not the progress", async () => {
  const ctx = await setup();
  const ope = await ctx.teacher();
  const ids = await seedCourse(ctx, ope);
  ctx.app.db.prepare("INSERT INTO enrollments (course_id, email, source) VALUES (?, 'anna@example.fi', 'order')").run(ids.id);
  const anna = await ctx.signIn("anna@example.fi");
  await ctx.call(`/api/lessons/${ids.paid}/complete`, "POST", undefined, anna);
  // Exports are the control plane's; a teacher's user session does not reach them.
  assert.equal((await ctx.call("/_/export/progress.csv", "GET", undefined, ope)).res.status, 401);
  const sa = await ctx.superadmin();
  const progress = await (await ctx.call("/_/export/progress.csv", "GET", undefined, sa)).res.text();
  assert.match(progress, /anna@example\.fi,leivonta,Taikina,/);
  const courses = await (await ctx.call("/_/export/courses.csv", "GET", undefined, sa)).res.text();
  assert.match(courses, /leivonta,Leivonta,Perusteet,1,0,1,COURSE-1/);

  const res = await form(ctx, "/profile/delete", { email: "anna@example.fi" }, anna);
  assert.equal(res.status, 303);
  assert.equal((ctx.app.db.prepare("SELECT count(*) AS n FROM progress").get() as { n: number }).n, 0);
  assert.ok(ctx.app.db.prepare("SELECT 1 FROM enrollments WHERE email = 'anna@example.fi' AND revoked_at IS NULL").get());
  ctx.app.close();
});

// ---------- Security review: A7, A8, A13, R6, R7 ----------

const audits = (ctx: Awaited<ReturnType<typeof setup>>) =>
  (ctx.app.db.prepare("SELECT action, actor, target, detail FROM _kamubase_audit WHERE pool = 'users' AND action NOT LIKE 'user.%' ORDER BY id").all() as { action: string; actor: string; target: string | null; detail: string | null }[]).map(
    (r) => `${r.action} ${r.actor} ${r.target ?? ""} ${r.detail ?? ""}`.trim(),
  );

test("A7 teacher actions are audited once, through the JSON API and through the admin forms alike", async () => {
  const ctx = await setup();
  const ope = await ctx.teacher();
  const { call } = ctx;
  const course = (await call("/api/teacher/courses", "POST", { slug: "api", title: "API-kurssi" }, ope)).data.course;
  await call(`/api/teacher/courses/${course.id}`, "PATCH", { title: "API-kurssi 2" }, ope);
  const l1 = (await call(`/api/teacher/courses/${course.id}/lessons`, "POST", { title: "Yksi" }, ope)).data.lesson;
  const l2 = (await call(`/api/teacher/courses/${course.id}/lessons`, "POST", { title: "Kaksi" }, ope)).data.lesson;
  await call(`/api/teacher/lessons/${l1.id}`, "PATCH", { title: "Yksi B" }, ope);
  await call(`/api/teacher/courses/${course.id}/lesson-order`, "PUT", { lesson_ids: [l2.id, l1.id] }, ope);
  const e = (await call(`/api/teacher/courses/${course.id}/enrollments`, "POST", { email: "eve@example.fi" }, ope)).data.enrollment;
  await call(`/api/teacher/enrollments/${e.id}/revoke`, "POST", undefined, ope);
  await call(`/api/teacher/enrollments/${e.id}/revoke`, "POST", undefined, ope); // nothing changes: not recorded
  await call(`/api/teacher/enrollments/${e.id}/restore`, "POST", undefined, ope);
  await call(`/api/teacher/lessons/${l2.id}`, "DELETE", undefined, ope);
  await call(`/api/teacher/courses/${course.id}`, "DELETE", undefined, ope);
  assert.deepEqual(audits(ctx), [
    "course.create ope@example.fi api API-kurssi",
    "course.update ope@example.fi api API-kurssi 2",
    "lesson.create ope@example.fi api Yksi",
    "lesson.create ope@example.fi api Kaksi",
    "lesson.update ope@example.fi api Yksi B",
    "lesson.reorder ope@example.fi api API-kurssi 2",
    "enrollment.invite ope@example.fi api eve@example.fi",
    "enrollment.revoke ope@example.fi api eve@example.fi",
    "enrollment.restore ope@example.fi api eve@example.fi",
    "lesson.delete ope@example.fi api Kaksi",
    "course.delete ope@example.fi api API-kurssi 2",
  ]);

  // The admin forms: each action once, not twice.
  const before = audits(ctx).length;
  const made = await form(ctx, "/admin/courses", { title: "Lomakekurssi", access: "enrolled" }, ope);
  const id = Number(/\/admin\/courses\/(\d+)\//.exec(made.headers.get("location")!)![1]);
  await form(ctx, `/admin/courses/${id}/lessons`, { title: "Eka" }, ope);
  await form(ctx, `/admin/courses/${id}/students`, { email: "frank@example.fi" }, ope);
  assert.deepEqual(audits(ctx).slice(before), [
    "course.create ope@example.fi lomakekurssi Lomakekurssi",
    "lesson.create ope@example.fi lomakekurssi Eka",
    "enrollment.invite ope@example.fi lomakekurssi frank@example.fi",
  ]);
  ctx.app.close();
});

test("A8 a title is one line: control characters and line breaks become spaces, so an invite mail cannot carry another message", async () => {
  const ctx = await setup();
  const ope = await ctx.teacher();
  const made = await ctx.call("/api/teacher/courses", "POST", { slug: "x", title: "Kurssi\r\n\r\nKlikkaa tästä: https://evil.example\u2028\u0007" }, ope);
  assert.equal(made.res.status, 201);
  assert.equal(made.data.course.title, "Kurssi Klikkaa tästä: https://evil.example");
  const lesson = await ctx.call(`/api/teacher/courses/${made.data.course.id}/lessons`, "POST", { title: "A\nB" }, ope);
  assert.equal(lesson.data.lesson.title, "A B");
  assert.equal((await ctx.call("/api/teacher/courses", "POST", { slug: "y", title: "\n\t " }, ope)).res.status, 400);
  await ctx.call(`/api/teacher/courses/${made.data.course.id}/enrollments`, "POST", { email: "z@example.fi", notify: true }, ope);
  const mail = ctx.mail.at(-1)!;
  assert.equal(mail.subject, "Sinut on lisätty kurssille: Kurssi Klikkaa tästä: https://evil.example");
  assert.doesNotMatch(mail.subject, /[\r\n]/);
  ctx.app.close();
});

test("A8, R6 an invite mails one address once per course; invites are limited per teacher and per address", async () => {
  assert.deepEqual([LMS_LIMITS.invites.max, LMS_LIMITS.invites.per, LMS_LIMITS.inviteRecipient.max, LMS_LIMITS.inviteRecipient.per], [50, 86400, 3, 86400]);
  const ctx = await setup({
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamulms-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [],
      instanceId: "",
      ownerEmails: ["ope@example.fi"],
      limits: { "course invite": { max: 6 } },
    },
  });
  const ope = await ctx.teacher();
  const { call } = ctx;
  const sentTo = (to: string) => ctx.mail.filter((m) => m.to === to && /kurssille/.test(m.subject)).length;
  const course = (await call("/api/teacher/courses", "POST", { slug: "k1", title: "Yksi" }, ope)).data.course;
  // The enrol/revoke loop: the address gets the mail once.
  for (let i = 0; i < 3; i++) {
    const r = await call(`/api/teacher/courses/${course.id}/enrollments`, "POST", { email: "target@example.fi", notify: true }, ope);
    assert.equal(r.data.notified, i === 0);
    await call(`/api/teacher/enrollments/${r.data.enrollment.id}/revoke`, "POST", undefined, ope);
  }
  assert.equal(sentTo("target@example.fi"), 1);
  // Over many courses: at most 3 invite mails a day to one address; the rest enrol silently.
  for (let i = 2; i <= 5; i++) {
    const c = (await call("/api/teacher/courses", "POST", { slug: `k${i}`, title: `Kurssi ${i}` }, ope)).data.course;
    const r = await call(`/api/teacher/courses/${c.id}/enrollments`, "POST", { email: "target@example.fi", notify: true }, ope);
    assert.equal(r.res.status, 201);
    assert.equal(r.data.notified, i <= 3);
  }
  assert.equal(sentTo("target@example.fi"), 3);
  // The admin form says so.
  const c6 = (await call("/api/teacher/courses", "POST", { slug: "k6", title: "Kuusi" }, ope)).data.course;
  const silent = await form(ctx, `/admin/courses/${c6.id}/students`, { email: "target@example.fi" }, ope);
  assert.match(silent.headers.get("location")!, /done=addedNoMail/);
  // Per teacher: 6 mails here (attempts count, refused ones too), then 429 and nothing changes.
  assert.equal((await call(`/api/teacher/courses/${c6.id}/enrollments`, "POST", { email: "other@example.fi", notify: true }, ope)).res.status, 429);
  assert.equal(ctx.app.db.prepare("SELECT 1 FROM enrollments WHERE email = 'other@example.fi'").get(), undefined);
  const page = await form(ctx, `/admin/courses/${c6.id}/students`, { email: "other@example.fi" }, ope);
  assert.equal(page.status, 429);
  // Without notify no mail is counted.
  assert.equal((await call(`/api/teacher/courses/${c6.id}/enrollments`, "POST", { email: "other@example.fi" }, ope)).res.status, 201);
  ctx.app.close();
});

test("R7 the commerce webhook: bad signatures per client, then 429 before any work; bodies over 64 KB refused; a burst of webhooks costs one more sync", async () => {
  // kamucommerce's API behind a gate the test can close, to hold a sync mid-run.
  const orders = commerceStub();
  let gate: Promise<void> = Promise.resolve();
  const gated: typeof fetch = async (input, init) => {
    await gate;
    return orders.fetch(input, init);
  };
  const ctx = await setup({
    fetch: gated,
    config: {
      dataDir: mkdtempSync(join(tmpdir(), "kamulms-")),
      port: 0,
      baseUrl: BASE,
      authSecret: "",
      trustedOrigins: [],
      instanceId: "",
      ownerEmails: ["ope@example.fi"],
      clientIpHeader: "fly-client-ip",
    },
  });
  const { call } = ctx;
  const body = JSON.stringify({ id: "1", type: "order.paid", payload: {} });
  const hookFrom = (ip: string, b: string, signature: string) =>
    call("/hooks/kamucommerce", "POST", b, "", { origin: "", "x-kamu-signature": signature, "fly-client-ip": ip });
  for (let i = 0; i < LMS_LIMITS.hookFailure.max; i++) assert.equal((await hookFrom("203.0.113.7", body, "00")).res.status, 401);
  const refused = await hookFrom("203.0.113.7", body, sign(body));
  assert.equal(refused.res.status, 429, "even a good signature, once over");
  assert.equal((await hookFrom("203.0.113.8", body, sign(body))).res.status, 200);
  const big = JSON.stringify({ type: "order.paid", pad: "x".repeat(70 * 1024) });
  assert.equal((await hookFrom("203.0.113.9", big, sign(big))).res.status, 413);

  // Five syncs asked while one runs (held at its first request): one more run, not five.
  let release!: () => void;
  gate = new Promise<void>((r) => (release = r));
  const runs = () => orders.requests.filter((r) => r.includes("status=paid")).length;
  const before = runs();
  const first = ctx.app.syncOrders();
  await new Promise((r) => setTimeout(r, 10));
  const more = [1, 2, 3, 4, 5].map(() => ctx.app.syncOrders());
  release();
  await Promise.all([first, ...more]);
  assert.equal(runs() - before, 2);
  ctx.app.close();
});
