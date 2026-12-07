// The customer's own mail transports in @kamubase/core: the SMTP client against
// an in-process server (STARTTLS, implicit TLS, auth, refusals, timeouts,
// dot-stuffing, UTF-8), the SSRF rule, the MIME it writes, SES's SigV4
// signing against AWS's published vectors, SNS signature verification, and
// the DNS checklist.
import assert from "node:assert/strict";
import { before, test } from "node:test";
import {
  buildMessage,
  checkSenderDomain,
  confirmSnsSubscription,
  dotStuff,
  isPrivateAddress,
  MailTransportError,
  openSmtp,
  resolveMailHost,
  sesFeedbackEvents,
  signAwsRequest,
  SNS_CERT_FETCHES_PER_HOUR,
  verifySnsMessage,
} from "../packages/kamubase/dist/index.js";
import { createOwnMailer } from "../packages/kamubase/dist/outbound.js";
import { CERT_URL, decodeQp, fakeSmtp, type KeyPair, selfSigned, signedSns, TOPIC } from "./smtp-helpers.ts";

let tls: KeyPair;
let sns: KeyPair;
before(() => {
  tls = selfSigned("localhost", "DNS:localhost,IP:127.0.0.1");
  sns = selfSigned("sns.amazonaws.com");
});

const FROM = { address: "uutiset@example.fi", name: "Ääkköset Oy" };
const PASSWORD = "s3cret-Pässword!";
const opts = () => ({ clientName: "news.example.fi", allowPrivate: true, ca: tls.cert });

/** The headers and the decoded text part of a message as received. */
function parse(data: string) {
  const [head] = data.split("\r\n\r\n");
  const headers = new Map<string, string>();
  for (const line of head!.replace(/\r\n[ \t]/g, " ").split("\r\n")) {
    const i = line.indexOf(":");
    headers.set(line.slice(0, i).toLowerCase(), line.slice(i + 1).trim());
  }
  const text = /Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n([\s\S]*?)\r\n--/.exec(data)?.[1] ?? "";
  const html = /Content-Type: text\/html; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n([\s\S]*?)\r\n--/.exec(data)?.[1] ?? "";
  return { headers, text: decodeQp(text), html: decodeQp(html) };
}
const decodeWords = (v: string) =>
  v.replace(/\?=\s+=\?UTF-8/g, "?==?UTF-8").replace(/=\?UTF-8\?B\?([^?]*)\?=/g, (_, b: string) => new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))));

