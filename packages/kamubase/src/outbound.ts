// The customer's own sending account, for an app's mass mail (a
// newsletter): its reputation, its volume, its provider. The platform's mail
// service (`app.sendEmail`) stays for the instance's own small mail (sign-in
// links, invites). Two transports today, SMTP and Amazon SES's API; each is
// a `MailTransport`, so a provider preset or API is one more case here.
//
// Credentials are the instance's secrets (env KB_SECRET_<NAME>), read by
// these names at each use. Customers enter them in the platform's dashboard; the
// platform reserves KAMUBASE_, KAMUNEWS_, AWS_ and the like for itself, so
// the names are plain and library-wide.

import { AwsV4Signer } from "aws4fetch";
import { buildMessage, isMailAddress, type OutgoingMail, type Sender } from "./mime.ts";
import { sha256Hex } from "./crypto.ts";
import { type DeliveryResult, MailTransportError, openSmtp, type SendHooks, type SmtpOptions } from "./smtp.ts";

export const MAIL_SECRETS = {
  smtpPassword: "SMTP_PASSWORD",
  sesAccessKeyId: "SES_ACCESS_KEY_ID",
  sesSecretAccessKey: "SES_SECRET_ACCESS_KEY",
} as const;

export type TransportSettings =
  | {
      kind: "smtp";
      host: string;
      port: number;
      /** `tls` (465) or `starttls` (587). There is no unencrypted mode. */
      security: "tls" | "starttls";
      /** Empty: no AUTH (a relay that knows the instance otherwise). With a name, the password is the secret SMTP_PASSWORD. */
      username: string;
    }
  | {
      kind: "ses";
      /** e.g. eu-north-1. Keys: the secrets SES_ACCESS_KEY_ID and SES_SECRET_ACCESS_KEY. */
      region: string;
    };

/**
 * The SMTP password was not sent: this host, port and user name are not the
 * ones a superadmin confirmed for it (control plane, Settings). Nothing
 * connected; the attempt is waiting there for a confirmation.
 */
export class MailServerNotConfirmedError extends MailTransportError {
  readonly server: { host: string; port: number; username: string };
  constructor(server: { host: string; port: number; username: string }) {
    super(
      `The SMTP server ${server.host}:${server.port} (user ${server.username}) is not confirmed for ${MAIL_SECRETS.smtpPassword}: a superadmin must confirm it in the control panel (Settings) before the password is sent there`,
    );
    this.name = "MailServerNotConfirmedError";
    this.server = server;
  }
}

export interface MailSession {
  /** One message. A `refused` result is this recipient only; a thrown `MailTransportError` stops the batch. */
  send(mail: OutgoingMail, hooks?: SendHooks): Promise<DeliveryResult>;
  close(): Promise<void>;
}

export interface OwnMailer {
  /** The secret names this transport reads, and whether each is set. Never a value. */
  secrets(): { name: string; set: boolean }[];
  /** What is missing before anything can be sent (a secret, a setting), or null. */
  problem(): string | null;
  /**
   * Changes when the settings, the From address (not its display name) or
   * any of the secrets change: an app stores it after a successful test and compares it
   * before sending (a test is only proof for what it tested).
   */
  fingerprint(): Promise<string>;
  /**
   * For SMTP with a user name: the server the password would go to, and
   * whether a superadmin confirmed it for the secret. Null when no secret
   * goes to a server the settings name (SES's endpoint follows from the region).
   */
  server(): { host: string; port: number; username: string; confirmed: boolean } | null;
  /** A connection (SMTP) or a client (SES) for a batch. Errors are `MailTransportError`s with the provider's text, secrets removed. */
  open(): Promise<MailSession>;
  /** `open`, one message, `close`. */
  send(mail: OutgoingMail, hooks?: SendHooks): Promise<DeliveryResult>;
}

