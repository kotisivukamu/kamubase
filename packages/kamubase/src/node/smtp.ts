// The SMTP client's Node half (see ../smtp.ts): name resolution, the
// address checks, TCP and TLS sockets and the protocol over them.

import { lookup } from "node:dns/promises";
import { BlockList, isIP, type Socket, connect as tcpConnect } from "node:net";
import { connect as tlsConnect, type TLSSocket } from "node:tls";
import { buildMessage } from "../mime.ts";
import { dotStuff, MailTransportError, SMTP_PORTS, type SmtpConnection, type SmtpOptions, type SmtpSettings } from "../smtp.ts";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15],
  ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");
// IPv6 is an allow-list: only global unicast (2000::/3) can be a mail
// server, which leaves out loopback, unspecified, IPv4-compatible
// (`::a.b.c.d`) and IPv4-mapped (`::ffff:a.b.c.d`) forms, NAT64, unique-local
// (Fly's 6PN `fdaa::/16`), link-local and multicast. Inside it, the
// ranges that embed or tunnel to another address or are not routed:
const globalUnicast = new BlockList();
globalUnicast.addSubnet("2000::", 3, "ipv6");
const blocked6 = new BlockList();
for (const [net, bits] of [
  // IETF protocol assignments (Teredo 2001::/32 among them), documentation, 6to4, the newer documentation block.
  ["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20],
] as const) blocked6.addSubnet(net, bits, "ipv6");

/**
 * Loopback, private, link-local, carrier-grade NAT, multicast,
 * documentation and reserved IPv4 ranges; any IPv6 address outside global
 * unicast (2000::/3), and 6to4, Teredo and documentation inside it. Not a
 * place a customer's mail provider lives.
 */
export function isPrivateAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 0) return true;
  if (family === 4) return blocked.check(ip, "ipv4");
  return !globalUnicast.check(ip, "ipv6") || blocked6.check(ip, "ipv6");
}

/**
 * Resolves the host once and checks every address it gives; the connection
 * then goes to that checked address (a second lookup could answer
 * differently). Refuses a private address and a non-SMTP port unless
 * `allowPrivate` (the development switch) is on.
 */
export async function resolveMailHost(
  host: string,
  port: number,
  allowPrivate: boolean,
  resolve: (host: string) => Promise<string[]> = async (h) => (await lookup(h, { all: true, verbatim: true })).map((a) => a.address),
): Promise<string> {
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host) && isIP(host) === 0) throw new MailTransportError(`"${host}" is not a host name`);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new MailTransportError(`${port} is not a port`);
  if (!allowPrivate && !(SMTP_PORTS as readonly number[]).includes(port)) {
    throw new MailTransportError(`Port ${port} is not an SMTP port (${SMTP_PORTS.join(", ")})`);
  }
  let addresses: string[];
  try {
    addresses = isIP(host) ? [host] : await resolve(host);
  } catch (err) {
    throw new MailTransportError(`Could not find ${host}: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`);
  }
  if (addresses.length === 0) throw new MailTransportError(`Could not find ${host}`);
  if (!allowPrivate) {
    const bad = addresses.find(isPrivateAddress);
    if (bad) throw new MailTransportError(`${host} is a private or local address (${bad}); mail goes only to public servers`);
  }
  // A name with both families (every "localhost", many providers) goes to
  // its IPv4 address: the one every mail provider serves and the one a
  // server bound to 127.0.0.1 answers on. IPv6-only names still work.
  return addresses.find((a) => isIP(a) === 4) ?? addresses[0]!;
}

interface Reply {
  code: number;
  text: string;
  lines: string[];
}

const DEFAULT_TIMEOUTS = { connect: 15_000, command: 30_000, data: 120_000 };

class Wire {
  private socket: Socket | TLSSocket;
  private buffer = "";
  private replies: Reply[] = [];
  private waiter: { resolve(r: Reply): void; reject(e: Error): void } | null = null;
  private failure: Error | null = null;
  private pending: string[] = [];
  private readonly onData = (chunk: Buffer) => this.take(chunk.toString("utf8"));
  private readonly onError = (err: Error) => this.fail(new MailTransportError(`Connection error: ${(err as NodeJS.ErrnoException).code ?? err.message}`));
  private readonly onClose = () => this.fail(new MailTransportError("The server closed the connection"));

