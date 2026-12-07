// What comes back from the customer's own provider, and what can be checked
// about their sending domain. Amazon SES reports bounces and complaints
// through an SNS topic that POSTs to the instance; plain SMTP has no
// feedback channel (a bounce mailbox read over IMAP/POP, or another
// provider's webhook, would be a second source producing the same
// `MailEvent`s).

import { verify, X509Certificate } from "node:crypto";
import type { MailEvent } from "./email.ts";

export interface SnsMessage {
  Type: "Notification" | "SubscriptionConfirmation" | "UnsubscribeConfirmation";
  MessageId: string;
  TopicArn: string;
  Subject?: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: "1" | "2";
  Signature: string;
  SigningCertURL: string;
  SubscribeURL?: string;
  Token?: string;
}

/** Only Amazon SNS's own certificate host, over https, a .pem file. */
const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;

function snsUrl(raw: unknown, what: string): URL {
  let url: URL;
  try {
    url = new URL(String(raw));
  } catch {
    throw new Error(`SNS: ${what} is not a URL`);
  }
  if (url.protocol !== "https:" || !SNS_HOST.test(url.hostname) || url.port !== "" || url.username || url.password) {
    throw new Error(`SNS: ${what} is not an Amazon SNS address`);
  }
  return url;
}

const SIGNED_FIELDS = {
  Notification: ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"],
  SubscriptionConfirmation: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
  UnsubscribeConfirmation: ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"],
} as const;

/** The text SNS signed: each present field as "Name\nvalue\n", in this order. */
export function snsStringToSign(m: Record<string, unknown>): string {
  const fields = SIGNED_FIELDS[m.Type as keyof typeof SIGNED_FIELDS];
  if (!fields) throw new Error("SNS: unknown message type");
  return fields
    .filter((f) => m[f] !== undefined)
    .map((f) => `${f}\n${String(m[f])}\n`)
    .join("");
}

/** Certificates kept, least recently used first out. SNS signs with one per region, renewed rarely. */
const CERTS_KEPT = 20;
/** Certificate downloads per hour for the whole process: a flood of messages naming new certificate URLs costs at most this many fetches. */
export const SNS_CERT_FETCHES_PER_HOUR = 20;
/** A message older than this (its signed Timestamp) is refused: SNS retries an HTTP delivery for an hour at most. */
export const SNS_MAX_AGE_SECONDS = 3600;
const certs = new Map<string, { pem: string; at: number }>();
const fetchedAt: number[] = [];

export interface SnsOptions {
  fetch?: typeof fetch;
  now?: () => Date;
  /**
   * The topic the caller takes messages for. A message for any other topic
   * is refused before anything is downloaded (verifySnsMessage).
   */
  topicArn?: string;
}

/**
 * Parses an SNS HTTP(S) delivery and verifies its signature (SignatureVersion
 * 1 = RSA-SHA1, 2 = RSA-SHA256) with the certificate at SigningCertURL,
 * which must be https on an `sns.<region>.amazonaws.com` host (TLS to that
 * host is the trust anchor, as AWS documents) and currently valid. Throws
 * when anything is off; answers the message otherwise. Certificates are
 * kept in memory for a day (the CERTS_KEPT most recently used), and at most
 * SNS_CERT_FETCHES_PER_HOUR are downloaded per hour. With `topicArn`, a
 * message for another topic is refused before any download. A message whose
 * signed Timestamp is more than SNS_MAX_AGE_SECONDS old (or more than five
 * minutes ahead) is refused: a captured message cannot be replayed later.
 */
