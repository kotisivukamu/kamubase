// Enrolment from kamucommerce orders. kamucommerce sends each webhook once
// with no retries and the event carries no buyer email or lines, so the LMS
// reads orders from GET /v1/orders and reconciles: on a webhook, at boot and
// on a timer. Everything here is safe to run any number of times.

import type { DatabaseSync, Env, Secrets, SendEmail } from "@kamubase/core";
import type { Texts } from "./text.ts";

export interface CommerceConfig {
  /** The commerce API base from KAMULMS_COMMERCE_API_URL (no default), e.g. https://commerce.example.com, no trailing slash. */
  apiUrl: string;
  token: string;
  webhookSecret: string;
}

/**
 * The integration is on only when all three are set. The token and the
 * webhook secret are the instance's secrets (env KB_SECRET_<NAME>), with the
 * plain env variables of the same names as the fallback for older instances.
 */
export function commerceConfig(env: Env, secrets: Pick<Secrets, "find">): CommerceConfig | null {
  const apiUrl = (env.KAMULMS_COMMERCE_API_URL ?? "").trim().replace(/\/+$/, "");
  const token = (secrets.find("KAMULMS_COMMERCE_TOKEN") ?? env.KAMULMS_COMMERCE_TOKEN ?? "").trim();
  const webhookSecret = secrets.find("KAMULMS_COMMERCE_WEBHOOK_SECRET") ?? env.KAMULMS_COMMERCE_WEBHOOK_SECRET ?? "";
  if (!apiUrl || !token || !webhookSecret) return null;
  return { apiUrl, token, webhookSecret };
}

export interface SyncResult {
  ok: boolean;
  /** Orders read from kamucommerce (after de-duplication). */
  orders: number;
  enrolled: number;
  restored: number;
  revoked: number;
  emailed: number;
  error?: string;
}

type State = "paid" | "void";

interface RemoteOrder {
  id?: unknown;
  email?: unknown;
  status?: unknown;
  paid_at?: unknown;
  lines?: unknown;
}