  constructor(socket: Socket | TLSSocket) {
    this.socket = socket;
    this.attach(socket);
  }

  private attach(socket: Socket | TLSSocket) {
    socket.on("data", this.onData);
    socket.on("error", this.onError);
    socket.on("close", this.onClose);
  }

  private detach(socket: Socket | TLSSocket) {
    socket.off("data", this.onData);
    socket.off("error", this.onError);
    socket.off("close", this.onClose);
  }

  private take(text: string) {
    this.buffer += text;
    if (this.buffer.length > 1_000_000) return this.fail(new MailTransportError("The server sent too much"));
    let at: number;
    while ((at = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, at).replace(/\r$/, "");
      this.buffer = this.buffer.slice(at + 1);
      this.pending.push(line);
      const m = /^(\d{3})([ -]|$)/.exec(line);
      if (!m) return this.fail(new MailTransportError(`The server's answer is not SMTP: ${line.slice(0, 200)}`));
      if (m[2] !== "-") {
        const lines = this.pending.map((l) => l.slice(4));
        this.pending = [];
        const reply = { code: Number(m[1]), text: `${m[1]} ${lines.join(" / ")}`.trim(), lines };
        if (this.waiter) {
          const w = this.waiter;
          this.waiter = null;
          w.resolve(reply);
        } else this.replies.push(reply);
      }
    }
  }

  private fail(err: Error) {
    if (this.failure) return;
    this.failure = err;
    if (this.waiter) {
      const w = this.waiter;
      this.waiter = null;
      w.reject(err);
    }
    this.socket.destroy();
  }

  read(timeoutMs: number, what: string): Promise<Reply> {
    const ready = this.replies.shift();
    if (ready) return Promise.resolve(ready);
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new MailTransportError(`The server did not answer in ${Math.round(timeoutMs / 1000)} s (${what})`)), timeoutMs);
      this.waiter = {
        resolve: (r) => {
          clearTimeout(timer);
          resolve(r);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
    });
  }

  write(text: string) {
    if (this.failure) throw this.failure;
    this.socket.write(text);
  }

  get broken() {
    return this.failure !== null;
  }

  /** Swaps the plain socket for TLS over it (STARTTLS). */
  async upgrade(servername: string | undefined, ca: string | undefined, timeoutMs: number) {
    const plain = this.socket as Socket;
    this.detach(plain);
    const secure = tlsConnect({ socket: plain, servername, ca, minVersion: "TLSv1.2" });
    await waitSecure(secure, timeoutMs);
    this.socket = secure;
    this.attach(secure);
  }

  destroy() {
    this.failure ??= new MailTransportError("Closed");
    this.socket.destroy();
  }

  end() {
    this.socket.end();
  }
}