export interface OwnMailerDeps {
  find(name: string): string | undefined;
  /**
   * A short value that changes with the secret's value and never reveals it
   * (a keyed hash), for the fingerprint. Undefined when the secret is not set.
   */
  secretVersion(name: string): string | undefined;
  fetch: typeof fetch;
  smtp: SmtpOptions;
  /** Whether a superadmin confirmed this server for the secret (mailservers.ts). */
  serverConfirmed(secret: string, server: { host: string; port: number; username: string }): boolean;
  /** Records an attempt at an unconfirmed server, for the control plane to show. */
  requestServer(secret: string, server: { host: string; port: number; username: string }): void;
}

const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;

export function transportProblem(settings: TransportSettings, from: Sender): string | null {
  if (!isMailAddress(from.address)) return "The From address is missing or not a plain email address";
  if (settings.kind === "smtp") {
    if (!settings.host) return "The SMTP server is missing";
    if (!Number.isInteger(settings.port) || settings.port < 1 || settings.port > 65535) return "The SMTP port is not a port";
  } else if (!REGION.test(settings.region)) return "The SES region is missing or not a region (e.g. eu-north-1)";
  return null;
}

/** Every way a secret might show up in a provider's answer, replaced. */
function redactor(values: string[]): (text: string) => string {
  const needles = values
    .filter((v) => v.length >= 4)
    .flatMap((v) => [v, btoa(String.fromCharCode(...new TextEncoder().encode(v))), encodeURIComponent(v)]);
  return (text) => needles.reduce((t, n) => t.split(n).join("[secret]"), text);
}

function scrub(err: unknown, redact: (t: string) => string): Error {
  if (err instanceof MailTransportError) {
    return new MailTransportError(redact(err.message), { uncertain: err.uncertain, reply: err.reply === null ? null : redact(err.reply), code: err.code });
  }
  const e = err as Error;
  return new MailTransportError(redact(e?.message ?? String(err)));
}

export function createOwnMailer(settings: TransportSettings, from: Sender, deps: OwnMailerDeps): OwnMailer {
  const secretNames =
    settings.kind === "smtp" ? (settings.username ? [MAIL_SECRETS.smtpPassword] : []) : [MAIL_SECRETS.sesAccessKeyId, MAIL_SECRETS.sesSecretAccessKey];
  const problem = () => {
    const p = transportProblem(settings, from);
    if (p) return p;
    const missing = secretNames.filter((n) => deps.find(n) === undefined);
    return missing.length ? `The secret${missing.length > 1 ? "s" : ""} ${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} not set (set in the Kotisivukamu dashboard)` : null;
  };
  // The server the SMTP password goes to; it must be the one confirmed for it.
  const target = settings.kind === "smtp" && settings.username ? { host: settings.host.trim().toLowerCase(), port: settings.port, username: settings.username } : null;
  const values = () => secretNames.map((n) => deps.find(n)).filter((v): v is string => v !== undefined);

  const openRaw = async (): Promise<MailSession> => {
    const p = problem();
    if (p) throw new MailTransportError(p);
    if (target && !deps.serverConfirmed(MAIL_SECRETS.smtpPassword, target)) {
      deps.requestServer(MAIL_SECRETS.smtpPassword, target);
      throw new MailServerNotConfirmedError(target);
    }
    if (settings.kind === "smtp") {
      const conn = await openSmtp(
        { host: settings.host, port: settings.port, security: settings.security, username: settings.username || undefined, password: settings.username ? deps.find(MAIL_SECRETS.smtpPassword) : undefined },
        deps.smtp,
      );
      return { send: (mail, hooks) => conn.send(from, mail, hooks), close: () => conn.close() };
    }
    const keys = { accessKeyId: deps.find(MAIL_SECRETS.sesAccessKeyId)!, secretAccessKey: deps.find(MAIL_SECRETS.sesSecretAccessKey)! };
    return { send: (mail, hooks) => sendSes(settings.region, keys, from, mail, hooks ?? {}, deps.fetch), close: async () => {} };
  };

  const open = async (): Promise<MailSession> => {
    const redact = redactor(values());
    let session: MailSession;
    try {
      session = await openRaw();
    } catch (err) {
      if (err instanceof MailServerNotConfirmedError) throw err;
      throw scrub(err, redact);
    }
    return {
      async send(mail, hooks) {
        try {
          const r = await session.send(mail, hooks);
          return { ...r, reply: redact(r.reply) };
        } catch (err) {
          throw scrub(err, redact);
        }
      },
      close: () => session.close(),
    };
  };

  return {
    secrets: () => secretNames.map((name) => ({ name, set: deps.find(name) !== undefined })),
    problem,
    server: () => (target ? { ...target, confirmed: deps.serverConfirmed(MAIL_SECRETS.smtpPassword, target) } : null),
    fingerprint: () => sha256Hex(JSON.stringify([settings, from.address, secretNames.map((n) => [n, deps.secretVersion(n) ?? null])])),
    open,
    async send(mail, hooks) {
      const session = await open();
      try {
        return await session.send(mail, hooks);
      } finally {
        await session.close();
      }
    },
  };
}