test("STARTTLS, AUTH PLAIN only after TLS, UTF-8 headers, List-Unsubscribe, dot-stuffing, one connection for many", async () => {
  const server = await fakeSmtp({ mode: "starttls", tls, users: { uutiset: PASSWORD } });
  const conn = await openSmtp({ host: "localhost", port: server.port, security: "starttls", username: "uutiset", password: PASSWORD }, opts());
  const text = "Hei Åsa,\n.alkaa pisteellä\n..kaksi\n.\nRivi, joka on pitkä ".repeat(3) + "€ loppu";
  const subject = "Joulukuun uutiset: äöå € ja hyvin pitkä otsikko, joka ei mahdu yhteen koodattuun sanaan millään";
  const results = [];
  for (const to of ["a@example.com", "b@example.com", "c@example.com"]) {
    results.push(await conn.send(FROM, { to, subject, text, html: "<p>Hei <b>Åsa</b></p>\n.<p>piste</p>", replyTo: "info@example.fi", unsubscribeUrl: `https://news.example.fi/u/tok-${to[0]}` }));
  }
  await conn.close();
  await server.close();
  assert.equal(server.connections, 1, "one connection for the batch");
  assert.deepEqual(results.map((r) => r.status), ["sent", "sent", "sent"]);
  assert.match((results[0] as { reply: string }).reply, /^250 2\.0\.0 Ok: queued as Q1$/);
  // Nothing about the account crossed before TLS.
  const plain = server.transcript.filter((l) => !l.secure).map((l) => l.line.split(" ")[0]);
  assert.deepEqual(plain, ["EHLO", "STARTTLS"]);
  assert.ok(server.transcript.some((l) => l.secure && l.line.startsWith("AUTH PLAIN")));
  const m = server.received[1]!;
  assert.equal(m.user, "uutiset");
  assert.deepEqual(m.to, ["b@example.com"]);
  assert.equal(m.from, "uutiset@example.fi");
  // A line that starts with "." went over the wire doubled, and arrived as written.
  assert.match(m.raw, /\r\n\.\.alkaa/);
  const { headers, text: body, html } = parse(m.data);
  assert.equal(decodeWords(headers.get("subject")!), subject);
  for (const line of m.data.split("\r\n")) assert.ok(line.length <= 998, "no line over 998");
  assert.ok(m.data.split("\r\n").filter((l) => l.startsWith("=?UTF-8")).every((l) => l.length <= 75));
  assert.equal(decodeWords(headers.get("from")!), "Ääkköset Oy <uutiset@example.fi>");
  assert.equal(headers.get("to"), "b@example.com");
  assert.equal(headers.get("reply-to"), "info@example.fi");
  assert.equal(headers.get("list-unsubscribe"), "<https://news.example.fi/u/tok-b>");
  assert.equal(headers.get("list-unsubscribe-post"), "List-Unsubscribe=One-Click");
  assert.match(headers.get("message-id")!, /^<[0-9a-f]{32}@example\.fi>$/);
  assert.match(headers.get("date")!, /^\w{3}, \d{2} \w{3} \d{4} \d{2}:\d{2}:\d{2} \+0000$/);
  assert.match(headers.get("content-type")!, /^multipart\/alternative; boundary="/);
  assert.equal(body, text.replace(/\n/g, "\r\n"));
  assert.match(html, /<b>Åsa<\/b>/);
});

test("implicit TLS with AUTH LOGIN", async () => {
  const server = await fakeSmtp({ mode: "tls", tls, users: { u: PASSWORD }, auth: ["LOGIN"] });
  const conn = await openSmtp({ host: "localhost", port: server.port, security: "tls", username: "u", password: PASSWORD }, opts());
  const r = await conn.send(FROM, { to: "x@example.com", subject: "Plain", text: "Hello" });
  await conn.close();
  await server.close();
  assert.equal(r.status, "sent");
  assert.equal(server.received[0]!.user, "u");
  assert.ok(server.received[0]!.secure);
  assert.ok(server.transcript.every((l) => l.secure));
  assert.match(parse(server.received[0]!.data).headers.get("content-type")!, /^text\/plain; charset=utf-8/);
});

test("a server without STARTTLS, a wrong password, an untrusted certificate: refused, nothing sent in the clear", async () => {
  const noTls = await fakeSmtp({ mode: "starttls", tls, users: { u: PASSWORD }, offerStartTls: false });
  await assert.rejects(
    openSmtp({ host: "localhost", port: noTls.port, security: "starttls", username: "u", password: PASSWORD }, opts()),
    (e: Error) => e instanceof MailTransportError && /does not offer STARTTLS/.test(e.message),
  );
  assert.deepEqual(noTls.transcript.map((l) => l.line.split(" ")[0]), ["EHLO"]);
  await noTls.close();

  const server = await fakeSmtp({ mode: "starttls", tls, users: { u: PASSWORD } });
  await assert.rejects(openSmtp({ host: "localhost", port: server.port, security: "starttls", username: "u", password: "wrong" }, opts()), (e: Error) => {
    assert.ok(e instanceof MailTransportError);
    assert.match(e.message, /535 5\.7\.8 Error: authentication failed/);
    assert.ok(!e.message.includes("wrong") && !e.message.includes(btoa("\0u\0wrong")));
    return true;
  });
  // Without the test CA the server's certificate is not trusted.
  await assert.rejects(openSmtp({ host: "localhost", port: server.port, security: "starttls", username: "u", password: PASSWORD }, { ...opts(), ca: undefined }), /TLS failed/);
  await server.close();
});

test("a refused recipient is that recipient only; a temporary refusal stops; a hang or drop after the final dot is uncertain", async () => {
  const server = await fakeSmtp({
    mode: "tls",
    tls,
    rcpt: { "gone@example.com": "550 5.1.1 <gone@example.com>: Recipient address rejected", "later@example.com": "451 4.7.1 Try again later" },
    afterData: (n) => (n === 2 ? "silent" : n === 3 ? "drop" : "ok"),
  });
  const conn = await openSmtp({ host: "localhost", port: server.port, security: "tls" }, { ...opts(), timeouts: { data: 300 } });
  const refused = await conn.send(FROM, { to: "gone@example.com", subject: "s", text: "t" });
  assert.deepEqual(refused, { status: "refused", reply: "550 5.1.1 <gone@example.com>: Recipient address rejected" });
  assert.equal((await conn.send(FROM, { to: "ok@example.com", subject: "s", text: "t" })).status, "sent", "the connection goes on");
  await assert.rejects(conn.send(FROM, { to: "later@example.com", subject: "s", text: "t" }), (e: Error) => e instanceof MailTransportError && !e.uncertain && /451 4\.7\.1/.test(e.message));

  // Silent after the ".": the data timeout, and the message may have arrived.
  const c2 = await openSmtp({ host: "localhost", port: server.port, security: "tls" }, { ...opts(), timeouts: { data: 300 } });
  let committed = 0;
  await assert.rejects(c2.send(FROM, { to: "slow@example.com", subject: "s", text: "t" }, { beforeCommit: () => void committed++ }), (e: Error) => {
    assert.ok(e instanceof MailTransportError && e.uncertain);
    assert.match(e.message, /did not answer in 0 s .*may or may not have been delivered/);
    return true;
  });
  assert.equal(committed, 1);
  // Dropped after the ".": the same.
  const c3 = await openSmtp({ host: "localhost", port: server.port, security: "tls" }, opts());
  await assert.rejects(c3.send(FROM, { to: "drop@example.com", subject: "s", text: "t" }), (e: Error) => e instanceof MailTransportError && e.uncertain);
  // A hook that throws before the ".": nothing committed, not uncertain.
  const c4 = await openSmtp({ host: "localhost", port: server.port, security: "tls" }, opts());
  const before = server.received.length;
  await assert.rejects(c4.send(FROM, { to: "never@example.com", subject: "s", text: "t" }, { beforeCommit: () => { throw new Error("database closed"); } }), /database closed/);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(server.received.length, before);
  await conn.close();
  await server.close();
});

test("a server that never answers the greeting times out", async () => {
  const { createServer } = await import("node:net");
  const mute = createServer(() => {});
  await new Promise<void>((r) => mute.listen(0, "127.0.0.1", r));
  const port = (mute.address() as { port: number }).port;
  await assert.rejects(openSmtp({ host: "127.0.0.1", port, security: "starttls" }, { ...opts(), timeouts: { command: 200 } }), /did not answer in 0 s \(the connection\)/);
  mute.close();
});

test("SSRF: private, loopback, link-local and Fly 6PN addresses and non-SMTP ports are refused without the development switch", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.5.4", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fdaa:0:1::3", "fe80::1", "::ffff:10.0.0.1", "::ffff:7f00:1", "64:ff9b::a00:1", "224.0.0.1"]) {
    assert.equal(isPrivateAddress(ip), true, ip);
    await assert.rejects(resolveMailHost(ip, 587, false), /private or local address/, ip);
  }
  for (const ip of ["93.184.216.34", "2a00:1450:4010:c0e::6c", "8.8.8.8"]) assert.equal(isPrivateAddress(ip), false, ip);
  assert.equal(await resolveMailHost("93.184.216.34", 465, false), "93.184.216.34");
  await assert.rejects(resolveMailHost("localhost", 587, false), /private or local address/);
  // Every address the name gives is checked, and the connection goes to the checked one.
  await assert.rejects(resolveMailHost("smtp.example.com", 587, false, async () => ["93.184.216.34", "10.0.0.5"]), /10\.0\.0\.5/);
  assert.equal(await resolveMailHost("smtp.example.com", 587, false, async () => ["93.184.216.34"]), "93.184.216.34");
  await assert.rejects(resolveMailHost("93.184.216.34", 6379, false), /not an SMTP port/);
  await assert.rejects(resolveMailHost("bad host\r\nX", 587, false), /not a host name/);
  // The switch lets a local test server through.
  assert.equal(await resolveMailHost("127.0.0.1", 2526, true), "127.0.0.1");
  await assert.rejects(openSmtp({ host: "127.0.0.1", port: 587, security: "tls" }, { clientName: "x" }), /private or local address/);
});