function waitSecure(socket: TLSSocket, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new MailTransportError(`TLS did not start in ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    socket.once("secureConnect", () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      reject(new MailTransportError(`TLS failed: ${(err as NodeJS.ErrnoException).code ?? err.message}`));
    });
  });
}

function waitConnect(socket: Socket, timeoutMs: number, event: "connect" | "secureConnect"): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new MailTransportError(`Could not connect in ${Math.round(timeoutMs / 1000)} s`));
    }, timeoutMs);
    socket.once(event, () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      const code = (err as NodeJS.ErrnoException).code;
      const network = code !== undefined && /^E(CONN|HOST|NET|TIMEDOUT|NOTFOUND|AI_|PIPE)/.test(code);
      reject(new MailTransportError(event === "secureConnect" && !network ? `TLS failed: ${code ?? err.message}` : `Could not connect: ${code ?? err.message}`));
    });
  });
}

const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/**
 * Connects, says EHLO, upgrades with STARTTLS (refusing a server that does
 * not offer it), authenticates, and answers the connection. Every failure is
 * a MailTransportError carrying the server's reply.
 */
export async function openSmtp(settings: SmtpSettings, options: SmtpOptions): Promise<SmtpConnection> {
  const t = { ...DEFAULT_TIMEOUTS, ...options.timeouts };
  const address = await resolveMailHost(settings.host, settings.port, options.allowPrivate ?? false, options.resolve);
  const servername = isIP(settings.host) ? undefined : settings.host;
  let socket: Socket;
  if (settings.security === "tls") {
    socket = tlsConnect({ host: address, port: settings.port, servername, ca: options.ca, minVersion: "TLSv1.2" });
    await waitConnect(socket, t.connect, "secureConnect");
  } else {
    socket = tcpConnect({ host: address, port: settings.port });
    await waitConnect(socket, t.connect, "connect");
  }
  const wire = new Wire(socket);
  const expect = async (what: string, ok: (code: number) => boolean, timeout = t.command) => {
    const reply = await wire.read(timeout, what);
    if (!ok(reply.code)) throw new MailTransportError(`The server refused ${what}: ${reply.text}`, { reply: reply.text, code: reply.code });
    return reply;
  };
  const command = async (line: string, what: string, ok: (code: number) => boolean) => {
    wire.write(`${line}\r\n`);
    return expect(what, ok);
  };
  try {
    await expect("the connection", (c) => c === 220);
    let ehlo = await command(`EHLO ${options.clientName}`, "EHLO", (c) => c === 250);
    if (settings.security === "starttls") {
      if (!ehlo.lines.some((l) => /^STARTTLS\b/i.test(l))) {
        throw new MailTransportError("The server does not offer STARTTLS; nothing is sent over an unencrypted connection");
      }
      await command("STARTTLS", "STARTTLS", (c) => c === 220);
      await wire.upgrade(servername, options.ca, t.connect);
      ehlo = await command(`EHLO ${options.clientName}`, "EHLO", (c) => c === 250);
    }
    if (settings.username) {
      if (!settings.password) throw new MailTransportError("The SMTP password is not set");
      const auth = ehlo.lines.find((l) => /^AUTH[ =]/i.test(l))?.slice(5).toUpperCase().split(/\s+/) ?? [];
      if (auth.includes("PLAIN")) {
        await command(`AUTH PLAIN ${b64(`\0${settings.username}\0${settings.password}`)}`, "the user name or password", (c) => c === 235);
      } else if (auth.includes("LOGIN")) {
        await command("AUTH LOGIN", "AUTH LOGIN", (c) => c === 334);
        await command(b64(settings.username), "the user name", (c) => c === 334);
        await command(b64(settings.password), "the user name or password", (c) => c === 235);
      } else {
        throw new MailTransportError("The server offers neither AUTH PLAIN nor AUTH LOGIN");
      }
    }
  } catch (err) {
    wire.destroy();
    throw err;
  }

  let busy = false;
  return {
    async send(from, mail, hooks = {}) {
      if (busy) throw new Error("smtp: one message at a time on a connection");
      busy = true;
      try {
        const built = buildMessage(from, mail);
        await command(`MAIL FROM:<${from.address}>`, "the sender", (c) => c === 250);
        wire.write(`RCPT TO:<${mail.to}>\r\n`);
        const rcpt = await wire.read(t.command, "the recipient");
        if (rcpt.code >= 500) {
          await command("RSET", "RSET", (c) => c === 250);
          return { status: "refused", reply: rcpt.text };
        }
        if (rcpt.code !== 250 && rcpt.code !== 251) {
          throw new MailTransportError(`The server refused the recipient for now: ${rcpt.text}`, { reply: rcpt.text, code: rcpt.code });
        }
        await command("DATA", "DATA", (c) => c === 354);
        try {
          hooks.beforeCommit?.();
        } catch (err) {
          // Nothing was committed: the server drops a transaction without its final ".".
          wire.destroy();
          throw err;
        }
        wire.write(`${dotStuff(built.data).replace(/(\r\n)?$/, "\r\n")}.\r\n`);
        let done: Reply;
        try {
          done = await wire.read(t.data, "the message");
        } catch (err) {
          throw new MailTransportError(`${(err as Error).message}, after the message was handed over: it may or may not have been delivered`, { uncertain: true });
        }
        if (done.code !== 250) throw new MailTransportError(`The server refused the message: ${done.text}`, { reply: done.text, code: done.code });
        return { status: "sent", messageId: built.messageId, reply: done.text };
      } catch (err) {
        wire.destroy();
        throw err;
      } finally {
        busy = false;
      }
    },
    async close() {
      if (wire.broken) return;
      try {
        wire.write("QUIT\r\n");
        await wire.read(5_000, "QUIT");
      } catch {
        // Closing anyway.
      }
      wire.end();
      wire.destroy();
    },
  };
}
