// Test helpers for the customer's own mail: an in-process SMTP server
// (STARTTLS or implicit TLS, AUTH PLAIN/LOGIN, refusals, hangs) and
// throwaway certificates made with openssl at test time (no key is
// committed). Not a test file itself.
import { execFileSync } from "node:child_process";
import { createSign } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TLSSocket, createServer as createTlsServer, type TlsOptions } from "node:tls";

export interface KeyPair {
  key: string;
  cert: string;
}

/** A self-signed certificate (also its own CA) for `cn`, with optional subjectAltName. */
export function selfSigned(cn: string, san?: string): KeyPair {
  const dir = mkdtempSync(join(tmpdir(), "kamubase-cert-"));
  const args = ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem"), "-days", "2", "-subj", `/CN=${cn}`];
  if (san) args.push("-addext", `subjectAltName=${san}`, "-addext", "basicConstraints=critical,CA:TRUE");
  execFileSync("openssl", args, { stdio: "ignore" });
  return { key: readFileSync(join(dir, "key.pem"), "utf8"), cert: readFileSync(join(dir, "cert.pem"), "utf8") };
}

export interface Received {
  from: string;
  to: string[];
  /** The message as the client meant it: dot-stuffing undone. */
  data: string;
  /** Exactly what came over the wire between DATA and the final ".". */
  raw: string;
  user: string | null;
  secure: boolean;
}

export interface FakeSmtpOptions {
  mode: "starttls" | "tls";
  tls: KeyPair;
  users?: Record<string, string>;
  /** Mechanisms offered after TLS. Default PLAIN LOGIN. */
  auth?: string[];
  offerStartTls?: boolean;
  /** Recipient -> the reply to RCPT, e.g. "550 5.1.1 No such user". */
  rcpt?: Record<string, string>;
  /** After the final ".": answer, stay silent (a hang), or drop the connection. Default answer 250. */
  afterData?: (count: number, to: string[]) => "ok" | "silent" | "drop" | string;
}

export interface FakeSmtp {
  port: number;
  received: Received[];
  /** Every line the server read, in order, with whether the connection was encrypted then. */
  transcript: { line: string; secure: boolean }[];
  connections: number;
  /** Breaks every open connection; the server goes on listening. */
  dropConnections(): void;
  close(): Promise<void>;
}