// /v1/orders returns at most the 200 newest orders per query, so each status
// is asked for separately. A shipped order counts only once paid: an unpaid
// manual (bank transfer) order can ship before payment, and
// awaiting_payment=false leaves those out. pending_payment is never read.
const QUERIES: [string, State][] = [
  ["status=paid", "paid"],
  ["status=shipped&awaiting_payment=false", "paid"],
  ["status=refunded", "void"],
  ["status=cancelled", "void"],
];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createSync(options: {
  db: DatabaseSync;
  /** The current settings, or null while the integration is off. */
  commerce: () => CommerceConfig | null;
  fetch: typeof fetch;
  sendEmail: SendEmail;
  texts: Texts;
  baseUrl: string;
  isClosed: () => boolean;
}): () => Promise<SyncResult> {
  const { db, sendEmail, texts, baseUrl } = options;

  const readOrders = async (commerce: CommerceConfig): Promise<Map<string, { email: string; state: State; skus: Set<string> }>> => {
    const orders = new Map<string, { email: string; state: State; skus: Set<string> }>();
    for (const [query, state] of QUERIES) {
      const res = await options.fetch(`${commerce.apiUrl}/v1/orders?${query}`, {
        headers: { authorization: `Bearer ${commerce.token}`, accept: "application/json" },
        signal: AbortSignal.timeout(30_000),
      });
      if (res.status !== 200) throw new Error(`GET /v1/orders?${query} answered ${res.status}`);
      const body = (await res.json()) as { orders?: unknown };
      if (!Array.isArray(body.orders)) throw new Error(`GET /v1/orders?${query} returned no orders array`);
      for (const o of body.orders as RemoteOrder[]) {
        if (typeof o.id !== "string" || typeof o.email !== "string") continue;
        // Re-checked here, not only trusted from the query: paid means paid_at is set.
        if (state === "paid" && !(o.status === "paid" || (o.status === "shipped" && o.paid_at != null))) continue;
        if (state === "void" && o.status !== "refunded" && o.status !== "cancelled") continue;
        const email = o.email.trim().toLowerCase();
        if (!EMAIL.test(email)) continue;
        const skus = new Set<string>();
        if (Array.isArray(o.lines)) {
          for (const line of o.lines as { sku?: unknown }[]) if (typeof line?.sku === "string") skus.add(line.sku);
        }
        // An order seen both paid and void (it changed between the requests) is void.
        if (state === "void" || !orders.has(o.id)) orders.set(o.id, { email, state, skus });
      }
    }
    return orders;
  };

  const coursesBySku = db.prepare("SELECT id FROM courses WHERE sku = ?");
  const previous = db.prepare("SELECT state FROM commerce_orders WHERE order_id = ? AND course_id = ?");
  const record = db.prepare(
    `INSERT INTO commerce_orders (order_id, course_id, email, state, outcome) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (order_id, course_id) DO UPDATE SET email = excluded.email, state = excluded.state,
         outcome = excluded.outcome, processed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`,
  );
  const enrollmentOf = db.prepare("SELECT id, revoked_at FROM enrollments WHERE course_id = ? AND email = ?");
  const insertEnrollment = db.prepare(
    "INSERT INTO enrollments (course_id, email, source, order_id) VALUES (?, ?, 'order', ?)",
  );
  const restoreEnrollment = db.prepare(
    "UPDATE enrollments SET revoked_at = NULL, source = 'order', order_id = ? WHERE id = ?",
  );
  const otherPaidOrder = db.prepare(
    `SELECT order_id FROM commerce_orders
      WHERE course_id = ? AND email = ? AND state = 'paid' AND order_id <> ? ORDER BY processed_at LIMIT 1`,
  );
  const moveEnrollment = db.prepare(
    "UPDATE enrollments SET order_id = ? WHERE course_id = ? AND order_id = ? AND revoked_at IS NULL",
  );
  const revokeEnrollment = db.prepare(
    `UPDATE enrollments SET revoked_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
      WHERE course_id = ? AND order_id = ? AND revoked_at IS NULL`,
  );
  // Waits for the course to be published: the link would 404 before that.
  const toNotify = db.prepare(
    `SELECT e.id, e.email, c.slug, c.title FROM enrollments e JOIN courses c ON c.id = e.course_id
      WHERE e.source = 'order' AND e.revoked_at IS NULL AND e.notified_at IS NULL AND c.published = 1
      ORDER BY e.id`,
  );
  const markNotified = db.prepare(
    "UPDATE enrollments SET notified_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND notified_at IS NULL",
  );

  const apply = (orders: Awaited<ReturnType<typeof readOrders>>, result: SyncResult) => {
    for (const [orderId, order] of orders) {
      for (const sku of order.skus) {
        for (const { id: courseId } of coursesBySku.all(sku) as { id: number }[]) {
          const prev = previous.get(orderId, courseId) as { state: State } | undefined;
          // Acted on already in this state. Skipping keeps a teacher's later
          // manual revoke or restore in force.
          if (prev?.state === order.state) continue;
          let outcome: string;
          if (order.state === "paid") {
            const existing = enrollmentOf.get(courseId, order.email) as { id: number; revoked_at: string | null } | undefined;
            if (!existing) {
              insertEnrollment.run(courseId, order.email, orderId);
              outcome = "enrolled";
              result.enrolled++;
            } else if (existing.revoked_at !== null) {
              restoreEnrollment.run(orderId, existing.id);
              outcome = "restored";
              result.restored++;
            } else {
              outcome = "already_enrolled";
            }
          } else {
            // Another paid order of the same person for the same course keeps the access.
            const other = otherPaidOrder.get(courseId, order.email, orderId) as { order_id: string } | undefined;
            if (other) {
              moveEnrollment.run(other.order_id, courseId, orderId);
              outcome = "kept_by_other_order";
            } else if (revokeEnrollment.run(courseId, orderId).changes > 0) {
              outcome = "revoked";
              result.revoked++;
            } else {
              outcome = "nothing_to_revoke";
            }
          }
          record.run(orderId, courseId, order.email, order.state, outcome);
        }
      }
    }
  };

  const notify = async (result: SyncResult) => {
    for (const row of toNotify.all() as { id: number; email: string; slug: string; title: string }[]) {
      if (options.isClosed()) return;
      const message = texts.courseReady(row.title, `${baseUrl}/courses/${row.slug}`);
      try {
        await sendEmail({ to: row.email, ...message });
        markNotified.run(row.id);
        result.emailed++;
      } catch (err) {
        // Left unmarked, so the next sync tries again.
        console.error(`kamulms: course-ready email to enrolment ${row.id} failed:`, err);
      }
    }
  };

  const run = async (): Promise<SyncResult> => {
    const result: SyncResult = { ok: true, orders: 0, enrolled: 0, restored: 0, revoked: 0, emailed: 0 };
    const commerce = options.commerce();
    // Not logged: an instance without the integration runs this on a timer.
    if (!commerce) return { ...result, ok: false, error: "kamucommerce integration is off" };
    try {
      const orders = await readOrders(commerce);
      result.orders = orders.size;
      if (options.isClosed()) return result;
      db.exec("BEGIN IMMEDIATE");
      try {
        apply(orders, result);
        db.exec("COMMIT");
      } catch (err) {
        db.exec("ROLLBACK");
        throw err;
      }
      await notify(result);
    } catch (err) {
      result.ok = false;
      result.error = err instanceof Error ? err.message : String(err);
      console.error(`kamulms: order sync failed: ${result.error}`);
    }
    return result;
  };

  // One sync at a time. A call made during a run waits for it and then runs
  // again, because the webhook that caused it may be about a newer order.
  // Every call made while that next run waits shares it: a burst of
  // webhooks costs one more run, not one each.
  let tail: Promise<unknown> = Promise.resolve();
  let waiting: Promise<SyncResult> | null = null;
  return () => {
    if (waiting) return waiting;
    const next: Promise<SyncResult> = tail.then(() => {
      // Started: a call from now on needs a run after this one.
      waiting = null;
      return run();
    });
    waiting = next;
    tail = next.catch(() => {});
    return next;
  };
}