export async function verifySnsMessage(body: string, options: SnsOptions = {}): Promise<SnsMessage> {
  if (body.length > 256 * 1024) throw new Error("SNS: message too large");
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(body);
  } catch {
    throw new Error("SNS: not JSON");
  }
  if (typeof m !== "object" || m === null) throw new Error("SNS: not an object");
  for (const f of ["Type", "MessageId", "TopicArn", "Message", "Timestamp", "Signature", "SigningCertURL", "SignatureVersion"]) {
    if (typeof m[f] !== "string") throw new Error(`SNS: ${f} is missing`);
  }
  const algorithm = m.SignatureVersion === "1" ? "RSA-SHA1" : m.SignatureVersion === "2" ? "RSA-SHA256" : null;
  if (!algorithm) throw new Error("SNS: unknown SignatureVersion");
  const certUrl = snsUrl(m.SigningCertURL, "SigningCertURL");
  if (!certUrl.pathname.endsWith(".pem")) throw new Error("SNS: SigningCertURL is not a certificate");
  if (options.topicArn !== undefined && m.TopicArn !== options.topicArn) throw new Error(`SNS: a message for ${String(m.TopicArn).slice(0, 300)}, not the expected topic`);
  const now = options.now?.() ?? new Date();
  const sent = Date.parse(String(m.Timestamp));
  if (!Number.isFinite(sent)) throw new Error("SNS: Timestamp is not a time");
  if (now.getTime() - sent > SNS_MAX_AGE_SECONDS * 1000 || sent - now.getTime() > 5 * 60 * 1000) throw new Error("SNS: message too old or from the future");
  let cached = certs.get(certUrl.href);
  if (cached) {
    // Most recently used last.
    certs.delete(certUrl.href);
    certs.set(certUrl.href, cached);
  }
  if (!cached || now.getTime() - cached.at > 24 * 3600 * 1000) {
    while (fetchedAt.length && fetchedAt[0]! <= now.getTime() - 3600 * 1000) fetchedAt.shift();
    if (fetchedAt.length >= SNS_CERT_FETCHES_PER_HOUR) throw new Error("SNS: too many certificate downloads, try later");
    fetchedAt.push(now.getTime());
    const res = await (options.fetch ?? fetch)(certUrl.href, { signal: AbortSignal.timeout(10_000), redirect: "error" });
    if (!res.ok) throw new Error(`SNS: certificate download failed (${res.status})`);
    const pem = await res.text();
    if (pem.length > 20_000) throw new Error("SNS: certificate too large");
    cached = { pem, at: now.getTime() };
    certs.delete(certUrl.href);
    certs.set(certUrl.href, cached);
    while (certs.size > CERTS_KEPT) certs.delete(certs.keys().next().value!);
  }
  const cert = new X509Certificate(cached.pem);
  if (now < new Date(cert.validFrom) || now > new Date(cert.validTo)) throw new Error("SNS: certificate is not valid now");
  const ok = verify(algorithm, new TextEncoder().encode(snsStringToSign(m)), cert.publicKey, Buffer.from(String(m.Signature), "base64"));
  if (!ok) throw new Error("SNS: bad signature");
  if (m.Type !== "Notification") snsUrl(m.SubscribeURL, "SubscribeURL");
  return m as unknown as SnsMessage;
}

/**
 * Confirms a verified SubscriptionConfirmation by GETting its SubscribeURL,
 * which must be Amazon SNS's own. The caller decides first whether the
 * topic is one it wants (an attacker can make a real topic too).
 */
export async function confirmSnsSubscription(m: SnsMessage, options: SnsOptions = {}): Promise<void> {
  if (m.Type !== "SubscriptionConfirmation") throw new Error("SNS: not a subscription confirmation");
  const url = snsUrl(m.SubscribeURL, "SubscribeURL");
  const res = await (options.fetch ?? fetch)(url.href, { signal: AbortSignal.timeout(10_000), redirect: "error" });
  if (!res.ok) throw new Error(`SNS: confirming the subscription failed (${res.status})`);
}

/**
 * The bounces and complaints in a verified SES notification (identity
 * notifications' `notificationType`, or event publishing's `eventType`), as
 * the platform's own `MailEvent`s. Anything else (deliveries, sends) gives
 * none.
 */