test("MIME: no header injection, dot-stuffing, quoted-printable lines", () => {
  assert.throws(() => buildMessage(FROM, { to: "a@example.com", subject: "Hi\r\nBcc: x@evil.test", text: "t" }), /one line/);
  assert.throws(() => buildMessage(FROM, { to: "a@example.com\r\nBcc: x@evil.test", subject: "s", text: "t" }), /plain email address/);
  assert.throws(() => buildMessage({ address: "x@example.fi", name: "A\nB" }, { to: "a@example.com", subject: "s", text: "t" }), /one line/);
  assert.throws(() => buildMessage(FROM, { to: "a@example.com", subject: "s", text: "t", unsubscribeUrl: "javascript:alert(1)" }), /http\(s\) URL/);
  assert.equal(dotStuff(".a\r\nb\n.c\r\n..d"), "..a\r\nb\r\n..c\r\n...d");
  const { data } = buildMessage({ address: "x@example.fi", name: 'Plain "Name"' }, { to: "a@example.com", subject: "Plain", text: `${"x".repeat(200)} = end ` });
  assert.match(data, /^From: "Plain \\"Name\\"" <x@example\.fi>\r\n/);
  for (const line of data.split("\r\n")) assert.ok(line.length <= 76 || line.startsWith("Message-ID") || line.startsWith("Content-Type"), line);
  assert.match(data, /=3D end=20/);
});

