import type { Config } from "./config.ts";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** The display name for this message; default the instance's (`KAMUBASE_EMAIL_FROM_NAME`, else the site name). The address stays the platform's. */
  fromName?: string;
  /** `bulk` for newsletters and other mass mail, so it never delays sign-in links. Default `transactional`. */
  lane?: "transactional" | "bulk";
  /** The same key sent twice is delivered once. Required for every message of a batch. */
  idempotencyKey?: string;
  /**
   * This recipient's own unsubscribe address (`https:`), for mass mail: the
   * platform puts it in `List-Unsubscribe` with `List-Unsubscribe-Post:
   * List-Unsubscribe=One-Click` (RFC 8058), so a mailbox provider can
   * unsubscribe without opening the mail. The URL must accept that POST.
   */
  unsubscribeUrl?: string;
  /** A `mailto:` alternative for `List-Unsubscribe`, optional. */
  unsubscribeMailto?: string;
}

/**
 * What the platform did with a message. `queued`: accepted and on its way;
 * `suppressed`: not sent, the address bounced or complained before (the
 * platform keeps such a list per sender); `logged`: no send API is
 * configured, the message went to the log.
 */
export interface SendResult {
  /** The platform's message id; null when the message was only logged. */
  id: string | null;
  status: "queued" | "sent" | "suppressed" | "logged" | (string & {});
  /** The platform took the message (or it was logged on a dev box). False for a suppressed address. */
  accepted: boolean;
  suppressed: boolean;
}

export type SendEmail = (message: EmailMessage) => Promise<SendResult>;
/** A whole batch in one call (at most 500); every message needs an `idempotencyKey`, all go in the `bulk` lane. Results in the same order. */
export type SendEmailBatch = (messages: readonly EmailMessage[]) => Promise<SendResult[]>;

/** A bounce or complaint the platform recorded for this instance's mail. */
export interface MailEvent {
  /** Pass the last one back as `since` to read on. */
  cursor: string;
  type: "bounce" | "complaint" | (string & {});
  /** For a bounce: `permanent` (the address is suppressed from now on), `transient` or `undetermined`. */
  bounceType: string | null;
  address: string;
  messageId: string | null;
  createdAt: string;
}

/** Events after `since` (default from the start), up to a page; `nextCursor` reads on. Null when no send API is configured. */
export type MailEvents = (since?: string) => Promise<{ events: MailEvent[]; nextCursor: string } | null>;

export const MAX_BATCH = 500;

/** A capturing `sendEmail` given to `createApp` (tests) may return nothing; it counts as logged. */
export type SendEmailOverride = (message: EmailMessage) => Promise<SendResult | void>;

export const resultOf = (r: SendResult | void): SendResult => r ?? { id: null, status: "logged", accepted: true, suppressed: false };

const statusResult = (id: string | null, status: string): SendResult => ({
  id,
  status,
  accepted: status !== "suppressed",
  suppressed: status === "suppressed",
});

export interface Mailer {
  send: SendEmail;
  sendBatch: SendEmailBatch;
  events: MailEvents;
}

/**
 * Instances hold no mail credentials of their own. They hand each message to
 * the platform's send API with their instance token; the platform picks the
 * From address and enforces limits. Without a send API configured the
 * message goes to the log instead, so links can be read from `fly logs`
 * during testing.
 *
 * The token is looked up at every call (`mailToken`: the secret
 * KAMUBASE_MAIL_TOKEN, i.e. env KB_SECRET_KAMUBASE_MAIL_TOKEN, then plain env
 * KAMUBASE_MAIL_TOKEN).
 *
 * Wire shape of one message (`POST /v1/send`, and each item of
 * `POST /v1/send-batch` `{ messages: [...] }`): `to`, `subject`, `text`,
 * `html?`, `reply_to?`, `from_name?`, `lane`, `idempotency_key?`,
 * `unsubscribe_url?`, `unsubscribe_mailto?`. Optional fields are left out
 * when unset (the service refuses unknown fields).
 */
