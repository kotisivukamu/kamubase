// kamulms' tools for agents: a superadmin's agent does what the teachers'
// pages do (courses, lessons, videos, files, students), through the same
// operations, audited as the superadmin (marked as through an agent), and
// answers "why can't this student see the videos" with student_status.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { createLms } from "../apps/kamulms/src/app.ts";
import { browser, callTool, connectAgent, type Mail, rpc, userSignIn } from "./helpers.ts";

const HOST = "kurssit.example.fi";
const BASE = `https://${HOST}`;
const OWNER = "omistaja@example.fi";
const COMMERCE = "https://commerce.test";

const opened: { close(): void }[] = [];
after(() => opened.forEach((a) => a.close()));

async function setup() {
  const mail: Mail[] = [];
  const orders: { id: string; email: string; status: string; payment_mode: string; paid_at: string | null; lines: { sku: string; title: string; qty: number }[] }[] = [];
  const fetchStub: typeof fetch = async (input) => {
    const url = new URL(String(input));
    const status = url.searchParams.get("status");
    return Response.json({ orders: orders.filter((o) => o.status === status).map((o) => ({ ...o, awaiting_payment: false })) });
  };
  const app = await createLms({
    config: { dataDir: mkdtempSync(join(tmpdir(), "kamulms-mcp-")), port: 0, baseUrl: BASE, authSecret: "", trustedOrigins: [], instanceId: "", ownerEmails: [OWNER] },
    env: { KAMULMS_COMMERCE_API_URL: COMMERCE, KB_SECRET_KAMULMS_COMMERCE_TOKEN: "t", KB_SECRET_KAMULMS_COMMERCE_WEBHOOK_SECRET: "s" },
    sendEmail: async (m) => void mail.push(m),
    fetch: fetchStub,
  });
  opened.push(app);
  const call = browser(app, BASE);
  const agent = await connectAgent(call, mail, BASE, OWNER);
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await callTool(call, agent.accessToken, name, args);
    return r;
  };
  /** The tool's result, asserting it did not fail. */
  const ok = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await tool(name, args);
    assert.ok(!r.isError, `${name}: ${JSON.stringify(r.result)}`);
    return r.result;
  };
  const viaAgent = (action: string) =>
    app.db.prepare("SELECT actor, target, detail, via FROM _kamubase_audit WHERE action = ? AND pool = 'superadmin' AND via = 'agent: Claude Code'").all(action) as { actor: string; target: string; detail: string }[];
  return { app, mail, call, agent, tool, ok, viaAgent, orders };
}