test("SigV4 against AWS's published get-vanilla and post-vanilla vectors", async () => {
  const keys = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", service: "service", region: "us-east-1", datetime: "20150830T123600Z" };
  const get = await signAwsRequest({ method: "GET", url: "https://example.amazonaws.com/" }, keys);
  assert.equal(
    get.headers.get("authorization"),
    "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, SignedHeaders=host;x-amz-date, Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
  );
  const post = await signAwsRequest({ method: "POST", url: "https://example.amazonaws.com/" }, keys);
  assert.match(post.headers.get("authorization")!, /Signature=5da7c1a2acd57cee7505fc6676e4e544621c30862966e37dddb68e92efbe5d6b$/);
});

test("SES: the raw MIME to SendEmail v2, signed for ses in the region; a refusal and a timeout; the key never in an error", async () => {
  const calls: { url: string; headers: Headers; body: string }[] = [];
  let answer: () => Response | Promise<Response> = () => Response.json({ MessageId: "0100018c-ses-id" });
  const fakeFetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, headers: new Headers(init.headers), body: String(init.body) });
    return answer();
  }) as unknown as typeof fetch;
  const secrets: Record<string, string> = { SES_ACCESS_KEY_ID: "AKIAEXAMPLEKEY1234", SES_SECRET_ACCESS_KEY: "very/secret+key" };
  const mailer = createOwnMailer({ kind: "ses", region: "eu-north-1" }, FROM, {
    find: (n) => secrets[n],
    secretVersion: () => "v1",
    fetch: fakeFetch,
    smtp: { clientName: "x" },
  });
  assert.deepEqual(mailer.secrets(), [{ name: "SES_ACCESS_KEY_ID", set: true }, { name: "SES_SECRET_ACCESS_KEY", set: true }]);
  const r = await mailer.send({ to: "a@example.com", subject: "Hei", text: "Teksti", unsubscribeUrl: "https://news.example.fi/u/t" });
  assert.deepEqual(r, { status: "sent", messageId: "0100018c-ses-id", reply: "SES 200 0100018c-ses-id" });
  assert.equal(calls[0]!.url, "https://email.eu-north-1.amazonaws.com/v2/email/outbound-emails");
  assert.match(calls[0]!.headers.get("authorization")!, /^AWS4-HMAC-SHA256 Credential=AKIAEXAMPLEKEY1234\/\d{8}\/eu-north-1\/ses\/aws4_request, SignedHeaders=host;x-amz-date, Signature=[0-9a-f]{64}$/);
  const raw = new TextDecoder().decode(Uint8Array.from(atob(JSON.parse(calls[0]!.body).Content.Raw.Data), (c) => c.charCodeAt(0)));
  assert.match(raw, /\r\nList-Unsubscribe: <https:\/\/news\.example\.fi\/u\/t>\r\nList-Unsubscribe-Post: List-Unsubscribe=One-Click\r\n/);
  assert.match(raw, /^From: =\?UTF-8\?B\?/);

  // A refusal names SES's words, with any secret taken out.
  answer = () => Response.json({ message: "The security token AKIAEXAMPLEKEY1234 is invalid" }, { status: 403, headers: { "x-amzn-errortype": "UnrecognizedClientException:http://internal" } });
  await assert.rejects(mailer.send({ to: "a@example.com", subject: "s", text: "t" }), (e: Error) => {
    assert.ok(e instanceof MailTransportError && !e.uncertain);
    assert.equal(e.message, "SES 403 UnrecognizedClientException: The security token [secret] is invalid");
    return true;
  });
  // No answer: uncertain.
  answer = () => Promise.reject(Object.assign(new Error("aborted"), { name: "TimeoutError" }));
  await assert.rejects(mailer.send({ to: "a@example.com", subject: "s", text: "t" }), (e: Error) => e instanceof MailTransportError && e.uncertain);
  // Missing keys: said by name, nothing sent.
  delete secrets.SES_SECRET_ACCESS_KEY;
  const before = calls.length;
  await assert.rejects(mailer.send({ to: "a@example.com", subject: "s", text: "t" }), /SES_SECRET_ACCESS_KEY is not set/);
  assert.equal(calls.length, before);
});