// ---------------------------------------------------------------- Amazon SES (API v2, SigV4)

export interface AwsKeys {
  accessKeyId: string;
  secretAccessKey: string;
}

/** A SigV4-signed request (aws4fetch). `datetime` (`YYYYMMDDTHHMMSSZ`) is for tests against known vectors. */
export async function signAwsRequest(
  request: { method: string; url: string; headers?: Record<string, string>; body?: string },
  o: AwsKeys & { service: string; region: string; datetime?: string },
): Promise<{ url: string; headers: Headers }> {
  const signer = new AwsV4Signer({
    method: request.method,
    url: request.url,
    headers: request.headers,
    body: request.body,
    accessKeyId: o.accessKeyId,
    secretAccessKey: o.secretAccessKey,
    service: o.service,
    region: o.region,
    datetime: o.datetime,
  });
  const signed = await signer.sign();
  return { url: signed.url.toString(), headers: signed.headers };
}

/**
 * One message through SES's SendEmail with the raw MIME, so the headers
 * (List-Unsubscribe and the rest) are exactly the SMTP path's. The request
 * is the point of no return: a network failure or a 5xx after it started
 * is uncertain, a 4xx is a refusal of the whole send.
 */
async function sendSes(region: string, keys: AwsKeys, from: Sender, mail: OutgoingMail, hooks: SendHooks, fetchImpl: typeof fetch): Promise<DeliveryResult> {
  const built = buildMessage(from, mail);
  const bytes = new TextEncoder().encode(built.data);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  const body = JSON.stringify({ Content: { Raw: { Data: btoa(binary) } } });
  const signed = await signAwsRequest(
    { method: "POST", url: `https://email.${region}.amazonaws.com/v2/email/outbound-emails`, headers: { "content-type": "application/json" }, body },
    { ...keys, service: "ses", region },
  );
  hooks.beforeCommit?.();
  let res: Response;
  try {
    res = await fetchImpl(signed.url, { method: "POST", headers: signed.headers, body, signal: AbortSignal.timeout(30_000) });
  } catch (err) {
    throw new MailTransportError(`SES did not answer (${(err as Error).name === "TimeoutError" ? "timed out" : (err as Error).message}): the message may or may not have been sent`, { uncertain: true });
  }
  const text = await res.text().catch(() => "");
  let json: { MessageId?: string; message?: string; Message?: string } = {};
  try {
    json = JSON.parse(text);
  } catch {
    // Not JSON: the status says enough.
  }
  if (!res.ok) {
    const reason = `SES ${res.status}${res.headers.get("x-amzn-errortype") ? ` ${res.headers.get("x-amzn-errortype")!.split(":")[0]}` : ""}: ${json.message ?? json.Message ?? text.slice(0, 300)}`;
    throw new MailTransportError(reason, { uncertain: res.status >= 500, reply: reason, code: res.status });
  }
  return { status: "sent", messageId: json.MessageId ?? built.messageId, reply: `SES ${res.status} ${json.MessageId ?? ""}`.trim() };
}