test("courses and lessons through the teachers' operations: list, get, create, update, move, delete; audited as the superadmin via the agent", async () => {
  const { app, call, agent, tool, ok, viaAgent } = await setup();
  const names = (await rpc(call, agent.accessToken, "tools/list")).body.result.tools.map((t: any) => t.name);
  for (const n of ["course_list", "course_get", "course_create", "course_update", "course_delete", "lesson_add", "lesson_update", "lesson_move", "lesson_delete", "lesson_video_set_link", "lesson_video_upload_url", "lesson_video_attach", "lesson_video_remove", "lesson_file_upload_url", "lesson_file_attach", "lesson_file_delete", "student_list", "student_add", "student_revoke", "student_restore", "student_status"]) {
    assert.ok(names.includes(n), n);
  }
  const listed = (await rpc(call, agent.accessToken, "tools/list")).body.result.tools;
  assert.equal(listed.find((t: any) => t.name === "course_delete").annotations.destructiveHint, true);
  assert.equal(listed.find((t: any) => t.name === "student_status").annotations.readOnlyHint, true);

  const course = (await ok("course_create", { title: "Leivonta", slug: "leivonta", description: "Pullaa ja piirakkaa" })).course;
  assert.equal(course.published, false);
  assert.equal(course.url, `${BASE}/courses/leivonta`);
  assert.equal((await tool("course_create", { title: "Toinen", slug: "leivonta" })).result.error, "conflict");
  assert.equal((await tool("course_create", { title: "Myyty", slug: "myyty", buy_url: "https://kauppa.example.fi/p" })).result.error, "invalid", "buy_url needs a sku");

  const updated = (await ok("course_update", { course_id: course.id, published: true, sku: "LEIVONTA-1", buy_url: "https://kauppa.example.fi/leivonta" })).course;
  assert.deepEqual([updated.published, updated.restricted, updated.sku], [true, true, "LEIVONTA-1"]);

  const a = (await ok("lesson_add", { course_id: course.id, title: "Taikina", body: "# Taikina\n\nVehnäjauhot." })).lesson;
  const b = (await ok("lesson_add", { course_id: course.id, title: "Uuni", free_preview: true })).lesson;
  const c = (await ok("lesson_add", { course_id: course.id, title: "Koristelu" })).lesson;
  assert.deepEqual([a.position, b.position, c.position], [1, 2, 3]);
  assert.equal((await ok("lesson_update", { lesson_id: a.id, title: "Pullataikina" })).lesson.body, "# Taikina\n\nVehnäjauhot.");

  const moved = await ok("lesson_move", { lesson_id: c.id, position: 1 });
  assert.deepEqual(moved.lessons.map((l: any) => l.id), [c.id, a.id, b.id]);
  assert.equal((await tool("lesson_move", { lesson_id: c.id, position: 9 })).result.error, "invalid");

  const list = await ok("course_list");
  assert.deepEqual(list.courses.map((x: any) => [x.slug, x.lesson_count, x.student_count, x.published, x.restricted]), [["leivonta", 3, 0, true, true]]);
  const got = await ok("course_get", { course_id: course.id });
  assert.deepEqual(got.lessons.map((l: any) => [l.title, l.position, l.free_preview, l.video]), [["Koristelu", 1, false, null], ["Pullataikina", 2, false, null], ["Uuni", 3, true, null]]);
  assert.equal((await tool("course_get", { course_id: 999 })).result.error, "not_found");

  assert.deepEqual(await ok("lesson_delete", { lesson_id: c.id }), { id: c.id, deleted: true });
  assert.deepEqual((await ok("course_get", { course_id: course.id })).lessons.map((l: any) => l.position), [1, 2]);

  for (const action of ["course.create", "course.update", "lesson.create", "lesson.update", "lesson.reorder", "lesson.delete"]) {
    const rows = viaAgent(action);
    assert.ok(rows.length > 0, action);
    assert.equal(rows[0]!.actor, OWNER);
  }

  const other = (await ok("course_create", { title: "Poistettava", slug: "poistettava" })).course;
  assert.deepEqual(await ok("course_delete", { course_id: other.id }), { id: other.id, deleted: true });
  assert.equal(viaAgent("course.delete")[0]!.target, "poistettava");
  assert.equal(app.db.prepare("SELECT count(*) AS n FROM courses").get()!.n, 1);
  app.close();
});

test("videos: a YouTube link as on the lesson page; an upload in two steps (signed URL, then attach), which replaces the link; remove", async () => {
  const { app, tool, ok, viaAgent } = await setup();
  const course = (await ok("course_create", { title: "Video", slug: "video", published: true })).course;
  const lesson = (await ok("lesson_add", { course_id: course.id, title: "Eka" })).lesson;

  assert.equal((await tool("lesson_video_set_link", { lesson_id: lesson.id, url: "https://example.com/video.mp4" })).result.error, "invalid");
  const linked = (await ok("lesson_video_set_link", { lesson_id: lesson.id, url: "https://youtu.be/dQw4w9WgXcQ?si=abc" })).lesson;
  assert.deepEqual(linked.video, { kind: "embed", provider: "youtube", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });

  assert.equal((await tool("lesson_video_upload_url", { lesson_id: lesson.id, content_type: "text/html", size: 10 })).result.error, "invalid_arguments");
  const bytes = "fake video bytes";
  const up = await ok("lesson_video_upload_url", { lesson_id: lesson.id, content_type: "video/mp4", size: bytes.length });
  assert.equal(up.method, "PUT");
  assert.deepEqual(up.headers, { "content-type": "video/mp4", "content-length": String(bytes.length) });
  assert.match(up.key, new RegExp(`^videos/${course.id}/${lesson.id}/[0-9a-f]{16}\\.mp4$`));
  // Nothing changed yet: the link stays until the attach.
  assert.equal((await ok("course_get", { course_id: course.id })).lessons[0].video.kind, "embed");
  const put = (data: string) => app.fetch(new Request(up.url, { method: "PUT", headers: { host: HOST, "content-type": "video/mp4" }, body: data }));
  assert.equal((await put("something longer than declared")).status, 413, "the size is part of the signature");
  assert.equal((await put(bytes)).status, 200);

  assert.equal((await tool("lesson_video_attach", { lesson_id: lesson.id, key: "../app.db" })).result.error, "invalid");
  const attached = (await ok("lesson_video_attach", { lesson_id: lesson.id, key: up.key })).lesson;
  assert.deepEqual(attached.video, { kind: "upload", key: up.key });
  assert.equal((await ok("course_get", { course_id: course.id })).lessons[0].video.key, up.key);

  const removed = (await ok("lesson_video_remove", { lesson_id: lesson.id })).lesson;
  assert.equal(removed.video, null);
  assert.equal((await app.storage.list()).some((f) => f.key === up.key), false, "the uploaded file is deleted");
  assert.equal(viaAgent("lesson.update").length, 3);
  app.close();
});

