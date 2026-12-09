import {
  type App,
  checkSenderDomain,
  type Context,
  confirmSnsSubscription,
  type EmailMessage,
  HTTPException,
  type Html,
  html,
  isLang,
  LANG_NAMES,
  isMailAddress,
  loadAssets,
  type MailEvent,
  MailServerNotConfirmedError,
  MailTransportError,
  type OutgoingMail,
  type OwnMailer,
  randomToken,
  type SenderDomainCheck,
  type SendResult,
  sesFeedbackEvents,
  sha256Hex,
  type SiteLang,
  type RoleDefinition,
  type ToolSuperadmin,
  type User,
  verifySnsMessage,
} from "@kamubase/core";
import {
  type CampaignRow,
  type CampaignStatus,
  campaignProgress,
  campaignsList,
  checkInboxPage,
  donePage,
  draftActions,
  draftMain,
  editorDocument,
  formatter,
  formSnippet,
  frontPage,
  importDialog,
  newCampaignButton,
  questionPage,
  type SendCounts,
  type Settings,
  SUBSCRIBER_STATUSES,
  type SubscriberDetail,
  type SubscriberRow,
  type SubscriberStatus,
  settingsMain,
  subscribeCard,
  subscriberMain,
  subscribersList,
} from "./pages.ts";
import {
  checkDocument,
  confirmationMail,
  type EditorDocument,
  renderDocument,
  starterDocument,
  subjectOf,
  withFooter,
} from "./render.ts";
import { type Readiness, type SendingRow, sendingMain } from "./sendingpage.ts";
import { sendingTexts } from "./sendingtext.ts";
import { adminTexts, FRONT_STAFF, publicTexts } from "./text.ts";
import { addNewsTools } from "./tools.ts";

/** A confirmation mail to one address at most this often, whatever the form gets. */
const CONFIRM_EVERY_MINUTES = 10;
/**
 * Confirmation mails per hour for the whole instance: the backstop behind
 * the per-client, per-network and per-address limits (NEWS_LIMITS). A mail
 * it refuses is counted for the editors (settings.confirms_refused).
 */
const CONFIRMS_PER_HOUR = 60;
/** Pending sign-ups at most: past it the form adds no new address (counted like the hourly backstop). */
const MAX_PENDING = 5000;
/** Unconfirmed sign-ups are forgotten after this, and a confirmation link stops working. */
const PENDING_DAYS = 30;
/** The editors see refused confirmation mails this long after the last one. */
const REFUSED_SHOWN_DAYS = 7;

/** The app's rate limits (AGENTS.md, "Rate limits"); tests change them by name through `config.limits`. */
export const NEWS_LIMITS = {
  /** R2: the public form, per client (an IPv4 address or an IPv6 /64). */
  subscribe: { name: "subscribe", by: "client", max: 10, per: 3600 },
  /** R2: the public form, per network (an IPv4 /24 or an IPv6 /48). */
  subscribeNetwork: { name: "subscribe network", by: "network", max: 30, per: 3600 },
  /** Confirmation mails to one address (the form and the unsubscribe page's resubscribe). Silent: the page answers the same. */
  confirmMail: { name: "confirmation mail", by: "recipient", max: 3, per: 86400, window: "sliding" },
  /** R12: the confirm and unsubscribe buttons, per client. Loose; the mailbox providers' one-click unsubscribe is not limited. */
  tokenLink: { name: "subscriber link", by: "client", max: 60, per: 600 },
  /** R9: test mails (a campaign's, the sending setup's), per editor. */
  testMail: { name: "test mail", by: "account", max: 20, per: 3600, window: "sliding" },
  /** R9: the sending page's DNS check (up to 22 DNS-over-HTTPS lookups each), per editor. */
  dnsCheck: { name: "dns check", by: "account", max: 20, per: 3600, window: "sliding" },
  /** R7: SNS deliveries to /hooks/ses that fail verification, per client; past it, 429 before any work. */
  hookFailure: { name: "ses hook failure", by: "client", max: 10, per: 3600 },
} as const;
/** Recipients sent in one batch call to the platform's mail service. */
const BATCH = 50;
const REGION = /^[a-z]{2}(-[a-z]+)+-\d{1,2}$/;
const TOPIC_ARN = /^arn:aws(-[a-z]+)?:sns:[a-z]{2}(-[a-z]+)+-\d{1,2}:\d{12}:[A-Za-z0-9_-]{1,256}$/;
const HOST = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;
const PER_PAGE = 50;

// The same rule as the mail service: ASCII, one address, no spaces or brackets.
const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;
const NOW = "strftime('%Y-%m-%dT%H:%M:%SZ', 'now')";

/** Who does an editor's operation: an editor (a user account) or a superadmin through an agent (/mcp). */
export type Actor = User | ToolSuperadmin;
/** The key of an actor's own rate limits: an editor's account id, or the superadmin's address. */
export const actorKey = (by: Actor): string => (by.pool === "superadmin" ? `superadmin:${by.email}` : by.id);

export const normalizeEmail = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const email = raw.trim().toLowerCase();
  return email.length <= 254 && EMAIL.test(email) ? email : null;
};

export interface NewsletterOptions {
  /**
   * Reaches Amazon SES and SNS and DNS-over-HTTPS (the mail service is the
   * library's, `createApp({ fetch })`). Default the global fetch; tests stub it.
   */
  fetch?: typeof fetch;
}

/** What the blueprint gives the rest of the app (`app.blueprint(theBlueprint)`). */
export interface Newsletter {
  /** Starts sending whatever campaign is in progress, if not running already. Resolves when the queue is empty or stopped. */
  sendQueued(): Promise<void>;
  /** Pulls bounces and complaints from the mail service into subscriber statuses. Returns how many events it read. */
  syncMailEvents(): Promise<number>;
}

/**
 * Editors are user accounts with the `editor` role: a superadmin invites an
 * editor by address in the control plane and the editor signs in on the
 * front page by emailed link. The role counts on this instance's own pages
 * only (it mails every subscriber). Subscribers are addresses, not accounts.
 */
export const NEWSLETTER_ROLES: RoleDefinition[] = [
  {
    name: "editor",
    label: { fi: "Toimittaja", en: "Editor", sv: "Redaktör" },
    description: {
      fi: "Kirjoittaa ja lähettää uutiskirjeet, hoitaa tilaajat ja lähettäjän tiedot.",
      en: "Writes and sends campaigns, manages subscribers and the sender's details.",
      sv: "Skriver och skickar utskick, sköter prenumeranter och avsändaruppgifter.",
    },
  },
];

export const NEWSLETTER_AGENT_INSTRUCTIONS =
  "Newsletter: subscribers and campaigns. You act as the superadmin: find and manage subscribers, write campaign drafts, send a test to the superadmin's own address. Each subscriber has a language (lang); a campaign's lang null goes to every subscriber, a language only to subscribers of that language (the content is not translated: write it in that language). Sending a campaign to every subscriber is two steps: campaign_send_prepare shows the recipient count and a preview and gives a token; show them to the superadmin and call campaign_send only when they say to send. How mail goes out (the sending account and its credentials) is changed only in the admin pages.";