test("the fingerprint changes with the settings, the From address and a secret's value, not with the display name", async () => {
  let version = "v1";
  const deps = { find: () => "pw", secretVersion: () => version, fetch, smtp: { clientName: "x" } };
  const smtp = { kind: "smtp" as const, host: "smtp.example.com", port: 587, security: "starttls" as const, username: "u" };
  const a = await createOwnMailer(smtp, FROM, deps).fingerprint();
  assert.equal(await createOwnMailer(smtp, { ...FROM, name: "Other" }, deps).fingerprint(), a);
  assert.notEqual(await createOwnMailer({ ...smtp, port: 465 }, FROM, deps).fingerprint(), a);
  assert.notEqual(await createOwnMailer(smtp, { address: "other@example.fi" }, deps).fingerprint(), a);
  version = "v2";
  assert.notEqual(await createOwnMailer(smtp, FROM, deps).fingerprint(), a);
});

// ---------------------------------------------------------------- SNS

test("SNS: signatures verified with the certificate from Amazon's host only; confirmation goes to Amazon only; SES feedback parsed", async () => {
  const fetched: string[] = [];
  const fakeFetch = (async (url: string) => {
    fetched.push(url);
    if (url === CERT_URL) return new Response(sns.cert);
    if (url.startsWith("https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription")) return new Response("<ok/>");
    return new Response("no", { status: 404 });
  }) as unknown as typeof fetch;
  const bounce = JSON.stringify({ notificationType: "Bounce", bounce: { bounceType: "Permanent", bouncedRecipients: [{ emailAddress: "Gone@Example.com" }], timestamp: "2026-12-04T10:00:00Z" }, mail: { messageId: "ses-1" } });
  for (const v of ["1", "2"] as const) {
    const m = await verifySnsMessage(signedSns(sns.key, { Type: "Notification", Message: bounce, Subject: "Amazon SES Email Event Notification" }, v), { fetch: fakeFetch });
    assert.deepEqual(sesFeedbackEvents(m), [{ cursor: m.MessageId, type: "bounce", bounceType: "permanent", address: "Gone@Example.com", messageId: "ses-1", createdAt: "2026-12-04T10:00:00Z" }]);
  }
  const complaint = JSON.stringify({ eventType: "Complaint", complaint: { complainedRecipients: [{ emailAddress: "spam@example.com" }] }, mail: { messageId: "ses-2" } });
  const cm = await verifySnsMessage(signedSns(sns.key, { Type: "Notification", Message: complaint }), { fetch: fakeFetch });
  assert.equal(sesFeedbackEvents(cm)[0]!.type, "complaint");

  // Changed after signing, signed by another key, a certificate from elsewhere: refused.
  const good = JSON.parse(signedSns(sns.key, { Type: "Notification", Message: bounce }));
  await assert.rejects(verifySnsMessage(JSON.stringify({ ...good, Message: bounce.replace("Gone", "Other") }), { fetch: fakeFetch }), /bad signature/);
  const other = selfSigned("attacker");
  await assert.rejects(verifySnsMessage(signedSns(other.key, { Type: "Notification", Message: bounce }), { fetch: fakeFetch }), /bad signature/);
  for (const url of ["https://sns.eu-north-1.amazonaws.com.evil.test/x.pem", "http://sns.eu-north-1.amazonaws.com/x.pem", "https://evil.test/sns.eu-north-1.amazonaws.com/x.pem", "https://sns.eu-north-1.amazonaws.com:8443/x.pem", "https://sns.eu-north-1.amazonaws.com/x.txt"]) {
    const n = fetched.length;
    await assert.rejects(verifySnsMessage(JSON.stringify({ ...good, SigningCertURL: url }), { fetch: fakeFetch }), /SNS/, url);
    assert.equal(fetched.length, n, `nothing fetched from ${url}`);
  }
  await assert.rejects(verifySnsMessage("not json"), /not JSON/);
  await assert.rejects(verifySnsMessage(JSON.stringify({ ...good, SignatureVersion: "3" }), { fetch: fakeFetch }), /SignatureVersion/);
  // An expired certificate (checked against the clock) is refused.
  const later = new Date(Date.now() + 10 * 86400_000);
  await assert.rejects(verifySnsMessage(signedSns(sns.key, { Type: "Notification", Message: bounce, Timestamp: later.toISOString() }), { fetch: fakeFetch, now: () => later }), /not valid now/);

  // A subscription confirmation: its SubscribeURL must be Amazon's too.
  const confirm = { Type: "SubscriptionConfirmation", Message: "You have chosen to subscribe", Token: "tok", SubscribeURL: "https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription&TopicArn=x&Token=tok" };
  const ok = await verifySnsMessage(signedSns(sns.key, confirm), { fetch: fakeFetch });
  await confirmSnsSubscription(ok, { fetch: fakeFetch });
  assert.ok(fetched.at(-1)!.startsWith("https://sns.eu-north-1.amazonaws.com/?Action=ConfirmSubscription"));
  await assert.rejects(verifySnsMessage(signedSns(sns.key, { ...confirm, SubscribeURL: "https://169.254.169.254/latest/meta-data" }), { fetch: fakeFetch }), /SubscribeURL is not an Amazon SNS address/);
});