test("lesson files: upload URL, attach (students see it), delete", async () => {
  const { app, ok, tool, viaAgent } = await setup();
  const course = (await ok("course_create", { title: "Tiedostot", slug: "tiedostot" })).course;
  const lesson = (await ok("lesson_add", { course_id: course.id, title: "Eka" })).lesson;
  const body = "%PDF-1.4 tehtävät";
  const up = await ok("lesson_file_upload_url", { lesson_id: lesson.id, name: "Tehtävät.pdf", content_type: "application/pdf", size: Buffer.byteLength(body) });
  assert.equal((await ok("course_get", { course_id: course.id })).lessons[0].files.length, 0, "not shown before the attach");
  assert.equal((await app.fetch(new Request(up.url, { method: "PUT", headers: { host: HOST, "content-type": "application/pdf" }, body }))).status, 200);
  const f = (await ok("lesson_file_attach", { file_id: up.file_id })).file;
  assert.equal(f.name, "Tehtävät.pdf");
  assert.deepEqual((await ok("course_get", { course_id: course.id })).lessons[0].files.map((x: any) => x.name), ["Tehtävät.pdf"]);
  assert.equal((await tool("lesson_file_upload_url", { lesson_id: lesson.id, name: "iso.bin", size: 26 * 1024 * 1024 })).result.error, "invalid_arguments");
  assert.deepEqual(await ok("lesson_file_delete", { file_id: up.file_id }), { id: up.file_id, deleted: true });
  assert.equal((await ok("course_get", { course_id: course.id })).lessons[0].files.length, 0);
  assert.equal(viaAgent("lesson.file_add")[0]!.detail, "Tehtävät.pdf");
  assert.equal(viaAgent("lesson.file_delete").length, 1);
  app.close();
});

test("students: add by email (with the course mail), list with progress and source, revoke and restore", async () => {
  const { app, mail, call, ok, viaAgent } = await setup();
  const course = (await ok("course_create", { title: "Kurssi", slug: "kurssi", published: true, restricted: true })).course;
  const l1 = (await ok("lesson_add", { course_id: course.id, title: "Yksi" })).lesson;
  await ok("lesson_add", { course_id: course.id, title: "Kaksi" });

  const added = await ok("student_add", { course_id: course.id, email: "Anna@Example.fi" });
  assert.deepEqual([added.enrolment.email, added.enrolment.state, added.enrolment.source, added.changed, added.notified], ["anna@example.fi", "active", "invite", true, true]);
  assert.equal(added.enrolment.invited_by, OWNER);
  assert.ok(mail.some((m) => m.to === "anna@example.fi" && m.text.includes(`${BASE}/courses/kurssi`)));
  assert.equal((await ok("student_add", { course_id: course.id, email: "anna@example.fi" })).changed, false);
  assert.equal((await ok("student_add", { course_id: course.id, email: "ben@example.fi", notify: false })).notified, false);

  // Anna signs in and completes a lesson.
  const anna = await userSignIn(call, mail, "anna@example.fi");
  assert.equal((await call(`/api/lessons/${l1.id}/complete`, { cookie: anna, json: {} })).status, 200);

  const list = await ok("student_list", { course_id: course.id });
  const a = list.students.find((s: any) => s.email === "anna@example.fi");
  assert.equal(a.account.verified, true);
  assert.ok(a.account.last_sign_in_at);
  assert.deepEqual([a.progress.completed, a.progress.lessons], [1, 2]);
  assert.ok(a.progress.last_activity_at);
  assert.equal(list.students.find((s: any) => s.email === "ben@example.fi").account, null);

  const revoked = (await ok("student_revoke", { enrolment_id: a.id })).enrolment;
  assert.equal(revoked.state, "revoked");
  assert.equal((await call(`/api/lessons/${l1.id}`, { cookie: anna })).status, 403);
  assert.deepEqual((await ok("student_list", { course_id: course.id, state: "revoked" })).students.map((s: any) => s.email), ["anna@example.fi"]);
  assert.equal((await ok("student_restore", { enrolment_id: a.id })).enrolment.state, "active");
  assert.equal((await call(`/api/lessons/${l1.id}`, { cookie: anna })).status, 200);
  assert.equal(viaAgent("enrollment.invite").length, 2);
  assert.equal(viaAgent("enrollment.revoke")[0]!.detail, "anna@example.fi");
  assert.equal(viaAgent("enrollment.restore").length, 1);
  app.close();
});