export function sesFeedbackEvents(m: SnsMessage): MailEvent[] {
  if (m.Type !== "Notification") return [];
  let n: Record<string, any>;
  try {
    n = JSON.parse(m.Message);
  } catch {
    return [];
  }
  const kind = n?.notificationType ?? n?.eventType;
  const messageId = typeof n?.mail?.messageId === "string" ? n.mail.messageId : null;
  const list = (xs: unknown) => (Array.isArray(xs) ? xs : []).map((r) => r?.emailAddress).filter((a): a is string => typeof a === "string");
  if (kind === "Bounce") {
    const t = String(n.bounce?.bounceType ?? "").toLowerCase();
    const bounceType = t === "permanent" || t === "transient" ? t : "undetermined";
    return list(n.bounce?.bouncedRecipients).map((address) => ({
      cursor: m.MessageId,
      type: "bounce",
      bounceType,
      address,
      messageId,
      createdAt: String(n.bounce?.timestamp ?? m.Timestamp),
    }));
  }
  if (kind === "Complaint") {
    return list(n.complaint?.complainedRecipients).map((address) => ({
      cursor: m.MessageId,
      type: "complaint",
      bounceType: null,
      address,
      messageId,
      createdAt: String(n.complaint?.timestamp ?? m.Timestamp),
    }));
  }
  return [];
}

// ---------------------------------------------------------------- the sending domain's DNS

export interface SenderDomainCheck {
  domain: string;
  /** The v=spf1 record, or null. */
  spf: string | null;
  /** The v=DMARC1 record at _dmarc, or null. */
  dmarc: string | null;
  /** The DKIM selectors that answered with a key (TXT with p= or a CNAME to one). */
  dkim: string[];
  /** The selectors tried. */
  selectors: string[];
}

/** Selectors common providers use; SES's own are random, so the person may name theirs. */
export const COMMON_DKIM_SELECTORS = ["default", "selector1", "selector2", "google", "k1", "k2", "s1", "s2", "mail", "dkim", "smtp", "mandrill", "mxvault", "zoho"];

const DOMAIN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/**
 * SPF, DMARC and DKIM of a sending domain, looked up over DNS-over-HTTPS
 * (Cloudflare's JSON API), so no resolver of the instance's network is
 * asked anything. Fails with an error when the lookup itself fails.
 */
export async function checkSenderDomain(domain: string, options: { fetch?: typeof fetch; selectors?: string[] } = {}): Promise<SenderDomainCheck> {
  const d = domain.trim().toLowerCase();
  if (!DOMAIN.test(d)) throw new Error(`${domain} is not a domain`);
  const f = options.fetch ?? fetch;
  const txt = async (name: string): Promise<string[]> => {
    const url = new URL("https://cloudflare-dns.com/dns-query");
    url.searchParams.set("name", name);
    url.searchParams.set("type", "TXT");
    const res = await f(url.href, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok) throw new Error(`DNS lookup failed (${res.status})`);
    const json = (await res.json()) as { Status: number; Answer?: { type: number; data: string }[] };
    if (json.Status !== 0 && json.Status !== 3) throw new Error(`DNS lookup failed (status ${json.Status})`);
    // TXT data is one or more quoted strings; joined they are the record.
    return (json.Answer ?? []).filter((a) => a.type === 16).map((a) => a.data.replace(/^"|"$/g, "").split(/"\s*"/).join(""));
  };
  const selectors = [...new Set((options.selectors ?? COMMON_DKIM_SELECTORS).map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z0-9][a-z0-9._-]{0,62}$/.test(s)))].slice(0, 20);
  const [root, dmarc, ...keys] = await Promise.all([txt(d), txt(`_dmarc.${d}`), ...selectors.map((s) => txt(`${s}._domainkey.${d}`))]);
  return {
    domain: d,
    spf: root.find((r) => /^v=spf1(\s|$)/i.test(r)) ?? null,
    dmarc: dmarc.find((r) => /^v=DMARC1(;|\s|$)/i.test(r)) ?? null,
    dkim: selectors.filter((_, i) => keys[i]!.some((r) => /(^|;)\s*p=[A-Za-z0-9+/]/.test(r))),
    selectors,
  };
}
