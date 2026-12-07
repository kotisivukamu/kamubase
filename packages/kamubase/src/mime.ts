// An RFC 5322 / MIME message, built by hand: the transports (SMTP, SES raw)
// send exactly these bytes. UTF-8 everywhere, quoted-printable bodies (lines
// stay under 78), RFC 2047 encoded words for non-ASCII header text.

import { randomToken } from "./crypto.ts";

export interface Sender {
  /** The From address: the customer's own sending domain. ASCII. */
  address: string;
  /** Display name; any UTF-8. */
  name?: string;
}

/** One message to one recipient, as an app hands it to its own mailer. */
export interface OutgoingMail {
  to: string;
  subject: string;
  text: string;
  html?: string;
  replyTo?: string;
  /** This recipient's own unsubscribe URL: `List-Unsubscribe` with one-click POST (RFC 8058). */
  unsubscribeUrl?: string;
  /** A `mailto:` alternative for `List-Unsubscribe`. */
  unsubscribeMailto?: string;
}

// One address, ASCII, no spaces, brackets or quotes: what goes in <...>.
const ADDRESS = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export function isMailAddress(value: unknown): value is string {
  return typeof value === "string" && value.length <= 254 && ADDRESS.test(value);
}

function checkAddress(what: string, value: string): string {
  if (!isMailAddress(value)) throw new Error(`mail: ${what} is not a plain email address`);
  return value;
}

function oneLine(what: string, value: string): string {
  // A CR or LF in a header value would start a header of the sender's choosing.
  if (/[\r\n\0]/.test(value)) throw new Error(`mail: ${what} must be one line`);
  return value;
}

const encoder = new TextEncoder();
const utf8Length = (s: string) => encoder.encode(s).length;

function base64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/** RFC 2047 B-encoded words of at most 75 characters, never splitting a character, joined by folding whitespace. */
export function encodeWords(text: string): string {
  const words: string[] = [];
  let chunk = "";
  for (const ch of text) {
    // 45 bytes of UTF-8 make 60 base64 characters: 72 with the =?UTF-8?B?...?= around them.
    if (utf8Length(chunk + ch) > 45) {
      words.push(chunk);
      chunk = "";
    }
    chunk += ch;
  }
  if (chunk || words.length === 0) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${base64(encoder.encode(w))}?=`).join("\r\n ");
}

const PRINTABLE = /^[\x20-\x7e]*$/;

/** Header text: as is when printable ASCII and short, else encoded words. */
export function headerText(text: string): string {
  return PRINTABLE.test(text) && text.length <= 900 ? text : encodeWords(text);
}

/** `Name <address>`; the name quoted (ASCII) or encoded (anything else). */
export function formatAddress(sender: Sender): string {
  const address = checkAddress("the address", sender.address);
  const name = sender.name ? oneLine("the display name", sender.name).trim() : "";
  if (!name) return address;
  const shown = PRINTABLE.test(name) ? `"${name.replace(/[\\"]/g, (c) => `\\${c}`)}"` : encodeWords(name);
  return `${shown} <${address}>`;
}

/** Quoted-printable (RFC 2045) of UTF-8 text, CRLF line ends, lines of at most 76 characters. */
export function quotedPrintable(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const bytes = encoder.encode(line);
    let current = "";
    bytes.forEach((b, i) => {
      const last = i === bytes.length - 1;
      // Printable ASCII but "=", and space or tab unless it ends the line (trailing whitespace is dropped in transit).
      const literal = (b >= 33 && b <= 126 && b !== 61) || ((b === 32 || b === 9) && !last);
      const token = literal ? String.fromCharCode(b) : `=${b.toString(16).toUpperCase().padStart(2, "0")}`;
      if (current.length + token.length > 75) {
        out.push(`${current}=`);
        current = "";
      }
      current += token;
    });
    out.push(current);
  }
  return out.join("\r\n");
}

/** RFC 5322 date-time in UTC. */
export function mailDate(when: Date): string {
  return when.toUTCString().replace(/GMT$/, "+0000");
}

export interface BuiltMessage {
  /** The whole message with CRLF line ends, not dot-stuffed. */
  data: string;
  /** Without the angle brackets. */
  messageId: string;
}

/**
 * The message as sent: From, To, Reply-To, Subject, Date, Message-ID,
 * List-Unsubscribe (+ -Post for a URL), and a text part, or text and HTML as
 * multipart/alternative. Throws on a header that could carry a line break or
 * an address that is not a plain one.
 */
export function buildMessage(from: Sender, mail: OutgoingMail, now: Date = new Date()): BuiltMessage {
  const to = checkAddress("to", mail.to);
  const domain = checkAddress("the from address", from.address).split("@")[1]!;
  const messageId = `${randomToken(16, "hex")}@${domain}`;
  const headers: string[] = [
    `From: ${formatAddress(from)}`,
    `To: ${to}`,
    ...(mail.replyTo ? [`Reply-To: ${checkAddress("replyTo", mail.replyTo)}`] : []),
    `Subject: ${headerText(oneLine("the subject", mail.subject))}`,
    `Date: ${mailDate(now)}`,
    `Message-ID: <${messageId}>`,
    "MIME-Version: 1.0",
  ];
  const unsubscribe: string[] = [];
  if (mail.unsubscribeUrl !== undefined) {
    if (!/^https?:\/\/[^\s<>]+$/.test(mail.unsubscribeUrl)) throw new Error("mail: unsubscribeUrl must be an http(s) URL");
    unsubscribe.push(`<${mail.unsubscribeUrl}>`);
  }
  if (mail.unsubscribeMailto !== undefined) {
    if (!/^mailto:[^\s<>]+$/.test(mail.unsubscribeMailto)) throw new Error("mail: unsubscribeMailto must be a mailto: URL");
    unsubscribe.push(`<${mail.unsubscribeMailto}>`);
  }
  if (unsubscribe.length) headers.push(`List-Unsubscribe: ${unsubscribe.join(", ")}`);
  if (mail.unsubscribeUrl !== undefined) headers.push("List-Unsubscribe-Post: List-Unsubscribe=One-Click");

  const part = (type: string, body: string) =>
    [`Content-Type: ${type}; charset=utf-8`, "Content-Transfer-Encoding: quoted-printable", "", quotedPrintable(body)].join("\r\n");
  let body: string;
  if (mail.html === undefined) {
    body = part("text/plain", mail.text);
  } else {
    const boundary = `=_kamubase_${randomToken(12, "hex")}`;
    headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
    body = ["", `--${boundary}`, part("text/plain", mail.text), `--${boundary}`, part("text/html", mail.html), `--${boundary}--`, ""].join("\r\n");
    return { data: `${headers.join("\r\n")}\r\n${body}`, messageId };
  }
  return { data: `${headers.join("\r\n")}\r\n${body}\r\n`, messageId };
}