test("student_status explains why: a refunded purchase revoked the access, a never-paid course is not_enrolled, an unpublished course", async () => {
  const { app, mail, call, ok, orders } = await setup();
  const sold = (await ok("course_create", { title: "Myyty", slug: "myyty", published: true, sku: "SKU-1", buy_url: "https://kauppa.example.fi/1" })).course;
  const unpaid = (await ok("course_create", { title: "Maksamaton", slug: "maksamaton", published: true, sku: "SKU-2" })).course;
  const draft = (await ok("course_create", { title: "Luonnos", slug: "luonnos", restricted: true })).course;
  const open = (await ok("course_create", { title: "Avoin", slug: "avoin", published: true, sequential: true })).course;
  const o1 = (await ok("lesson_add", { course_id: open.id, title: "Ensin" })).lesson;
  const o2 = (await ok("lesson_add", { course_id: open.id, title: "Sitten" })).lesson;
  await ok("student_add", { course_id: draft.id, email: "maija@example.fi", notify: false });

  // Nobody with the address yet.
  const before = await ok("student_status", { email: "maija@example.fi" });
  assert.equal(before.account, null);
  assert.equal(before.courses.find((c: any) => c.course.id === sold.id).reason, "no_account");

  // A paid order enrols her; she signs in; then the order is refunded and the sync revokes it.
  orders.push({ id: "ord_1", email: "maija@example.fi", status: "paid", payment_mode: "stripe", paid_at: "2026-12-01T10:00:00Z", lines: [{ sku: "SKU-1", title: "Myyty", qty: 1 }] });
  assert.equal((await app.syncOrders()).enrolled, 1);
  const maija = await userSignIn(call, mail, "maija@example.fi");
  assert.equal((await call(`/api/courses/myyty`, { cookie: maija })).status, 200);
  let s = await ok("student_status", { email: "MAIJA@example.fi" });
  assert.equal(s.account.verified, true);
  assert.equal(s.commerce.integration, true);
  let soldRow = s.courses.find((c: any) => c.course.id === sold.id);
  assert.deepEqual([soldRow.access, soldRow.enrolment.source, soldRow.enrolment.order_id, soldRow.orders[0].state], [true, "purchase", "ord_1", "paid"]);

  orders[0]!.status = "refunded";
  assert.equal((await app.syncOrders()).revoked, 1);
  s = await ok("student_status", { email: "maija@example.fi" });
  soldRow = s.courses.find((c: any) => c.course.id === sold.id);
  assert.deepEqual([soldRow.access, soldRow.reason, soldRow.enrolment.state], [false, "revoked", "revoked"]);
  assert.deepEqual(soldRow.orders.map((o: any) => [o.order_id, o.state, o.outcome]), [["ord_1", "void", "revoked"]]);
  assert.deepEqual(s.commerce.orders.map((o: any) => o.order_id), ["ord_1"]);

  const unpaidRow = s.courses.find((c: any) => c.course.id === unpaid.id);
  assert.deepEqual([unpaidRow.access, unpaidRow.reason, unpaidRow.enrolment, unpaidRow.orders], [false, "not_enrolled", null, []]);
  const draftRow = s.courses.find((c: any) => c.course.id === draft.id);
  assert.deepEqual([draftRow.access, draftRow.reason, draftRow.enrolment.state], [false, "course_unpublished", "active"]);

  // An open sequential course she started: open, with the third lesson waiting for the second.
  const o3 = (await ok("lesson_add", { course_id: open.id, title: "Lopuksi" })).lesson;
  assert.equal(s.courses.some((c: any) => c.course.id === open.id), false, "an open course she never touched is left out");
  assert.equal((await call(`/api/lessons/${o1.id}/complete`, { cookie: maija, json: {} })).status, 200);
  s = await ok("student_status", { email: "maija@example.fi" });
  const openRow = s.courses.find((c: any) => c.course.id === open.id);
  assert.deepEqual([openRow.access, openRow.reason, openRow.progress.completed, openRow.progress.lessons], [true, null, 1, 3]);
  assert.deepEqual(openRow.next_locked_by_sequence, { id: o3.id, title: "Lopuksi" });
  assert.ok(o2.id);

  // A disabled account: refused whatever the enrolment says.
  app.db.prepare("UPDATE _kamubase_user_state SET disabled_at = '2026-12-02T00:00:00Z' WHERE user_id = ?").run(s.account.id);
  s = await ok("student_status", { email: "maija@example.fi" });
  assert.equal(s.account.disabled, true);
  assert.equal(s.courses.find((c: any) => c.course.id === open.id).reason, "account_disabled");
  app.close();
});