test("the sending domain's SPF, DMARC and DKIM over DNS-over-HTTPS", async () => {
  const asked: string[] = [];
  const records: Record<string, { type: number; data: string }[]> = {
    "example.fi": [{ type: 16, data: '"v=spf1 include:mailgun.org ~all"' }, { type: 16, data: '"google-site-verification=x"' }],
    "_dmarc.example.fi": [{ type: 16, data: '"v=DMARC1; p=none"' }],
    "s1._domainkey.example.fi": [{ type: 5, data: "s1.domainkey.u1.wl.sendgrid.net." }, { type: 16, data: '"k=rsa; p=MIGfMA0GCSqGSIb3" "DQEBAQUAA4GNADCBiQKBgQ"' }],
  };
  const fakeFetch = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    assert.equal(u.origin, "https://cloudflare-dns.com");
    assert.equal(new Headers(init.headers).get("accept"), "application/dns-json");
    asked.push(u.searchParams.get("name")!);
    const answer = records[u.searchParams.get("name")!];
    return Response.json(answer ? { Status: 0, Answer: answer } : { Status: 3 });
  }) as unknown as typeof fetch;
  const all = await checkSenderDomain("Example.fi", { fetch: fakeFetch, selectors: ["s1", "s2"] });
  assert.deepEqual(all, { domain: "example.fi", spf: "v=spf1 include:mailgun.org ~all", dmarc: "v=DMARC1; p=none", dkim: ["s1"], selectors: ["s1", "s2"] });
  const none = await checkSenderDomain("other.fi", { fetch: fakeFetch });
  assert.equal(none.spf, null);
  assert.equal(none.dmarc, null);
  assert.deepEqual(none.dkim, []);
  assert.ok(none.selectors.length > 5);
  await assert.rejects(checkSenderDomain("not a domain"), /not a domain/);
});