/** An SMTP server on 127.0.0.1 that speaks just enough of RFC 5321/3207/4954 for the client's tests. */
export async function fakeSmtp(o: FakeSmtpOptions): Promise<FakeSmtp> {
  const state: FakeSmtp = { port: 0, received: [], transcript: [], connections: 0, dropConnections: () => {}, close: async () => {} };
  const tlsOptions: TlsOptions = { key: o.tls.key, cert: o.tls.cert };
  const sockets = new Set<Socket>();
  const handle = (initial: Socket, startSecure: boolean) => {
    state.connections++;
    let socket: Socket = initial;
    let secure = startSecure;
    let buffer = "";
    let user: string | null = null;
    let from = "";
    let to: string[] = [];
    let inData = false;
    let raw = "";
    let authStep: null | { mech: "LOGIN"; user?: string } = null;
    const send = (line: string) => socket.write(`${line}\r\n`);
    const ehlo = () => {
      const caps = ["250-fake.test"];
      if (o.mode === "starttls" && !secure && o.offerStartTls !== false) caps.push("250-STARTTLS");
      if (secure) caps.push(`250-AUTH ${(o.auth ?? ["PLAIN", "LOGIN"]).join(" ")}`);
      caps.push("250 8BITMIME");
      socket.write(caps.join("\r\n") + "\r\n");
    };
    const onLine = (line: string) => {
      if (inData) {
        if (line === ".") {
          inData = false;
          const n = state.received.length + 1;
          const data = raw.replace(/(^|\r\n)\.\./g, "$1.");
          const verdict = o.afterData?.(n, to) ?? "ok";
          const message = { from, to, data, raw, user, secure };
          // "drop" and "silent": the server has the message (it may deliver it), the client never hears back.
          if (verdict === "ok") {
            state.received.push(message);
            send(`250 2.0.0 Ok: queued as Q${n}`);
          } else if (verdict === "drop") {
            state.received.push(message);
            socket.destroy();
          } else if (verdict === "silent") state.received.push(message);
          else send(verdict);
          from = "";
          to = [];
          raw = "";
          return;
        }
        raw += `${line}\r\n`;
        return;
      }
      state.transcript.push({ line, secure });
      if (authStep) {
        const text = Buffer.from(line, "base64").toString("utf8");
        if (authStep.user === undefined) {
          authStep.user = text;
          return send("334 UGFzc3dvcmQ6");
        }
        const ok = o.users?.[authStep.user] === text;
        if (ok) user = authStep.user;
        authStep = null;
        return send(ok ? "235 2.7.0 Authentication successful" : "535 5.7.8 Error: authentication failed: bad credentials");
      }
      const [verb = "", ...rest] = line.split(" ");
      const arg = rest.join(" ");
      switch (verb.toUpperCase()) {
        case "EHLO":
          return ehlo();
        case "STARTTLS": {
          send("220 2.0.0 Ready to start TLS");
          socket.removeAllListeners("data");
          const upgraded = new TLSSocket(socket, { isServer: true, ...tlsOptions });
          sockets.add(upgraded);
          socket = upgraded;
          secure = true;
          buffer = "";
          upgraded.on("data", onData);
          upgraded.on("error", () => {});
          return;
        }
        case "AUTH": {
          if (!secure) return send("530 5.7.0 Must issue a STARTTLS command first");
          const [mech, initial] = arg.split(" ");
          if (mech?.toUpperCase() === "PLAIN" && initial) {
            const [, u, p] = Buffer.from(initial, "base64").toString("utf8").split("\0");
            const ok = !!u && o.users?.[u] === p;
            if (ok) user = u!;
            return send(ok ? "235 2.7.0 Authentication successful" : "535 5.7.8 Error: authentication failed: bad credentials");
          }
          if (mech?.toUpperCase() === "LOGIN") {
            authStep = { mech: "LOGIN" };
            return send("334 VXNlcm5hbWU6");
          }
          return send("504 5.5.4 Unrecognized authentication type");
        }
        case "MAIL":
          if (o.users && !user) return send("530 5.7.0 Authentication required");
          from = /<(.*)>/.exec(arg)?.[1] ?? "";
          return send("250 2.1.0 Ok");
        case "RCPT": {
          const addr = /<(.*)>/.exec(arg)?.[1] ?? "";
          const answer = o.rcpt?.[addr];
          if (answer) return send(answer);
          to.push(addr);
          return send("250 2.1.5 Ok");
        }
        case "DATA":
          inData = true;
          raw = "";
          return send("354 End data with <CR><LF>.<CR><LF>");
        case "RSET":
          from = "";
          to = [];
          return send("250 2.0.0 Ok");
        case "QUIT":
          send("221 2.0.0 Bye");
          return socket.end();
        default:
          return send("502 5.5.2 Error: command not recognized");
      }
    };
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let at: number;
      while ((at = buffer.indexOf("\r\n")) !== -1) {
        const line = buffer.slice(0, at);
        buffer = buffer.slice(at + 2);
        onLine(line);
      }
    };
    socket.on("data", onData);
    socket.on("error", () => {});
    send("220 fake.test ESMTP");
  };
  const server: Server =
    o.mode === "tls"
      ? createTlsServer(tlsOptions, (s) => {
          sockets.add(s);
          handle(s, true);
        })
      : createServer((s) => {
          sockets.add(s);
          handle(s, false);
        });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  state.port = (server.address() as { port: number }).port;
  state.dropConnections = () => {
    for (const s of sockets) s.destroy();
    sockets.clear();
  };
  state.close = () =>
    new Promise<void>((resolve) => {
      for (const s of sockets) s.destroy();
      server.close(() => resolve());
    });
  return state;
}

/** The decoded text of a quoted-printable part, for asserting on what the reader sees. */
export function decodeQp(text: string): string {
  const bytes: number[] = [];
  const joined = text.replace(/=\r\n/g, "");
  for (let i = 0; i < joined.length; i++) {
    if (joined[i] === "=" && /^[0-9A-F]{2}$/.test(joined.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(joined.charCodeAt(i));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

// ---------------------------------------------------------------- SNS

export const CERT_URL = "https://sns.eu-north-1.amazonaws.com/SimpleNotificationService-0000.pem";
export const TOPIC = "arn:aws:sns:eu-north-1:123456789012:news-feedback";

/** An SNS HTTP delivery signed with `key` as SNS signs (version 1 SHA1, 2 SHA256). */
export function signedSns(key: string, fields: Record<string, string>, version: "1" | "2" = "2", stringToSign?: (m: Record<string, string>) => string): string {
  const m: Record<string, string> = { SignatureVersion: version, SigningCertURL: CERT_URL, Timestamp: new Date().toISOString(), TopicArn: TOPIC, MessageId: `m-${Math.random().toString(36).slice(2)}`, ...fields };
  const signer = createSign(version === "1" ? "RSA-SHA1" : "RSA-SHA256");
  signer.update(stringToSign ? stringToSign(m) : snsText(m));
  m.Signature = signer.sign(key, "base64");
  return JSON.stringify(m);
}

/** SNS's string to sign, written out here independently of the library's. */
function snsText(m: Record<string, string>): string {
  const fields =
    m.Type === "Notification"
      ? ["Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type"]
      : ["Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type"];
  return fields.filter((f) => m[f] !== undefined).map((f) => `${f}\n${m[f]}\n`).join("");
}
