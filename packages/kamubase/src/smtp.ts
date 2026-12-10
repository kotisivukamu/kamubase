// A small SMTP submission client (RFC 5321, 3207, 4954) for the customer's
// own sending account: implicit TLS (465) or STARTTLS (587), AUTH PLAIN or
// LOGIN, one connection reused for many messages. There is no plaintext
// mode: credentials only ever travel inside TLS, and the server's
// certificate is verified against the host name.

import type { OutgoingMail, Sender } from "./mime.ts";
import { host } from "./host.ts";

// The sockets, name resolution and TLS are the host's (src/node/smtp.ts on
// Node; a browser has none and refuses with NotInPreview). What is here is
// the same everywhere.

/**
 * A failure of the transport, not of one recipient. `uncertain`: the message
 * had been handed over (the final "." of DATA, or the API request) when the
 * connection broke, so it may have been delivered; a caller that wants
 * at-most-once never sends it again. `reply` is the server's own text.
 */
export class MailTransportError extends Error {
  readonly uncertain: boolean;
  readonly reply: string | null;
  readonly code: number | null;
  constructor(message: string, o: { uncertain?: boolean; reply?: string | null; code?: number | null } = {}) {
    super(message);
    this.name = "MailTransportError";
    this.uncertain = o.uncertain ?? false;
    this.reply = o.reply ?? null;
    this.code = o.code ?? null;
  }
}

/** What happened to one message. `refused`: the server said no to this recipient for good (5xx to RCPT). */
export type DeliveryResult =
  | { status: "sent"; messageId: string; reply: string }
  | { status: "refused"; reply: string };

export interface SendHooks {
  /**
   * Called right before the point of no return (the final "." of DATA, or
   * the API request). The caller records "handed over" here; if it throws,
   * nothing is sent.
   */
  beforeCommit?(): void;
}

// ---------------------------------------------------------------- where we may connect

/** SMTP submission ports. Anything else needs the development switch. */
export const SMTP_PORTS = [25, 465, 587, 2525] as const;

/**
 * Loopback, private, link-local, carrier-grade NAT, multicast,
 * documentation and reserved IPv4 ranges; any IPv6 address outside global
 * unicast (2000::/3), and 6to4, Teredo and documentation inside it. Not a
 * place a customer's mail provider lives.
 */
export const isPrivateAddress = (ip: string): boolean => host().smtp.isPrivateAddress(ip);

/**
 * Resolves the host once and checks every address it gives; the connection
 * then goes to that checked address (a second lookup could answer
 * differently). Refuses a private address and a non-SMTP port unless
 * `allowPrivate` (the development switch) is on.
 */
export const resolveMailHost = (name: string, port: number, allowPrivate: boolean, resolve?: (host: string) => Promise<string[]>): Promise<string> =>
  host().smtp.resolveMailHost(name, port, allowPrivate, resolve);

// ---------------------------------------------------------------- the client

export interface SmtpSettings {
  host: string;
  port: number;
  /** `tls`: TLS from the first byte (port 465). `starttls`: plain, then STARTTLS before anything else (587). */
  security: "tls" | "starttls";
  username?: string;
  password?: string;
}

export interface SmtpOptions {
  /** Our name in EHLO: the instance's host name. */
  clientName: string;
  /** The development switch: private addresses and any port. */
  allowPrivate?: boolean;
  /** Extra trusted CA certificates (PEM), for tests. */
  ca?: string;
  /** Milliseconds. connect: TCP+TLS; command: each reply; data: the reply to the final ".". */
  timeouts?: { connect?: number; command?: number; data?: number };
  /** Name resolution, for tests. */
  resolve?: (host: string) => Promise<string[]>;
}

/** Lines that begin with "." get a second one (RFC 5321 4.5.2); bare LF becomes CRLF. */
export function dotStuff(data: string): string {
  return data.replace(/\r?\n/g, "\r\n").replace(/(^|\r\n)\./g, "$1..");
}

/** An open, authenticated SMTP connection. Send any number of messages, then close. */
export interface SmtpConnection {
  send(from: Sender, mail: OutgoingMail, hooks?: SendHooks): Promise<DeliveryResult>;
  close(): Promise<void>;
}

/**
 * Connects, says EHLO, upgrades with STARTTLS (refusing a server that does
 * not offer it), authenticates, and answers the connection. Every failure is
 * a MailTransportError carrying the server's reply.
 */
export const openSmtp = (settings: SmtpSettings, options: SmtpOptions): Promise<SmtpConnection> => host().smtp.open(settings, options);