test("a name with both address families goes to its IPv4 address", async () => {
  const both = async () => ["2a01:4f8::1", "93.184.216.34"];
  assert.equal(await resolveMailHost("smtp.example.fi", 587, false, both), "93.184.216.34");
  assert.equal(await resolveMailHost("smtp.example.fi", 587, false, async () => ["2a01:4f8::1"]), "2a01:4f8::1");
  // Still refused when any of its addresses is private, whichever would be used.
  await assert.rejects(resolveMailHost("smtp.example.fi", 587, false, async () => ["::1", "93.184.216.34"]), /private or local address/);
});

// Last in the file: it uses up the process's certificate downloads for the hour.
test("SNS (A13, R7): another topic is refused before any download; old messages are refused; certificate downloads are capped", async () => {
  const fetched: string[] = [];
  const fakeFetch = (async (url: string) => {
    fetched.push(url);
    return new Response(sns.cert);
  }) as unknown as typeof fetch;
  const note = (fields: Record<string, string> = {}) => signedSns(sns.key, { Type: "Notification", Message: "{}", ...fields });
  const n = fetched.length;
  await assert.rejects(
    verifySnsMessage(note({ TopicArn: "arn:aws:sns:eu-north-1:999999999999:other", SigningCertURL: "https://sns.eu-north-1.amazonaws.com/Other-1.pem" }), { fetch: fakeFetch, topicArn: TOPIC }),
    /not the expected topic/,
  );
  assert.equal(fetched.length, n, "nothing downloaded for another topic");
  await verifySnsMessage(note(), { fetch: fakeFetch, topicArn: TOPIC });
  // A captured message replayed later, or dated ahead: refused.
  await assert.rejects(verifySnsMessage(note({ Timestamp: new Date(Date.now() - 2 * 3600_000).toISOString() }), { fetch: fakeFetch }), /too old/);
  await assert.rejects(verifySnsMessage(note({ Timestamp: new Date(Date.now() + 3600_000).toISOString() }), { fetch: fakeFetch }), /too old or from the future/);
  await assert.rejects(verifySnsMessage(note({ Timestamp: "yesterday" }), { fetch: fakeFetch }), /not a time/);
  // Messages naming ever new certificate URLs: at most SNS_CERT_FETCHES_PER_HOUR downloads an hour.
  const before = fetched.length;
  let refused = 0;
  for (let i = 0; i < SNS_CERT_FETCHES_PER_HOUR + 5; i++) {
    await verifySnsMessage(note({ SigningCertURL: `https://sns.eu-north-1.amazonaws.com/Flood-${i}.pem` }), { fetch: fakeFetch }).catch((err) => {
      assert.match((err as Error).message, /bad signature|too many certificate downloads/);
      if (/too many/.test((err as Error).message)) refused++;
    });
  }
  assert.ok(fetched.length - before <= SNS_CERT_FETCHES_PER_HOUR);
  assert.ok(refused >= 5);
  // A kept certificate still works without a download.
  const kept = fetched.length;
  await verifySnsMessage(note(), { fetch: fakeFetch });
  assert.equal(fetched.length, kept);
});