export function createMailer(
  config: Config,
  fetchImpl: typeof fetch = fetch,
  mailToken: () => string | undefined = () => config.mailToken || undefined,
  override?: SendEmailOverride,
): Mailer {
  const url = (path: string) => (config.mailUrl ? new URL(path, config.mailUrl) : null);
  const wire = (message: EmailMessage, lane?: "bulk") => {
    const body: Record<string, string> = {
      to: message.to,
      subject: message.subject,
      text: message.text,
      lane: lane ?? message.lane ?? "transactional",
    };
    const optional: [string, string | undefined][] = [
      ["html", message.html],
      ["reply_to", message.replyTo],
      ["from_name", message.fromName || config.emailFromName || undefined],
      ["idempotency_key", message.idempotencyKey],
      ["unsubscribe_url", message.unsubscribeUrl],
      ["unsubscribe_mailto", message.unsubscribeMailto],
    ];
    for (const [k, v] of optional) if (v) body[k] = v;
    return body;
  };
  const checkUnsubscribe = (message: EmailMessage) => {
    if (message.unsubscribeUrl !== undefined && !/^https?:\/\//.test(message.unsubscribeUrl)) {
      throw new Error("sendEmail: unsubscribeUrl must be an http(s) URL");
    }
    if (message.unsubscribeMailto !== undefined && !message.unsubscribeMailto.startsWith("mailto:")) {
      throw new Error("sendEmail: unsubscribeMailto must start with mailto:");
    }
  };
  const post = async (endpoint: URL, token: string, body: unknown) => {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) throw new Error(`Email was not accepted (${res.status}): ${(await res.text()).slice(0, 200)}`);
    return res.json() as Promise<unknown>;
  };
  // Logging also covers a send API without a token yet (a fresh instance
  // before the platform has set it). On a real (https) instance the logs are
  // read by more people than the mail, and the text holds sign-in links (a
  // superadmin's too): only who and what is logged. Locally the whole text,
  // so a developer can open the link.
  const whole = new URL(config.baseUrl).protocol !== "https:";
  const log = (message: EmailMessage): SendResult => {
    if (whole) console.log(`kamubase: email to ${message.to}: ${message.subject}\n${message.text}`);
    else console.log(`kamubase: email to ${message.to}: ${message.subject} (not sent: no send API or token; the text is not logged)`);
    return resultOf();
  };

  const send: SendEmail = async (message) => {
    checkUnsubscribe(message);
    if (override) return resultOf(await override(message));
    const endpoint = url("/v1/send");
    const token = mailToken();
    if (!endpoint || !token) return log(message);
    const out = (await post(endpoint, token, wire(message))) as { id?: string; status?: string };
    return statusResult(out.id ?? null, out.status ?? "queued");
  };

  const sendBatch: SendEmailBatch = async (messages) => {
    if (messages.length === 0) return [];
    if (messages.length > MAX_BATCH) throw new Error(`sendEmailBatch: at most ${MAX_BATCH} messages at a time`);
    const keys = messages.map((m) => m.idempotencyKey);
    if (keys.some((k) => !k) || new Set(keys).size !== keys.length) {
      throw new Error("sendEmailBatch: every message needs its own idempotencyKey");
    }
    messages.forEach(checkUnsubscribe);
    if (override) {
      const out: SendResult[] = [];
      for (const m of messages) out.push(resultOf(await override({ ...m, lane: "bulk" })));
      return out;
    }
    const endpoint = url("/v1/send-batch");
    const token = mailToken();
    if (!endpoint || !token) return messages.map(log);
    const out = (await post(endpoint, token, { messages: messages.map((m) => wire(m, "bulk")) })) as {
      messages: { id: string; status: string; idempotency_key: string }[];
    };
    const byKey = new Map(out.messages.map((m) => [m.idempotency_key, m]));
    return messages.map((m) => {
      const r = byKey.get(m.idempotencyKey!);
      if (!r) throw new Error(`sendEmailBatch: no result for ${m.idempotencyKey}`);
      return statusResult(r.id, r.status);
    });
  };

  const events: MailEvents = async (since = "0") => {
    const endpoint = url("/v1/events");
    const token = mailToken();
    if (!endpoint || !token) return null;
    endpoint.searchParams.set("since", since);
    const res = await fetchImpl(endpoint, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`Mail events were not available (${res.status})`);
    const feed = (await res.json()) as {
      events: { cursor: string | number; type: string; bounce_type: string | null; address: string; message_id: string | null; created_at: string }[];
      next_cursor: string | number;
    };
    return {
      events: feed.events.map((e) => ({
        cursor: String(e.cursor),
        type: e.type,
        bounceType: e.bounce_type,
        address: e.address,
        messageId: e.message_id ?? null,
        createdAt: e.created_at,
      })),
      nextCursor: String(feed.next_cursor),
    };
  };

  return { send, sendBatch, events };
}