/** Registers the newsletter on the app: the public subscribe pages, the editors' pages, the send loop, tools and jobs. */
export async function installNewsletter(app: App, options: NewsletterOptions = {}): Promise<Newsletter> {
  const { db, routes, pages, site, ui } = app;
  const base = app.config.baseUrl.replace(/\/+$/, "");
  // Texts per request (README, "Languages"): pages in app.lang(c), a
  // subscriber's mail in their own language, editors' pages in theirs.
  const textsOf = (lang: SiteLang) => ({ pt: publicTexts(lang), at: adminTexts(lang), st: sendingTexts(lang), fmt: formatter(lang) });
  const textsFor = (c: Context) => textsOf(app.lang(c));
  /** A stored language as one the site speaks; null and anything else count as the default. */
  const langOf = (stored: string | null | undefined): SiteLang => (isLang(stored, site.langs) ? stored : site.lang);
  const fetchImpl = options.fetch ?? fetch;
  db.prepare("INSERT OR IGNORE INTO settings (id) VALUES (1)").run();
  db.prepare("INSERT OR IGNORE INTO sending (id) VALUES (1)").run();
  // The salt of erased addresses' hashes: per instance, made once.
  db.prepare("UPDATE settings SET erase_salt = ? WHERE id = 1 AND erase_salt = ''").run(randomToken(24));
  const eraseSalt = (db.prepare("SELECT erase_salt FROM settings WHERE id = 1").get() as { erase_salt: string }).erase_salt;
  const tombstoneOf = (email: string) => sha256Hex(`${eraseSalt}:${email}`);
  const limits = {
    subscribe: app.rateLimit(NEWS_LIMITS.subscribe),
    subscribeNetwork: app.rateLimit(NEWS_LIMITS.subscribeNetwork),
    confirmMail: app.rateLimit(NEWS_LIMITS.confirmMail),
    tokenLink: app.rateLimit(NEWS_LIMITS.tokenLink),
    testMail: app.rateLimit(NEWS_LIMITS.testMail),
    dnsCheck: app.rateLimit(NEWS_LIMITS.dnsCheck),
    hookFailure: app.rateLimit(NEWS_LIMITS.hookFailure),
  };
  // A pasted or uploaded address list (a file of up to 5 MB plus the text box).
  app.bodyLimit("/admin/subscribers/import", 6 * 1024 * 1024);
  // SNS deliveries: small, and read before the signature is checked.
  app.bodyLimit("/hooks/*", 64 * 1024);

  const files = await loadAssets(new URL("../../public/newsletter", import.meta.url));
  const bundle = await loadAssets(new URL("../../vendor/newsletter/editor", import.meta.url));
  for (const [assets, name] of [[files, "news.css"], [files, "admin.js"], [bundle, "editor.js"]] as const) {
    if (!assets.names.includes(name)) throw new Error(`kamunews: ${name} is missing (run pnpm build)`);
  }
  routes.get("/_news/news.css", (c) => files.response("news.css", {}, c.req.raw)!);
  routes.get("/_news/admin.js", (c) => files.response("admin.js", {}, c.req.raw)!);
  routes.get("/_news/editor-host.js", (c) => files.response("editor-host.js", {}, c.req.raw)!);
  routes.get("/_news/editor.js", (c) => bundle.response("editor.js", {}, c.req.raw)!);

  const settings = () =>
    db.prepare("SELECT from_name, reply_to, footer_identity, confirm_subject, confirm_text FROM settings WHERE id = 1").get() as unknown as Settings;
  const publicPage = (c: Context, main: Html, status?: 400) => {
    const res = app.renderPage(c, { main, styles: ["/_news/news.css"], noindex: true });
    // The same page with another status, whatever statuses renderPage itself takes.
    return status ? new Response(res.body, { status, headers: res.headers }) : res;
  };
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;

  // ------------------------------------------------------------ how mail goes out
  //
  // Campaigns and confirmations go through the customer's own sending
  // account (SMTP or Amazon SES), `app.mailer`, with the credentials as
  // the instance's secrets. "platform" keeps the Kamu mail service
  // (`app.sendEmailBatch`) where it accepts bulk mail for this sender. The
  // editors' sign-in links and role invites are the library's and always go
  // through the platform: a wrong SMTP password never locks anyone out.
  //
  // The gate: nothing goes to subscribers until a test mail went through
  // with the configuration as it is now. A test stores the configuration's
  // fingerprint (settings, From address, a keyed hash of each secret), so
  // changing any of them closes the gate until the next test.

  const sendingRow = () => db.prepare("SELECT * FROM sending WHERE id = 1").get() as unknown as SendingRow;
  const senderOf = (s: SendingRow) => ({ address: s.from_address, name: settings().from_name || site.name });
  const mailerOf = (s: SendingRow): OwnMailer | null =>
    s.transport === "smtp"
      ? app.mailer({ kind: "smtp", host: s.smtp_host, port: s.smtp_port, security: s.smtp_security, username: s.smtp_username }, senderOf(s))
      : s.transport === "ses"
        ? app.mailer({ kind: "ses", region: s.ses_region }, senderOf(s))
        : null;
  const fingerprintOf = async (s: SendingRow): Promise<string | null> =>
    s.transport === "platform" ? "platform" : s.transport === "" ? null : await mailerOf(s)!.fingerprint();
  /** Whether campaigns may go out, with the reasons in `lang` (the page's; the send loop's stop reason in the default). */
  const readiness = async (s: SendingRow = sendingRow(), lang: SiteLang = site.lang): Promise<Readiness> => {
    const st = sendingTexts(lang);
    const reasons: string[] = [];
    if (s.transport === "") reasons.push(st.reasons.notChosen);
    if (s.transport === "smtp" || s.transport === "ses") {
      if (!isMailAddress(s.from_address)) reasons.push(st.reasons.from);
      if (s.transport === "smtp" && !s.smtp_host) reasons.push(st.reasons.host);
      if (s.transport === "ses" && !REGION.test(s.ses_region)) reasons.push(st.reasons.region);
      const missing = mailerOf(s)!.secrets().filter((x) => !x.set).map((x) => x.name);
      if (missing.length) reasons.push(st.reasons.secrets(missing));
      // The password goes only to the server a superadmin confirmed for it (the library's rule).
      const server = mailerOf(s)!.server();
      if (server && !server.confirmed) reasons.push(st.reasons.unconfirmed(`${server.host}:${server.port}`, server.username));
    }
    const fingerprint = await fingerprintOf(s);
    const tested = fingerprint !== null && s.tested_fingerprint === fingerprint;
    if (!tested) reasons.push(st.reasons.notTested);
    return { ready: reasons.length === 0, reasons, stale: s.tested_fingerprint !== null && !tested };
  };

  /**
   * One mail to one address (a confirmation, a campaign test): through the
   * customer's own account once sending is set up and tested, else through
   * the platform's mail service as before (small and rate-limited: the
   * public form's confirmations are limited per client, network and address,
   * and capped at CONFIRMS_PER_HOUR for the instance).
   */
  const deliverOne = async (mail: OutgoingMail & { fromName?: string }) => {
    const s = sendingRow();
    const mailer = mailerOf(s);
    if (mailer && (await readiness(s)).ready) {
      const r = await mailer.send(mail);
      if (r.status === "refused") throw new MailTransportError(`The server refused ${mail.to}: ${r.reply}`, { reply: r.reply });
      return;
    }
    await app.sendEmail({ to: mail.to, subject: mail.subject, text: mail.text, html: mail.html, replyTo: mail.replyTo, fromName: mail.fromName });
  };

  // ------------------------------------------------------------ access
  //
  // All newsletter work (campaigns, subscribers, the sender's details,
  // erasing a person on request) goes through requireEditor, the one place
  // that says who an editor is: a user holding the `editor` role. Exporting
  // everything is the control plane's (/_/backup).
  const requireEditor = (c: Context): Promise<User> => app.requireRole(c, "editor");

  // ------------------------------------------------------------ the admin home and the library's extras

  // Text handed to the library in each language; it shows the request's.
  const both = <T>(texts: (lang: SiteLang) => T, pick: (t: T) => string) => ({ fi: pick(texts("fi")), en: pick(texts("en")) });
  const inAdmin = (pick: (t: ReturnType<typeof adminTexts>) => string) => both(adminTexts, pick);
  const inSending = (pick: (t: ReturnType<typeof sendingTexts>) => string) => both(sendingTexts, pick);
  app.addPlace({ label: inAdmin((t) => t.campaigns), href: "/admin/campaigns", text: inAdmin((t) => t.campaignsText), icon: "mail", roles: ["editor"] });
  app.addPlace({ label: inAdmin((t) => t.subscribers), href: "/admin/subscribers", text: inAdmin((t) => t.subscribersText), icon: "users", roles: ["editor"] });
  app.addPlace({ label: inSending((t) => t.place), href: "/admin/sending", text: inSending((t) => t.placeText), icon: "inbox", roles: ["editor"] });
  app.addPlace({ label: inAdmin((t) => t.settings), href: "/admin/settings", text: inAdmin((t) => t.settingsText), icon: "settings", roles: ["editor"] });
  app.addSetupStep({ label: inAdmin((t) => t.steps.sender.title), text: inAdmin((t) => t.steps.sender.text), href: "/admin/settings", done: () => settings().footer_identity.trim() !== "" });
  app.addSetupStep({ label: inSending((t) => t.step.title), text: inSending((t) => t.step.text), href: "/admin/sending", done: async () => (await readiness()).ready });
  app.addSetupStep({ label: inAdmin((t) => t.steps.form.title), text: inAdmin((t) => t.steps.form.text), href: "/admin/settings#form", done: () => count("SELECT count(*) AS n FROM subscribers WHERE source = 'form'") > 0 });
  app.addSetupStep({ label: inAdmin((t) => t.steps.subscribers.title), text: inAdmin((t) => t.steps.subscribers.text), href: "/admin/subscribers", done: () => count("SELECT count(*) AS n FROM subscribers WHERE status = 'subscribed'") > 0 });
  app.addSetupStep({ label: inAdmin((t) => t.steps.send.title), text: inAdmin((t) => t.steps.send.text), href: "/admin/campaigns", done: () => count("SELECT count(*) AS n FROM campaigns WHERE status <> 'draft'") > 0 });
  const auditOf = (lang: SiteLang) => ({ ...adminTexts(lang).audit, ...sendingTexts(lang).audit });
  const [auditFi, auditEn] = [auditOf("fi"), auditOf("en")];
  app.addAuditLabels(Object.fromEntries(Object.keys(auditFi).map((k) => [k, { fi: auditFi[k]!, en: auditEn[k]! }])));
  app.addUsage({
    label: inAdmin((t) => t.usageSends),
    perDay: (from) => db.prepare("SELECT substr(sent_at, 1, 10) AS day, count(*) AS n FROM campaign_sends WHERE sent_at >= ? GROUP BY day").all(from) as { day: string; n: number }[],
  });
  // Exports read row by row (the control plane writes the CSV in pieces), never a whole table at once.
  const rowsOf = function* (sql: string) {
    for (const r of db.prepare(sql).iterate() as Iterable<Record<string, unknown>>) yield Object.values(r);
  };
  app.addExport({
    id: "subscribers",
    label: inAdmin((t) => t.exportSubscribers.title),
    description: inAdmin((t) => t.exportSubscribers.text),
    columns: ["email", "status", "source", "lang", "created_at", "confirmed_at", "signup_page", "signup_ip", "confirm_ip", "added_by", "delivery_event", "delivery_event_at"],
    rows: () =>
      rowsOf(
        "SELECT email, status, source, lang, created_at, confirmed_at, signup_page, signup_ip, confirm_ip, added_by, delivery_event, delivery_event_at FROM subscribers ORDER BY id",
      ),
  });
  app.addExport({
    id: "campaigns",
    label: inAdmin((t) => t.exportCampaigns.title),
    description: inAdmin((t) => t.exportCampaigns.text),
    columns: ["id", "subject", "status", "lang", "created_at", "started_at", "sent_at", "recipients", "sent", "suppressed"],
    rows: () =>
      rowsOf(
        `SELECT c.id, c.subject, c.status, c.lang, c.created_at, c.started_at, c.sent_at,
                (SELECT count(*) FROM campaign_sends s WHERE s.campaign_id = c.id) AS recipients,
                (SELECT count(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.status = 'sent') AS sent,
                (SELECT count(*) FROM campaign_sends s WHERE s.campaign_id = c.id AND s.result = 'suppressed') AS suppressed
           FROM campaigns c ORDER BY c.id`,
      ),
  });

  // ------------------------------------------------------------ the mail service's suppression list

  /**
   * Tells the mail service never to mail this address for this instance
   * again (an unsubscribe, an erasure). The service has no endpoint for it
   * yet; its own list holds hard bounces and complaints. When it gets one,
   * this function is the single place to call it.
   */
  const pushSuppression = async (_email: string): Promise<void> => {};
  const suppress = (email: string) => void pushSuppression(email).catch((err) => console.error("kamunews: suppression push failed:", err));

  // ------------------------------------------------------------ public: the front door and subscribing

  // The newsletter's own front door: the site, the subscribe form, the
  // editors' sign-in. A customer route for / replaces it.
  pages.get("/", (c) =>
    app.renderPage(c, { layout: "focus", styles: ["/_news/news.css"], main: frontPage(ui, textsFor(c).pt, site, FRONT_STAFF[app.lang(c)]) }),
  );

  /** A confirmation mail with a fresh confirm token, in `lang`; the one before it stops working. */
  const sendConfirmation = async (id: number, email: string, lang: SiteLang) => {
    const own = settings();
    const token = randomToken(24);
    db.prepare(`UPDATE subscribers SET confirm_token = ?, confirm_sent_at = ${NOW} WHERE id = ?`).run(token, id);
    const mail = confirmationMail(site, publicTexts(lang), `${base}/confirm/${token}`, { subject: own.confirm_subject, text: own.confirm_text });
    await deliverOne({ to: email, ...mail, fromName: own.from_name || undefined, replyTo: own.reply_to || undefined });
  };

  /** A confirmation mail the instance-wide backstop refused: logged, and counted for the editors. */
  const refusedByBackstop = (why: string) => {
    console.warn(`kamunews: ${why}, a confirmation mail was not sent`);
    db.prepare(
      `UPDATE settings SET confirms_refused = CASE WHEN confirms_refused_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${REFUSED_SHOWN_DAYS} days')
                                                   THEN confirms_refused + 1 ELSE 1 END,
                           confirms_refused_at = ${NOW} WHERE id = 1`,
    ).run();
  };

  // Unconfirmed sign-ups older than PENDING_DAYS are forgotten at boot and
  // then hourly (a scheduled job, so also on a machine that sleeps), not on
  // every form post.
  const purgePending = () =>
    db.prepare(`DELETE FROM subscribers WHERE status = 'pending' AND created_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${PENDING_DAYS} days')`).run();
  purgePending();
  app.cron({
    name: "forget-unconfirmed",
    title: { fi: "Vahvistamattomien tilausten poisto", en: "Forget unconfirmed sign-ups", sv: "Glöm obekräftade anmälningar" },
    schedule: { every: "1h" },
    handler: () => void purgePending(),
  });

  /** The page the form was on: its origin and path only (a query may hold anything). */
  const pageOf = (c: Context): string | null => {
    const raw = c.req.header("referer") ?? c.req.header("origin");
    if (!raw) return null;
    try {
      const u = new URL(raw);
      return `${u.origin}${u.pathname}`.slice(0, 500);
    } catch {
      return null;
    }
  };

  /**
   * The form's whole effect (and the unsubscribe page's resubscribe). The
   * caller answers the same whatever happens here, so the form never tells
   * whether an address is on the list, or whether a mail went out.
   */
  const requestSubscription = async (c: Context, email: string, evidence: { page: string | null; ip: string | null }) => {
    // The page's language becomes the subscriber's (README, "Languages").
    const lang = app.lang(c);
    if (!db.prepare("SELECT 1 FROM subscribers WHERE email = ?").get(email)) {
      if (count("SELECT count(*) AS n FROM subscribers WHERE status = 'pending'") >= MAX_PENDING) {
        return refusedByBackstop(`${MAX_PENDING} sign-ups wait for confirmation`);
      }
      db.prepare("INSERT OR IGNORE INTO subscribers (email, status, token, source, lang) VALUES (?, 'pending', ?, 'form', ?)").run(email, randomToken(24), lang);
    }
    const row = db.prepare("SELECT id, status FROM subscribers WHERE email = ?").get(email) as { id: number; status: string };
    // Subscribed: nothing to do. Bounced or complained: the mail service
    // would suppress the mail anyway, and a complaint is a clear no.
    // Unsubscribed people may come back, by confirming again.
    if (row.status !== "pending" && row.status !== "unsubscribed") return;
    // The evidence of the request the confirmation will answer.
    db.prepare("UPDATE subscribers SET signup_page = ?, signup_ip = ?, lang = ? WHERE id = ?").run(evidence.page, evidence.ip, lang, row.id);
    const recent = db
      .prepare(`SELECT 1 FROM subscribers WHERE id = ? AND confirm_sent_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${CONFIRM_EVERY_MINUTES} minutes')`)
      .get(row.id);
    if (recent) return;
    if (!limits.confirmMail.check(c, email).ok) return;
    const n = count("SELECT count(*) AS n FROM subscribers WHERE confirm_sent_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hour')");
    if (n >= CONFIRMS_PER_HOUR) return refusedByBackstop(`${n} confirmation mails in the last hour`);
    await sendConfirmation(row.id, email, lang);
  };

  routes.get("/subscribe", (c) => publicPage(c, subscribeCard(ui, textsFor(c).pt, site.name)));

  // Two callers: the plain form on the customer's site or on /subscribe
  // (form-encoded, answered with a page), and fetch from a trusted origin
  // (JSON, answered with JSON; CORS is the library's, trusted origins only).
  routes.post("/subscribe", async (c) => {
    const { pt } = textsFor(c);
    limits.subscribe.enforce(c);
    limits.subscribeNetwork.enforce(c);
    const json = (c.req.header("content-type") ?? "").includes("application/json");
    const input: Record<string, unknown> = json
      ? ((await c.req.json().catch(() => null)) ?? {})
      : await c.req.parseBody().catch(() => ({}));
    const email = normalizeEmail(input.email);
    if (!email) {
      if (json) return c.json({ error: "email is not a valid address" }, 400);
      return publicPage(c, subscribeCard(ui, pt, site.name, { error: true, email: String(input.email ?? "") }), 400);
    }
    // A bot fills every field; a person never sees this one.
    const trapped = typeof input.website === "string" && input.website !== "";
    // Not awaited: a new address costs a mail send and a known one nothing,
    // so waiting would let the response time tell them apart. A failed send
    // is logged; the person can ask again.
    const evidence = { page: pageOf(c), ip: app.clientIp(c) ?? null };
    if (!trapped) requestSubscription(c, email, evidence).catch((err) => console.error("kamunews: confirmation mail failed:", err));
    if (json) return c.json({ ok: true });
    const origin = c.req.header("origin");
    const back = origin && app.config.trustedOrigins.includes(origin) ? (c.req.header("referer") ?? origin) : null;
    return publicPage(c, checkInboxPage(ui, pt, back?.startsWith(origin!) ? back : null));
  });

  // ------------------------------------------------------------ public: confirm and unsubscribe
  //
  // Each is reached from a link with a token of its own: the confirmation
  // mail's confirm token (fresh per mail, used once), and the unsubscribe
  // token in every campaign mail. GET only shows a question; the change is a
  // POST, so a mail scanner that opens links changes nothing. A token that
  // matches nobody gets exactly the same pages, so the links reveal nothing
  // about who is on the list. The unsubscribe token never subscribes anyone:
  // "subscribe again" on that page sends a new confirmation mail.

  const tokenOf = (c: Context) => {
    const token = c.req.param("token") ?? "";
    return TOKEN.test(token) ? token : "";
  };

  routes.get("/confirm/:token", (c) => {
    const { pt } = textsFor(c);
    return publicPage(c, questionPage(ui, pt.confirmTitle, pt.confirmText(site.name), pt.confirmButton, "confirm"));
  });
  routes.post("/confirm/:token", async (c) => {
    const { pt } = textsFor(c);
    limits.tokenLink.enforce(c);
    const token = tokenOf(c);
    const row = (token
      ? db
          .prepare(
            `SELECT id, email FROM subscribers WHERE confirm_token = ? AND status IN ('pending', 'unsubscribed')
                AND confirm_sent_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${PENDING_DAYS} days')`,
          )
          .get(token)
      : undefined) as { id: number; email: string } | undefined;
    if (row) {
      db.prepare(
        `UPDATE subscribers SET status = 'subscribed', confirmed_at = ${NOW}, confirm_ip = ?, confirm_token = NULL, updated_at = ${NOW} WHERE id = ?`,
      ).run(app.clientIp(c) ?? null, row.id);
      // Fresh, proven consent outweighs an earlier erasure.
      db.prepare("DELETE FROM erased_addresses WHERE hash = ?").run(await tombstoneOf(row.email));
    }
    return publicPage(c, donePage(ui, pt.confirmedTitle, pt.confirmedText(site.name)));
  });

  const unsubscribe = (token: string) => {
    const row = db.prepare("SELECT email FROM subscribers WHERE token = ? AND status IN ('pending', 'subscribed')").get(token) as { email: string } | undefined;
    if (!row) return;
    db.prepare(`UPDATE subscribers SET status = 'unsubscribed', updated_at = ${NOW} WHERE token = ?`).run(token);
    suppress(row.email);
  };

  routes.get("/u/:token", (c) => {
    const { pt } = textsFor(c);
    return publicPage(c, questionPage(ui, pt.unsubTitle, pt.unsubText(site.name), pt.unsubButton, "unsubscribe"));
  });
  routes.post("/u/:token", async (c) => {
    const { pt } = textsFor(c);
    const token = tokenOf(c);
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    // RFC 8058 one-click: the mailbox provider POSTs List-Unsubscribe=One-Click
    // to the List-Unsubscribe URL (every campaign mail's unsubscribeUrl),
    // server to server, and reads only the status.
    if (body["List-Unsubscribe"] === "One-Click") {
      unsubscribe(token);
      return c.text("Unsubscribed\n", 200, { "cache-control": "no-store" });
    }
    limits.tokenLink.enforce(c);
    if (body.action === "resubscribe") {
      // A new opt-in: the address gets a confirmation mail, as from the
      // form, and nothing changes until it is confirmed. A forwarded
      // campaign mail's link cannot subscribe its owner again. Only an
      // unsubscribe is undone this way; bounced and complained stay.
      const row = db.prepare("SELECT email FROM subscribers WHERE token = ? AND status = 'unsubscribed'").get(token) as { email: string } | undefined;
      if (row) {
        // Not awaited, as on the form: the answer must not tell a sent mail from none.
        requestSubscription(c, row.email, { page: pageOf(c), ip: app.clientIp(c) ?? null }).catch((err) => console.error("kamunews: confirmation mail failed:", err));
      }
      return publicPage(c, checkInboxPage(ui, pt, null));
    }
    unsubscribe(token);
    return publicPage(c, donePage(ui, pt.unsubDoneTitle, pt.unsubDoneText(site.name), { button: pt.resubButton, action: "resubscribe" }));
  });

  // ------------------------------------------------------------ bounces and complaints

  /**
   * Bounces and complaints, from whichever source (the platform's feed,
   * SES through SNS), onto the subscribers, in one transaction with `also`.
   * A hard bounce or a complaint stops mail to the address; a soft bounce is
   * only shown.
   */
  const applyEvents = (events: MailEvent[], also?: () => void) => {
    db.exec("BEGIN");
    try {
      const note = db.prepare("UPDATE subscribers SET delivery_event = ?, delivery_event_at = ? WHERE email = ?");
      for (const ev of events) {
        const email = ev.address.toLowerCase();
        note.run(ev.type === "complaint" ? "complaint" : `bounce:${ev.bounceType ?? "undetermined"}`, ev.createdAt, email);
        if (ev.type === "complaint") {
          db.prepare(`UPDATE subscribers SET status = 'complained', updated_at = ${NOW} WHERE email = ?`).run(email);
        } else if (ev.type === "bounce" && ev.bounceType === "permanent") {
          db.prepare(`UPDATE subscribers SET status = 'bounced', updated_at = ${NOW} WHERE email = ? AND status <> 'complained'`).run(email);
        }
      }
      also?.();
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  };

  // Amazon SES reports through an SNS topic that POSTs here. Only a message
  // SNS signed (verified against Amazon's certificate) for the topic the
  // editors saved counts: another topic is refused before any certificate
  // is downloaded, so a subscription to it is never confirmed, and a message
  // over an hour old is refused (no replay). Re-delivered notifications
  // change nothing twice. A client whose deliveries keep failing gets 429
  // before any work (NEWS_LIMITS.hookFailure).
  routes.post("/hooks/ses", async (c) => {
    const failures = limits.hookFailure.peek(c);
    if (!failures.ok) return app.tooMany(c, failures.retryAfter);
    const s = sendingRow();
    if (s.transport !== "ses" || !s.ses_topic_arn) {
      limits.hookFailure.hit(c);
      return c.json({ error: "Not this newsletter's topic" }, 403);
    }
    const body = await c.req.text();
    let message;
    try {
      message = await verifySnsMessage(body, { fetch: fetchImpl, topicArn: s.ses_topic_arn });
    } catch (err) {
      limits.hookFailure.hit(c);
      console.warn("kamunews: refused an SNS message:", (err as Error).message);
      return c.json({ error: "Not a valid SNS message" }, 403);
    }
    if (message.Type === "SubscriptionConfirmation") {
      await confirmSnsSubscription(message, { fetch: fetchImpl });
      console.log(`kamunews: confirmed the SNS subscription to ${message.TopicArn}`);
    } else if (message.Type === "Notification") {
      const events = sesFeedbackEvents(message);
      if (events.length) applyEvents(events);
    }
    return c.json({ ok: true });
  });

  // The mail service suppresses hard bounces and complaints for this sender
  // already; reading them here keeps the list honest, the counts right, and
  // shows the editors what happened to an address.
  const syncMailEvents = async (): Promise<number> => {
    let read = 0;
    for (;;) {
      const { events_cursor } = db.prepare("SELECT events_cursor FROM settings WHERE id = 1").get() as { events_cursor: number };
      const feed = await app.mailEvents(String(events_cursor));
      if (!feed) return read;
      applyEvents(feed.events, () => db.prepare("UPDATE settings SET events_cursor = ? WHERE id = 1").run(Number(feed.nextCursor)));
      read += feed.events.length;
      if (feed.events.length === 0 || Number(feed.nextCursor) === events_cursor) return read;
    }
  };
  const syncQuietly = () => syncMailEvents().catch((err) => console.error("kamunews: reading mail events failed:", err));

  // ------------------------------------------------------------ the send loop
  //
  // Sending a campaign first writes one campaign_sends row per subscribed
  // address (in one transaction with the status change); this loop works
  // through the 'queued' rows. Every message carries the subscriber's own
  // unsubscribe URL (in the footer and in List-Unsubscribe with one-click
  // POST). Any refusal of the whole send (a wrong password, a rate limit, the
  // gate closed because the settings changed) stops the campaign with the
  // reason; an editor continues it from the campaign page, and the boot
  // resumes one that was sending.
  //
  // The customer's own account (SMTP, SES) has no idempotency key, so the
  // loop keeps at most once per recipient itself:
  //   queued    -> sending  written (committed) right before the message is
  //                         committed: the final "." of SMTP DATA, or the
  //                         SES request. Until then a crash loses nothing
  //                         (the server drops a transaction without its ".").
  //   sending   -> sent     once the server answered 250 (or SES 200).
  //   sending   -> uncertain  when the connection broke after the commit, or
  //                         the instance stopped in between (the loop turns
  //                         every leftover 'sending' row 'uncertain' when it
  //                         starts). It may have arrived; it is never sent
  //                         again. Shown with its count and why.
  //   queued    -> failed   the server refused this one recipient for good
  //                         (5xx to RCPT); the reply is kept.
  // A 4xx or a refusal of the sender or the message stops the campaign with
  // the row back to 'queued' (the server said it did not take it).
  //
  // "platform" keeps the earlier path: batches of 50 to the mail service
  // with an idempotency key per campaign and subscriber, so a resend after a
  // crash is dropped there and the row is just 'queued' until accepted.

  let running: Promise<void> | null = null;
  let closed = false;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  const stop = (campaignId: number, reason: string) => {
    console.error(`kamunews: campaign ${campaignId} stopped:`, reason);
    db.prepare(`UPDATE campaigns SET error = ?, updated_at = ${NOW} WHERE id = ?`).run(reason.slice(0, 500), campaignId);
  };
  type Recipient = { id: number; email: string; token: string; status: string; lang: string | null };
  const queuedOf = (campaignId: number, limit: number) =>
    db
      .prepare(
        `SELECT s.subscriber_id AS id, sub.email, sub.token, sub.status, sub.lang
           FROM campaign_sends s JOIN subscribers sub ON sub.id = s.subscriber_id
          WHERE s.campaign_id = ? AND s.status = 'queued' ORDER BY s.subscriber_id LIMIT ${limit}`,
      )
      .all(campaignId) as Recipient[];
  /** The footer (who sends, why, the unsubscribe link) in `lang`: the campaign's text is the editors' own and is not translated. */
  const footerOf = (lang: SiteLang, url: string) => {
    const pt = publicTexts(lang);
    return { identity: settings().footer_identity, reason: pt.footerReason(site.name), unsubscribe: pt.footerUnsubscribe, url };
  };
  const bodyFor = (campaign: { html: string; text: string }, r: Recipient) => {
    const url = `${base}/u/${r.token}`;
    const own = settings();
    // Each recipient's footer in their own language (NULL: the default).
    return { url, own, body: withFooter({ html: campaign.html, text: campaign.text }, footerOf(langOf(r.lang), url)) };
  };

  /** One batch through the platform's mail service (idempotent there). */
  const platformBatch = async (campaign: { id: number; subject: string; html: string; text: string; send_key: string }) => {
    const batch = queuedOf(campaign.id, BATCH);
    if (batch.length === 0) return "done" as const;
    const mark = db.prepare(`UPDATE campaign_sends SET status = ?, result = ?, message_id = ?, sent_at = ${NOW} WHERE campaign_id = ? AND subscriber_id = ?`);
    // Unsubscribed (or bounced) since sending started: never mailed.
    const going = batch.filter((r) => {
      if (r.status === "subscribed") return true;
      mark.run("skipped", null, null, campaign.id, r.id);
      return false;
    });
    const messages: EmailMessage[] = going.map((r) => {
      const { url, own, body } = bodyFor(campaign, r);
      return {
        to: r.email,
        subject: campaign.subject,
        ...body,
        lane: "bulk",
        idempotencyKey: `news-${campaign.send_key}-${r.id}`,
        unsubscribeUrl: url,
        fromName: own.from_name || undefined,
        replyTo: own.reply_to || undefined,
      };
    });
    let results: SendResult[];
    try {
      results = await app.sendEmailBatch(messages);
    } catch (err) {
      if (closed) return "closed" as const;
      stop(campaign.id, (err as Error).message || String(err));
      return "stopped" as const;
    }
    if (closed) return "closed" as const;
    db.exec("BEGIN");
    going.forEach((r, i) => {
      const result = results[i]!;
      mark.run(result.suppressed ? "skipped" : "sent", result.suppressed ? "suppressed" : result.status, result.id, campaign.id, r.id);
    });
    db.exec("COMMIT");
    return "more" as const;
  };

  let nextSlot = 0;
  /** Waits for the next send slot at `perSecond`. */
  const throttle = async (perSecond: number) => {
    const wait = nextSlot - Date.now();
    if (wait > 0) await sleep(wait);
    nextSlot = Math.max(nextSlot, Date.now()) + 1000 / perSecond;
  };

  /** One connection's worth of messages through the customer's own account, at most once each. */
  const ownBatch = async (campaign: { id: number; subject: string; html: string; text: string }, s: SendingRow, mailer: OwnMailer) => {
    const batch = queuedOf(campaign.id, s.per_batch);
    if (batch.length === 0) return "done" as const;
    const set = (status: string, reply: string | null, messageId: string | null, subscriberId: number, from = "queued") =>
      db
        .prepare(`UPDATE campaign_sends SET status = ?, reply = ?, message_id = ?, sent_at = ${NOW} WHERE campaign_id = ? AND subscriber_id = ? AND status = ?`)
        .run(status, reply, messageId, campaign.id, subscriberId, from);
    let session;
    try {
      session = await mailer.open();
    } catch (err) {
      if (!closed) stop(campaign.id, (err as Error).message);
      return "stopped" as const;
    }
    try {
      for (const r of batch) {
        if (closed) return "closed" as const;
        // Read again now: an unsubscribe while the campaign runs counts.
        const now = db.prepare("SELECT status FROM subscribers WHERE id = ?").get(r.id) as { status: string } | undefined;
        if (now?.status !== "subscribed") {
          set("skipped", null, null, r.id);
          continue;
        }
        await throttle(s.per_second);
        if (closed) return "closed" as const;
        const { url, own, body } = bodyFor(campaign, r);
        try {
          const result = await session.send(
            { to: r.email, subject: campaign.subject, ...body, replyTo: own.reply_to || undefined, unsubscribeUrl: url },
            // Committed to the database before the message is: a crash after this point leaves 'sending', never a resend.
            { beforeCommit: () => void set("sending", null, null, r.id) },
          );
          if (result.status === "sent") set("sent", result.reply, result.messageId, r.id, "sending");
          else set("failed", result.reply, null, r.id);
        } catch (err) {
          if (closed) return "closed" as const;
          const e = err as MailTransportError;
          if (e.uncertain) set("uncertain", e.message.slice(0, 500), null, r.id, "sending");
          // Not committed (refused, or broken before the "."): back in the queue.
          else set("queued", null, null, r.id, "sending");
          stop(campaign.id, e.message);
          return "stopped" as const;
        }
      }
      return "more" as const;
    } finally {
      await session.close().catch(() => {});
    }
  };

  const runQueue = async () => {
    await syncQuietly();
    // Handed over when the instance stopped, answer never recorded: may have arrived, never sent again.
    db.prepare("UPDATE campaign_sends SET status = 'uncertain', reply = 'The instance stopped while the server had the message' WHERE status = 'sending'").run();
    while (!closed) {
      const campaign = db
        .prepare("SELECT id, subject, html, text, send_key FROM campaigns WHERE status = 'sending' AND error IS NULL ORDER BY id LIMIT 1")
        .get() as { id: number; subject: string; html: string; text: string; send_key: string } | undefined;
      if (!campaign) return;
      const s = sendingRow();
      const ready = await readiness(s);
      if (closed) return;
      let outcome: "done" | "more" | "stopped" | "closed";
      if (!ready.ready) {
        // Stored, so in the default language: no one request asked.
        stop(campaign.id, sendingTexts(site.lang).stoppedNotReady(ready.reasons.join(" ")));
        continue;
      }
      if (s.transport === "platform") outcome = await platformBatch(campaign);
      else outcome = await ownBatch(campaign, s, mailerOf(s)!);
      if (outcome === "closed") return;
      if (outcome === "done") db.prepare(`UPDATE campaigns SET status = 'sent', sent_at = ${NOW}, updated_at = ${NOW} WHERE id = ?`).run(campaign.id);
    }
  };

  const sendQueued = (): Promise<void> => {
    running ??= runQueue()
      .catch((err) => {
        if (!closed) console.error("kamunews: the send loop failed:", err);
      })
      .finally(() => {
        running = null;
      });
    return running;
  };

  // ------------------------------------------------------------ editors: shared

  /**
   * The newsletter rule (README, "Languages"): a campaign with no language
   * goes to every subscriber; one with a language only to the subscribers of
   * that language, a subscriber with none counting as the default. The
   * send, the counts before it and the agents' tools all use this.
   */
  const AUDIENCE = "status = 'subscribed' AND (? IS NULL OR coalesce(lang, ?) = ?)";
  const audienceArgs = (lang: string | null) => [lang, site.lang, lang] as const;
  const recipientIds = (lang: string | null) =>
    (db.prepare(`SELECT id FROM subscribers WHERE ${AUDIENCE} ORDER BY id`).all(...audienceArgs(lang)) as { id: number }[]).map((r) => r.id);
  const recipientCount = (lang: string | null) => (db.prepare(`SELECT count(*) AS n FROM subscribers WHERE ${AUDIENCE}`).get(...audienceArgs(lang)) as { n: number }).n;

  /** A ?done= key as a success alert. */
  const flash = (c: Context, messages: Record<string, string>): Html | "" => {
    const done = c.req.query("done");
    return done && messages[done] ? ui.alert({ tone: "success", text: messages[done]! }) : "";
  };

  // ------------------------------------------------------------ editors: campaigns

  const campaignOf = (c: Context) => campaignById(Number(c.req.param("id")));
  const campaignById = (id: number) => {
    const row = Number.isSafeInteger(id)
      ? (db.prepare("SELECT id, subject, status, error, updated_at, started_at, sent_at, lang, document FROM campaigns WHERE id = ?").get(id) as
          | (CampaignRow & { document: string })
          | undefined)
      : undefined;
    if (!row) throw new HTTPException(404, { message: "No such campaign" });
    return row;
  };
  const countsOf = (id: number): SendCounts => {
    const counts = { queued: 0, sent: 0, skipped: 0, suppressed: 0, uncertain: 0, failed: 0, total: 0 };
    for (const r of db.prepare("SELECT status, result, count(*) AS n FROM campaign_sends WHERE campaign_id = ? GROUP BY status, result").all(id) as {
      status: "queued" | "sending" | "sent" | "skipped" | "uncertain" | "failed";
      result: string | null;
      n: number;
    }[]) {
      if (r.result === "suppressed") counts.suppressed += r.n;
      else counts[r.status === "sending" ? "queued" : r.status] += r.n;
      counts.total += r.n;
    }
    return counts;
  };

  routes.get("/admin/campaigns", async (c) => {
    await requireEditor(c);
    const { at, fmt } = textsFor(c);
    const requested = c.req.query("status") as CampaignStatus | undefined;
    const status = requested && ["draft", "sending", "sent"].includes(requested) ? requested : "all";
    const rows = (
      db
        .prepare("SELECT id, subject, status, error, updated_at, started_at, sent_at, lang FROM campaigns WHERE (? = 'all' OR status = ?) ORDER BY id DESC")
        .all(status, status) as unknown as CampaignRow[]
    ).map((r) => ({ ...r, ...countsOf(r.id) }));
    const counts = { all: 0, draft: 0, sending: 0, sent: 0 };
    for (const r of db.prepare("SELECT status, count(*) AS n FROM campaigns GROUP BY status").all() as { status: CampaignStatus; n: number }[]) {
      counts[r.status] = r.n;
      counts.all += r.n;
    }
    return app.renderAppPage(c, {
      title: at.campaigns,
      description: at.campaignsDescription,
      actions: counts.all > 0 ? newCampaignButton(ui, at) : undefined,
      main: campaignsList(ui, at, fmt, { rows, counts, status }),
      styles: ["/_news/news.css"],
    });
  });

  /** A language for a campaign's audience: "", "all" or null is everyone, else one of the site's languages. */
  const audienceOf = (raw: unknown): string | null => {
    if (raw === null || raw === undefined || raw === "" || raw === "all") return null;
    if (!isLang(raw, site.langs)) throw new HTTPException(400, { message: `lang must be all (everyone) or one of ${site.langs.join(", ")}` });
    return raw;
  };

  /**
   * A new draft from the starter document (Heading, Text, Button,
   * Signature), its sample text in the audience's language, else `starter`
   * (the editor's page language). `lang`: the audience, null everyone.
   */
  const createCampaign = (by: Actor, starter: SiteLang, lang: string | null = null): number => {
    const doc = starterDocument(site, publicTexts(langOf(lang ?? starter)), app.config.trustedOrigins[0] ?? base);
    const { lastInsertRowid } = db.prepare("INSERT INTO campaigns (subject, document, lang) VALUES (?, ?, ?)").run(subjectOf(doc), JSON.stringify(doc), lang);
    app.audit(by, "campaign.create", `#${lastInsertRowid}`);
    return Number(lastInsertRowid);
  };

  routes.post("/admin/campaigns", async (c) => {
    const editor = await requireEditor(c);
    return c.redirect(`/admin/campaigns/${createCampaign(editor, app.lang(c))}`, 303);
  });

  /** Sets a draft's audience (not audited: saved like the editor's other changes). */
  const setCampaignLang = (campaign: CampaignRow, lang: string | null) => {
    if (campaign.status !== "draft") throw new HTTPException(409, { message: "Only a draft can be edited" });
    db.prepare(`UPDATE campaigns SET lang = ?, updated_at = ${NOW} WHERE id = ?`).run(lang, campaign.id);
  };

  routes.post("/admin/campaigns/:id{[0-9]+}/lang", async (c) => {
    await requireEditor(c);
    const campaign = campaignOf(c);
    const body = await c.req.parseBody();
    setCampaignLang(campaign, audienceOf(body.lang));
    return c.redirect(`/admin/campaigns/${campaign.id}?done=lang`, 303);
  });

  routes.get("/admin/campaigns/:id{[0-9]+}", async (c) => {
    const editor = await requireEditor(c);
    const { at, st, fmt } = textsFor(c);
    const campaign = campaignOf(c);
    const crumbs = [{ label: at.campaigns, href: "/admin/campaigns" }, { label: campaign.subject || at.noSubject }];
    const messages = { test: at.testSent(editor.email), lang: at.audienceSaved };
    if (campaign.status !== "draft") {
      return app.renderAppPage(c, {
        title: campaign.subject || at.noSubject,
        description: ui.badge(at.campaignStatus[campaign.status], campaign.status === "sent" ? "success" : "accent"),
        breadcrumbs: crumbs,
        actions: ui.button({ label: at.preview, icon: "eye", href: `/admin/campaigns/${campaign.id}/preview`, attrs: { target: "_blank", rel: "noopener" } }),
        main: campaignProgress(ui, at, st, fmt, campaign, countsOf(campaign.id), flash(c, messages)),
        styles: ["/_news/news.css"],
        scripts: ["/_news/admin.js"],
      });
    }
    return app.renderAppPage(c, {
      title: campaign.subject || at.noSubject,
      description: at.draftDescription,
      breadcrumbs: crumbs,
      width: "full",
      actions: draftActions(ui, at, campaign.id),
      main: draftMain(ui, at, st, {
        id: campaign.id,
        subject: campaign.subject,
        recipients: recipientCount(campaign.lang),
        footerMissing: settings().footer_identity.trim() === "",
        sendingReady: (await readiness()).ready,
        flash: flash(c, messages),
        bridge: randomToken(18),
        lang: campaign.lang,
        langs: site.langs,
      }),
      styles: ["/_news/news.css"],
      scripts: ["/_news/editor-host.js"],
    });
  });

  // The editor, alone in a document the campaign page frames. Its
  // CSS-in-JS (emotion, under MUI) writes <style> tags at run time and its
  // canvas shows the mail's HTML with style attributes; this document alone
  // lets those in (the tags by a nonce emotion puts on each, see editorCsp)
  // and shows images from any https address (the mail's own images).
  // Scripts stay same-origin only, and the campaign page keeps the
  // library's CSP as it is. The document is sandboxed (CSP sandbox and the
  // frame's sandbox attribute, scripts only): an opaque origin, so the
  // campaign's own HTML (Html and Markdown blocks) acts as nobody, and its
  // calls go through the campaign page (public/editor-host.js).
  routes.get("/admin/campaigns/:id{[0-9]+}/editor", async (c) => {
    const editor = await requireEditor(c);
    const campaign = campaignOf(c);
    if (campaign.status !== "draft") return c.redirect(`/admin/campaigns/${campaign.id}`, 303);
    const nonce = randomToken(18);
    // The editor's own UI (data-locale) and status texts in the page's language.
    const lang = app.lang(c);
    return c.html(editorDocument(adminTexts(lang), { id: campaign.id, lang, nonce, editorEmail: editor.email, parent: new URL(base).origin }), 200, {
      "content-security-policy": editorCsp(nonce),
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
      "cache-control": "no-store",
    });
  });

  // The rendered mail as a recipient gets it (the footer's link is a dummy
  // that unsubscribes nobody). Its own CSP: a sandboxed document with no
  // script at all, inline styles (mail HTML is all inline styles) and
  // images from anywhere, framed by this origin only.
  // The footer in the campaign's language, or for everyone the page's
  // (each subscriber gets theirs).
  routes.get("/admin/campaigns/:id{[0-9]+}/preview", async (c) => {
    await requireEditor(c);
    const campaign = campaignOf(c);
    const frozen = db.prepare("SELECT html, text FROM campaigns WHERE id = ?").get(campaign.id) as { html: string | null; text: string | null };
    const body = frozen.html !== null ? { html: frozen.html, text: frozen.text ?? "" } : renderDocument(checkDocument(JSON.parse(campaign.document)));
    const { html: page } = withFooter(body, footerOf(langOf(campaign.lang ?? app.lang(c)), `${base}/u/preview-not-a-subscriber`));
    return c.html(page, 200, {
      "content-security-policy": "sandbox; default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; frame-ancestors 'self'",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    });
  });

  routes.get("/admin/api/campaigns/:id{[0-9]+}", async (c) => {
    await requireEditor(c);
    const campaign = campaignOf(c);
    return c.json({ id: campaign.id, subject: campaign.subject, status: campaign.status, lang: campaign.lang, document: JSON.parse(campaign.document), ...countsOf(campaign.id) });
  });

  /**
   * Saves a draft as the editor does: the editor's document (checked and
   * rendered now, so a document the renderer cannot handle is refused while
   * it is edited, not at send) and the subject (default the document's own).
   * Not audited: the editor saves as it goes.
   */
  const saveCampaign = (campaign: CampaignRow, input: { document?: unknown; subject?: unknown } | null) => {
    if (campaign.status !== "draft") throw new HTTPException(409, { message: "Only a draft can be edited" });
    let doc: EditorDocument;
    try {
      doc = checkDocument(input?.document);
      // Rendered now too, so a document the renderer cannot handle is refused while it is being edited, not at send.
      renderDocument(doc);
    } catch (err) {
      throw new HTTPException(400, { message: `The document cannot be used: ${(err as Error).message}` });
    }
    const subject = (typeof input?.subject === "string" ? input.subject : subjectOf(doc)).trim().slice(0, 500);
    if (/[\r\n]/.test(subject)) throw new HTTPException(400, { message: "subject must be one line" });
    db.prepare(`UPDATE campaigns SET document = ?, subject = ?, updated_at = ${NOW} WHERE id = ?`).run(JSON.stringify(doc), subject, campaign.id);
  };

  routes.put("/admin/api/campaigns/:id{[0-9]+}", async (c) => {
    await requireEditor(c);
    saveCampaign(campaignOf(c), await c.req.json().catch(() => null));
    return c.json({ ok: true });
  });

  /**
   * A test goes to the signed-in editor only, exactly as a recipient would
   * get it: the footer in the campaign's language, for everyone in `lang`
   * (the editor's page; a tool's, the default).
   */
  const sendTest = async (editor: { email: string }, campaign: CampaignRow & { document: string }, lang: SiteLang) => {
    if (!campaign.subject) throw new HTTPException(400, { message: adminTexts(lang).needsSubject });
    const own = settings();
    const body = withFooter(renderDocument(checkDocument(JSON.parse(campaign.document))), footerOf(langOf(campaign.lang ?? lang), `${base}/u/preview-not-a-subscriber`));
    try {
      await deliverOne({ to: editor.email, subject: `[Test] ${campaign.subject}`, ...body, fromName: own.from_name || undefined, replyTo: own.reply_to || undefined });
    } catch (err) {
      throw new HTTPException(502, { message: (err as Error).message });
    }
  };
  routes.post("/admin/api/campaigns/:id{[0-9]+}/test", async (c) => {
    const editor = await requireEditor(c);
    limits.testMail.enforce(c, editor.id);
    await sendTest(editor, campaignOf(c), app.lang(c));
    return c.json({ ok: true, to: editor.email });
  });
  routes.post("/admin/campaigns/:id{[0-9]+}/test", async (c) => {
    const editor = await requireEditor(c);
    limits.testMail.enforce(c, editor.id);
    const campaign = campaignOf(c);
    await sendTest(editor, campaign, app.lang(c));
    return c.redirect(`/admin/campaigns/${campaign.id}?done=test`, 303);
  });

  /** What a draft must have before it goes to subscribers: the sender's footer, sending set up and tested, a subject. Refusals in `lang`. */
  const sendChecks = async (campaign: CampaignRow, lang: SiteLang) => {
    const { at, st } = textsOf(lang);
    if (settings().footer_identity.trim() === "") throw new HTTPException(400, { message: at.needsFooter });
    if (!(await readiness()).ready) throw new HTTPException(400, { message: st.needsSending });
    if (!campaign.subject) throw new HTTPException(400, { message: at.needsSubject });
  };

  /**
   * Sends a draft to its audience (AUDIENCE): the recipients are fixed and
   * the mail rendered in one transaction with the status change, then the
   * send loop works through them. `guard` runs inside that transaction
   * before anything changes (the agents' confirmation check); it throws to
   * refuse. False when the campaign was no longer a draft.
   */
  const startCampaign = async (campaign: CampaignRow & { document: string }, by: Actor, lang: SiteLang, guard?: () => void): Promise<boolean> => {
    if (campaign.status !== "draft") return false;
    await sendChecks(campaign, lang);
    const { html: body, text } = renderDocument(checkDocument(JSON.parse(campaign.document)));
    let started = false;
    db.exec("BEGIN IMMEDIATE");
    try {
      guard?.();
      const result = db
        .prepare(
          `UPDATE campaigns SET status = 'sending', html = ?, text = ?, send_key = ?, started_at = ${NOW}, updated_at = ${NOW}
            WHERE id = ? AND status = 'draft'`,
        )
        .run(body, text, randomToken(12), campaign.id);
      if (result.changes === 1) {
        // The audience as the campaign row has it now (in this transaction), not as the caller read it.
        const { lang: audience } = db.prepare("SELECT lang FROM campaigns WHERE id = ?").get(campaign.id) as { lang: string | null };
        db.prepare(`INSERT INTO campaign_sends (campaign_id, subscriber_id) SELECT ?, id FROM subscribers WHERE ${AUDIENCE}`).run(campaign.id, ...audienceArgs(audience));
        started = true;
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    if (!started) return false;
    app.audit(by, "campaign.send", `#${campaign.id}`, campaign.subject);
    void sendQueued();
    return true;
  };

  routes.post("/admin/campaigns/:id{[0-9]+}/send", async (c) => {
    const editor = await requireEditor(c);
    const campaign = campaignOf(c);
    await startCampaign(campaign, editor, app.lang(c));
    return c.redirect(`/admin/campaigns/${campaign.id}`, 303);
  });

  /** Clears a stopped send's error and starts the loop again (also a send that was not stopped: the loop is left alone then). */
  const resumeCampaign = (campaign: CampaignRow, by: Actor) => {
    db.prepare(`UPDATE campaigns SET error = NULL, updated_at = ${NOW} WHERE id = ? AND status = 'sending'`).run(campaign.id);
    app.audit(by, "campaign.resume", `#${campaign.id}`, campaign.subject);
    void sendQueued();
  };

  routes.post("/admin/campaigns/:id{[0-9]+}/resume", async (c) => {
    const editor = await requireEditor(c);
    const campaign = campaignOf(c);
    resumeCampaign(campaign, editor);
    return c.redirect(`/admin/campaigns/${campaign.id}`, 303);
  });

  /** Deletes a draft (never one sent or sending); true when it went. */
  const deleteDraft = (campaign: CampaignRow, by: Actor): boolean => {
    const gone = db.prepare("DELETE FROM campaigns WHERE id = ? AND status = 'draft'").run(campaign.id);
    if (gone.changes === 1) app.audit(by, "campaign.delete", `#${campaign.id}`, campaign.subject);
    return gone.changes === 1;
  };

  routes.post("/admin/campaigns/:id{[0-9]+}/delete", async (c) => {
    const editor = await requireEditor(c);
    deleteDraft(campaignOf(c), editor);
    return c.redirect("/admin/campaigns", 303);
  });

  // ------------------------------------------------------------ editors: subscribers

  /**
   * The subscribers list: by status and a part of the address, newest
   * first, `limit` from `offset`, with the total and the count per status
   * (for the same search).
   */
  const searchSubscribers = (status: SubscriberStatus | "all", q: string, limit = 0, offset = 0) => {
    const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const where = "(? = 'all' OR status = ?) AND (? = '' OR email LIKE ? ESCAPE '\\')";
    const total = (db.prepare(`SELECT count(*) AS n FROM subscribers WHERE ${where}`).get(status, status, q, like) as { n: number }).n;
    const rows = limit
      ? (db
          .prepare(`SELECT id, email, status, source, created_at, confirmed_at, delivery_event, lang FROM subscribers WHERE ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
          .all(status, status, q, like, limit, offset) as unknown as SubscriberRow[])
      : [];
    const counts = { all: 0, pending: 0, subscribed: 0, unsubscribed: 0, bounced: 0, complained: 0 };
    for (const r of db.prepare("SELECT status, count(*) AS n FROM subscribers WHERE (? = '' OR email LIKE ? ESCAPE '\\') GROUP BY status").all(q, like) as {
      status: SubscriberStatus;
      n: number;
    }[]) {
      counts[r.status] = r.n;
      counts.all += r.n;
    }
    return { total, rows, counts };
  };

  routes.get("/admin/subscribers", async (c) => {
    await requireEditor(c);
    const { at, fmt } = textsFor(c);
    await syncQuietly();
    const requested = c.req.query("status") as SubscriberStatus | undefined;
    const status = requested && SUBSCRIBER_STATUSES.includes(requested) ? requested : "all";
    const q = (c.req.query("q") ?? "").trim().toLowerCase().slice(0, 254);
    const total = searchSubscribers(status, q).total;
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const page = Math.min(Math.max(1, Number(c.req.query("page")) || 1), pages);
    const { rows, counts } = searchSubscribers(status, q, PER_PAGE, (page - 1) * PER_PAGE);
    const href = (p: { status?: SubscriberStatus | "all"; page?: number; q?: string }) => {
      const u = new URLSearchParams();
      const s = p.status ?? status;
      if (s !== "all") u.set("status", s);
      const query = p.q ?? q;
      if (query) u.set("q", query);
      const n = p.page ?? page;
      if (n > 1) u.set("page", String(n));
      const qs = u.toString();
      return `/admin/subscribers${qs ? `?${qs}` : ""}`;
    };
    const imported = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(c.req.query("imported") ?? "");
    const notice = imported
      ? ui.alert({ tone: "success", text: at.imported(...(imported.slice(1).map(Number) as [number, number, number, number, number])) })
      : flash(c, { erased: at.erasedDone });
    // Confirmation mails the backstop refused lately: people who were told to check their inbox and got nothing.
    const refused = db
      .prepare(
        `SELECT confirms_refused AS n, confirms_refused_at AS at FROM settings
          WHERE id = 1 AND confirms_refused_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-${REFUSED_SHOWN_DAYS} days')`,
      )
      .get() as { n: number; at: string } | undefined;
    const backstop = refused ? ui.alert({ tone: "warning", text: at.confirmsRefused(refused.n, fmt.dateTime(refused.at)) }) : "";
    return app.renderAppPage(c, {
      title: at.subscribers,
      description: at.subscribersDescription,
      actions: html`${""}${ui.button({
        label: at.importButton,
        icon: "plus",
        variant: "primary",
        attrs: { "data-kb-open": "news-import" },
      })}`,
      main: html`${ui.region("subscribers", html`${backstop}${notice}${subscribersList(ui, at, fmt, { rows, counts, status, q, page, pages, total, perPage: PER_PAGE, href })}`)}${importDialog(ui, at)}`,
      styles: ["/_news/news.css"],
    });
  });

  /**
   * The editor vouches for consent of imported addresses, so they are
   * subscribed at once (a pending one too). An address that unsubscribed,
   * bounced, complained or was erased is never changed by an import.
   */
  const importAddresses = async (text: string, by: string) => {
    const result = { added: 0, upgraded: 0, kept: 0, refused: 0, invalid: 0 };
    const emails: string[] = [];
    const seen = new Set<string>();
    for (const line of text.split(/\r?\n/)) {
      if (line.trim() === "") continue;
      // A CSV row: the first field that is an address. A header row has none and is skipped as invalid.
      const fields = line.split(/[,;\t]/).map((f) => f.trim().replace(/^"(.*)"$/, "$1"));
      const email = fields.map(normalizeEmail).find((f) => f !== null);
      if (!email) {
        result.invalid++;
        continue;
      }
      if (seen.has(email)) continue;
      seen.add(email);
      emails.push(email);
    }
    // In batches: one promise per address of a 200 000-line file at once is tens of MB on a small machine.
    const hashes: string[] = [];
    for (let i = 0; i < emails.length; i += 1000) hashes.push(...(await Promise.all(emails.slice(i, i + 1000).map(tombstoneOf))));
    const erased = db.prepare("SELECT 1 FROM erased_addresses WHERE hash = ?");
    const insert = db.prepare("INSERT OR IGNORE INTO subscribers (email, status, token, source, added_by) VALUES (?, 'subscribed', ?, 'import', ?)");
    const upgrade = db.prepare(`UPDATE subscribers SET status = 'subscribed', source = 'import', added_by = ?, updated_at = ${NOW} WHERE email = ? AND status = 'pending'`);
    const statusOf = db.prepare("SELECT status FROM subscribers WHERE email = ?");
    db.exec("BEGIN");
    try {
      emails.forEach((email, i) => {
        if (erased.get(hashes[i]!)) result.refused++;
        else if (insert.run(email, randomToken(24), by).changes === 1) result.added++;
        else if (upgrade.run(by, email).changes === 1) result.upgraded++;
        else if ((statusOf.get(email) as { status: string }).status === "subscribed") result.kept++;
        else result.refused++;
      });
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    return result;
  };

  /** An import, audited with how many it subscribed. */
  const importSubscribers = async (text: string, by: Actor) => {
    const r = await importAddresses(text, by.email);
    app.audit(by, "subscriber.import", undefined, String(r.added + r.upgraded));
    return r;
  };

  routes.post("/admin/subscribers/import", async (c) => {
    const editor = await requireEditor(c);
    const body = await c.req.parseBody();
    let text = typeof body.addresses === "string" ? body.addresses : "";
    if (body.file instanceof File && body.file.size > 0) {
      if (body.file.size > 5_000_000) throw new HTTPException(413, { message: "The file is larger than 5 MB" });
      text += `\n${await body.file.text()}`;
    }
    const r = await importSubscribers(text, editor);
    return c.redirect(`/admin/subscribers?imported=${r.added}.${r.upgraded}.${r.kept}.${r.refused}.${r.invalid}`, 303);
  });

  const subscriberOf = (c: Context): SubscriberDetail => subscriberById(Number(c.req.param("id")));
  const subscriberById = (id: number): SubscriberDetail => {
    const row = Number.isSafeInteger(id)
      ? (db
          .prepare(
            `SELECT s.*, (SELECT count(*) FROM campaign_sends x WHERE x.subscriber_id = s.id AND x.status = 'sent') AS received
               FROM subscribers s WHERE s.id = ?`,
          )
          .get(id) as SubscriberDetail | undefined)
      : undefined;
    if (!row) throw new HTTPException(404, { message: "No such subscriber" });
    return row;
  };

  routes.get("/admin/subscribers/:id{[0-9]+}", async (c) => {
    await requireEditor(c);
    const { at, fmt } = textsFor(c);
    const s = subscriberOf(c);
    // Their language, shown only where the site has more than one.
    const language = site.langs.length > 1 ? LANG_NAMES[langOf(s.lang)] : null;
    return app.renderAppPage(c, {
      title: s.email,
      breadcrumbs: [{ label: at.subscribers, href: "/admin/subscribers" }, { label: s.email }],
      width: "narrow",
      main: subscriberMain(ui, at, fmt, s, { flash: flash(c, { unsubscribed: at.unsubscribedDone }), language }),
      styles: ["/_news/news.css"],
    });
  });

  /** Unsubscribes a pending or subscribed address (true when it changed); the others stay as they are. */
  const unsubscribeSubscriber = (s: SubscriberDetail, by: Actor): boolean => {
    const changed = db.prepare(`UPDATE subscribers SET status = 'unsubscribed', updated_at = ${NOW} WHERE id = ? AND status IN ('pending', 'subscribed')`).run(s.id);
    if (changed.changes === 1) {
      app.audit(by, "subscriber.unsubscribe", `#${s.id}`);
      suppress(s.email);
    }
    return changed.changes === 1;
  };

  routes.post("/admin/subscribers/:id{[0-9]+}/unsubscribe", async (c) => {
    const editor = await requireEditor(c);
    const s = subscriberOf(c);
    unsubscribeSubscriber(s, editor);
    return c.redirect(`/admin/subscribers/${s.id}?done=unsubscribed`, 303);
  });

  // Erasure (GDPR art. 17): the row and everything about the person goes,
  // their sends with it. What stays is a salted hash of the address, so an
  // import can never add them again (their objection to mail outlives the
  // data). Editors, like all subscriber work (README: "erase a subscriber on
  // request"); it cannot be undone, so the page asks first.
  const eraseSubscriber = async (s: SubscriberDetail, by: Actor) => {
    const hash = await tombstoneOf(s.email);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("INSERT OR IGNORE INTO erased_addresses (hash) VALUES (?)").run(hash);
      db.prepare("DELETE FROM subscribers WHERE id = ?").run(s.id);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
    suppress(s.email);
    // The id only: the address is what was erased.
    app.audit(by, "subscriber.erase", `#${s.id}`);
  };

  routes.post("/admin/subscribers/:id{[0-9]+}/erase", async (c) => {
    const editor = await requireEditor(c);
    await eraseSubscriber(subscriberOf(c), editor);
    return c.redirect("/admin/subscribers?done=erased", 303);
  });

  // ------------------------------------------------------------ editors: settings

  const settingsPage = (c: Context, error?: string, values?: Settings) => {
    const { at, pt } = textsFor(c);
    return app.renderAppPage(c, {
      title: at.settings,
      description: at.settingsDescription,
      width: "narrow",
      status: error ? 400 : 200,
      main: settingsMain(ui, at, values ?? settings(), {
        site: site.name,
        flash: flash(c, { saved: at.settingsSaved }),
        error,
        snippet: formSnippet(base, pt),
        origins: app.config.trustedOrigins,
      }),
      styles: ["/_news/news.css"],
    });
  };

  routes.get("/admin/settings", async (c) => {
    await requireEditor(c);
    return settingsPage(c);
  });

  // The sender's identity, saved by an editor (audited).
  // Each card posts its own fields; a field not in the form keeps its value.
  routes.post("/admin/settings", async (c) => {
    const editor = await requireEditor(c);
    const body = await c.req.parseBody();
    const now = settings();
    const str = (k: keyof Settings, max: number) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, max) : now[k]);
    const next: Settings = {
      from_name: str("from_name", 100).replace(/[\r\n]+/g, " "),
      reply_to: str("reply_to", 254),
      footer_identity: str("footer_identity", 500).replace(/\r\n/g, "\n"),
      confirm_subject: str("confirm_subject", 200).replace(/[\r\n]+/g, " "),
      confirm_text: str("confirm_text", 2000).replace(/\r\n/g, "\n"),
    };
    if (next.reply_to && !normalizeEmail(next.reply_to)) return settingsPage(c, textsFor(c).at.invalidReplyTo, next);
    db.prepare("UPDATE settings SET from_name = ?, reply_to = ?, footer_identity = ?, confirm_subject = ?, confirm_text = ? WHERE id = 1").run(
      next.from_name,
      next.reply_to && normalizeEmail(next.reply_to)!,
      next.footer_identity,
      next.confirm_subject,
      next.confirm_text,
    );
    app.audit(editor, "settings.update", undefined, Object.keys(body).filter((k) => k in now).join(" "));
    return c.redirect("/admin/settings?done=saved", 303);
  });

  // ------------------------------------------------------------ editors: sending

  type InvalidField = keyof ReturnType<typeof sendingTexts>["invalid"];
  const sendingPage = async (c: Context, editor: User, extra: { invalid?: { field: InvalidField; values: SendingRow }; dns?: { check?: SenderDomainCheck; error?: string; selector: string } } = {}) => {
    const { st, fmt } = textsFor(c);
    const row = sendingRow();
    const mailer = mailerOf(row);
    const failed = c.req.query("done") === "test-failed";
    return app.renderAppPage(c, {
      title: st.title,
      description: st.description,
      width: "narrow",
      status: extra.invalid ? 400 : 200,
      main: sendingMain(ui, st, fmt, {
        row,
        readiness: await readiness(row, app.lang(c)),
        secrets: mailer?.secrets() ?? [],
        editorEmail: editor.email,
        hookUrl: `${base}/hooks/ses`,
        flash: failed ? ui.alert({ tone: "danger", text: st.testFailedFlash }) : flash(c, { saved: st.saved, tested: st.tested, throttle: st.throttleSaved }),
        invalid: extra.invalid,
        dns: extra.dns,
      }),
      styles: ["/_news/news.css"],
    });
  };

  routes.get("/admin/sending", async (c) => {
    const editor = await requireEditor(c);
    if (c.req.query("dns") === undefined) return sendingPage(c, editor);
    // The deliverability checklist, on request: DNS-over-HTTPS lookups of the From domain.
    const selector = (c.req.query("selector") ?? "").trim().slice(0, 63);
    const domain = sendingRow().from_address.split("@")[1];
    if (!domain) return sendingPage(c, editor);
    limits.dnsCheck.enforce(c, editor.id);
    try {
      const check = await checkSenderDomain(domain, { fetch: fetchImpl, selectors: selector ? [selector] : undefined });
      return sendingPage(c, editor, { dns: { check, selector } });
    } catch (err) {
      return sendingPage(c, editor, { dns: { error: (err as Error).message, selector } });
    }
  });

  // How mail goes out (audited by field name). Saving changes the
  // configuration's fingerprint unless nothing changed, which closes the
  // gate until the next test.
  routes.post("/admin/sending", async (c) => {
    const editor = await requireEditor(c);
    const body = await c.req.parseBody();
    const now = sendingRow();
    const str = (k: string, max: number) => (typeof body[k] === "string" ? (body[k] as string).trim().slice(0, max) : "");
    const transport = str("transport", 10);
    const next: SendingRow = {
      ...now,
      transport: (["smtp", "ses", "platform"].includes(transport) ? transport : now.transport) as SendingRow["transport"],
      from_address: str("from_address", 254).toLowerCase(),
      smtp_host: str("smtp_host", 253).toLowerCase(),
      smtp_port: Number(str("smtp_port", 5) || 587),
      smtp_security: str("smtp_security", 10) === "tls" ? "tls" : "starttls",
      smtp_username: str("smtp_username", 254),
      ses_region: str("ses_region", 30).toLowerCase(),
      ses_topic_arn: str("ses_topic_arn", 400),
    };
    const invalid = (field: InvalidField) => sendingPage(c, editor, { invalid: { field, values: next } });
    if (!["smtp", "ses", "platform"].includes(transport)) return invalid("transport");
    if (next.transport !== "platform" && !isMailAddress(next.from_address)) return invalid("from");
    if (next.from_address && !isMailAddress(next.from_address)) return invalid("from");
    if (next.transport === "smtp" && !HOST.test(next.smtp_host)) return invalid("host");
    if (next.smtp_host && !HOST.test(next.smtp_host)) return invalid("host");
    if (!Number.isInteger(next.smtp_port) || next.smtp_port < 1 || next.smtp_port > 65535) return invalid("port");
    if (next.transport === "ses" && !REGION.test(next.ses_region)) return invalid("region");
    if (next.ses_region && !REGION.test(next.ses_region)) return invalid("region");
    if (next.ses_topic_arn && !TOPIC_ARN.test(next.ses_topic_arn)) return invalid("topic");
    db.prepare(
      `UPDATE sending SET transport = ?, from_address = ?, smtp_host = ?, smtp_port = ?, smtp_security = ?, smtp_username = ?, ses_region = ?, ses_topic_arn = ? WHERE id = 1`,
    ).run(next.transport, next.from_address, next.smtp_host, next.smtp_port, next.smtp_security, next.smtp_username, next.ses_region, next.ses_topic_arn);
    const changed = (Object.keys(next) as (keyof SendingRow)[]).filter((k) => next[k] !== now[k]);
    app.audit(editor, "sending.update", undefined, changed.join(" "));
    return c.redirect("/admin/sending?done=saved", 303);
  });

  routes.post("/admin/sending/throttle", async (c) => {
    const editor = await requireEditor(c);
    const body = await c.req.parseBody();
    const perSecond = Number(String(body.per_second ?? "").replace(",", "."));
    const perBatch = Number(body.per_batch);
    if (!(perSecond >= 0.1 && perSecond <= 100) || !Number.isInteger(perBatch) || perBatch < 1 || perBatch > 1000) {
      throw new HTTPException(400, { message: textsFor(c).st.throttleInvalid });
    }
    db.prepare("UPDATE sending SET per_second = ?, per_batch = ? WHERE id = 1").run(perSecond, perBatch);
    app.audit(editor, "sending.throttle", undefined, `${perSecond}/s ${perBatch}`);
    return c.redirect("/admin/sending?done=throttle", 303);
  });

  // The test that opens the gate: one mail to the signed-in editor through
  // the saved configuration. Its success stores the configuration's
  // fingerprint; a failure stores the provider's words (the library has
  // taken any secret out of them). Audited ok/failed, never the text.
  // In the page's language: the editor asked for it there.
  routes.post("/admin/sending/test", async (c) => {
    const editor = await requireEditor(c);
    const { st } = textsFor(c);
    const s = sendingRow();
    if (s.transport === "") return c.redirect("/admin/sending", 303);
    limits.testMail.enforce(c, editor.id);
    const fingerprint = await fingerprintOf(s);
    const own = settings();
    const mail = {
      to: editor.email,
      subject: `[Test] ${site.name}`,
      text: `${st.tested}\n\n${s.transport === "platform" ? st.providerNames.platform : `${st.providerNames[s.transport]} ${s.transport === "smtp" ? `${s.smtp_host}:${s.smtp_port}` : s.ses_region}`}\n`,
    };
    let error: string | null = null;
    try {
      if (s.transport === "platform") {
        // The platform's own bulk lane: it refuses unless it takes bulk mail for this sender.
        const [r] = await app.sendEmailBatch([{ ...mail, idempotencyKey: `news-test-${randomToken(12)}`, fromName: own.from_name || undefined }]);
        if (r && !r.accepted) error = `${r.status}`;
      } else {
        const r = await mailerOf(s)!.send({ ...mail, replyTo: own.reply_to || undefined });
        if (r.status === "refused") error = r.reply;
      }
    } catch (err) {
      error = err instanceof MailServerNotConfirmedError ? st.reasons.unconfirmed(`${err.server.host}:${err.server.port}`, err.server.username) : (err as Error).message || String(err);
    }
    if (error === null) {
      db.prepare(`UPDATE sending SET tested_fingerprint = ?, tested_at = ${NOW}, tested_to = ?, test_error = NULL, test_error_at = NULL WHERE id = 1`).run(fingerprint, editor.email);
    } else {
      db.prepare(`UPDATE sending SET tested_fingerprint = NULL, test_error = ?, test_error_at = ${NOW} WHERE id = 1`).run(error.slice(0, 1000));
    }
    app.audit(editor, "sending.test", undefined, `${s.transport} ${error === null ? "ok" : "failed"}`);
    return c.redirect(`/admin/sending?done=${error === null ? "tested" : "test-failed"}`, 303);
  });

  // ------------------------------------------------------------ agents (/mcp, superadmins only)

  addNewsTools(app, {
    settings,
    sendingRow,
    readiness,
    secretsOf: (s) => mailerOf(s)?.secrets() ?? [],
    sync: syncQuietly,
    campaignById,
    countsOf,
    recipientIds,
    recipientCount,
    audienceOf,
    setCampaignLang,
    createCampaign,
    saveCampaign,
    sendChecks,
    startCampaign,
    resumeCampaign,
    deleteDraft,
    sendTest,
    testMailLimit: (c, by) => limits.testMail.enforce(c, actorKey(by)),
    // The footer in the campaign's language, for everyone the default's.
    previewOf: (campaign) => withFooter(renderDocument(checkDocument(JSON.parse(campaign.document))), footerOf(langOf(campaign.lang), `${base}/u/preview-not-a-subscriber`)),
    searchSubscribers,
    subscriberById,
    importSubscribers,
    unsubscribeSubscriber,
    eraseSubscriber,
  });

  // A campaign that was sending when the instance stopped goes on now, and a
  // scheduled job looks again every 5 minutes: a machine stopped mid-send
  // and woken by the platform's tick (not a request that boots it) picks the
  // send up there too. The job only starts the loop and returns; the loop
  // itself (throttled, at most once per recipient) is not a job's run, so it
  // has no job timeout. A loop already going is left alone (sendQueued).
  const sendingWaits = () => db.prepare("SELECT 1 FROM campaigns WHERE status = 'sending' AND error IS NULL").get() !== undefined;
  if (sendingWaits()) void sendQueued();
  app.cron({
    name: "resume-sending",
    title: { fi: "Keskeytyneen lähetyksen jatkaminen", en: "Resume an interrupted send", sv: "Fortsätt ett avbrutet utskick" },
    schedule: { every: "5m" },
    handler: () => {
      if (sendingWaits()) void sendQueued();
    },
  });

  app.onClose(() => {
    closed = true;
  });
  return { sendQueued, syncMailEvents };
}

/**
 * The CSP of the editor's framed document: the library's, plus emotion's
 * nonce-tagged <style> tags, style attributes and https images, framed by
 * this origin only. Sandboxed with scripts only (an opaque origin, no forms,
 * popups or top navigation), no form may post anywhere and no frame load:
 * the campaign's own HTML is shown in it.
 */
export function editorCsp(nonce: string): string {
  return [
    "sandbox allow-scripts",
    "default-src 'self'",
    "script-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    // <style> elements only with the nonce, but style attributes are let in:
    // the editor's canvas shows the mail's own HTML (Markdown and Html blocks,
    // full of style="..."), set with innerHTML. CSS only; scripts stay 'self'.
    `style-src-elem 'self' 'nonce-${nonce}'`,
    "style-src-attr 'unsafe-inline'",
    "img-src 'self' https: data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "frame-ancestors 'self'",
  ].join("; ");
}
