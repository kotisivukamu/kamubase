import { escapeHtml as e, type Html, html, LANG_LOCALES, LANG_NAMES, type SiteLang, type Site, type Ui } from "@kamubase/core";
import type { SendingTexts } from "./sendingtext.ts";
import type { AdminTexts, PublicTexts } from "./text.ts";

// The `main` of each page. Editors' pages go into the admin shell
// (app.renderAppPage) on the design system's blueprints: lists are tabs,
// a toolbar and a table; a detail is a narrow stack of cards; settings are
// cards that save on their own. Public pages go into the site's page shell
// (app.renderPage). Forms post plainly; the few scripts are same-origin.

export interface SubscriberRow {
  id: number;
  email: string;
  status: SubscriberStatus;
  source: "form" | "import" | "admin";
  created_at: string;
  confirmed_at: string | null;
  delivery_event: string | null;
  /** The page's language when they subscribed; null: the default (imports, older rows). */
  lang: string | null;
}
export type SubscriberStatus = "pending" | "subscribed" | "unsubscribed" | "bounced" | "complained";
export const SUBSCRIBER_STATUSES: SubscriberStatus[] = ["subscribed", "pending", "unsubscribed", "bounced", "complained"];

export interface SubscriberDetail extends SubscriberRow {
  signup_page: string | null;
  signup_ip: string | null;
  confirm_ip: string | null;
  added_by: string | null;
  delivery_event_at: string | null;
  updated_at: string;
  received: number;
}

export type CampaignStatus = "draft" | "sending" | "sent";
export interface CampaignRow {
  id: number;
  subject: string;
  status: CampaignStatus;
  error: string | null;
  updated_at: string;
  started_at: string | null;
  sent_at: string | null;
  /** Who gets it: null every subscriber, else the subscribers of this language (README, "Languages"). */
  lang: string | null;
}

export interface SendCounts {
  queued: number;
  sent: number;
  skipped: number;
  suppressed: number;
  /** Handed to the server when the connection broke: may have arrived, never sent again. */
  uncertain: number;
  /** The server refused the recipient for good. */
  failed: number;
  total: number;
}

export interface Settings {
  from_name: string;
  reply_to: string;
  footer_identity: string;
  confirm_subject: string;
  confirm_text: string;
}

const TONE: Record<SubscriberStatus | CampaignStatus, "neutral" | "accent" | "success" | "warning" | "danger"> = {
  subscribed: "success",
  pending: "warning",
  unsubscribed: "neutral",
  bounced: "danger",
  complained: "danger",
  draft: "neutral",
  sending: "accent",
  sent: "success",
};

export interface Fmt {
  date(iso: string | null): string;
  dateTime(iso: string | null): string;
}

export function formatter(lang: SiteLang): Fmt {
  const locale = LANG_LOCALES[lang];
  const d = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/Helsinki" });
  const dt = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Helsinki" });
  return { date: (iso) => (iso ? d.format(new Date(iso)) : ""), dateTime: (iso) => (iso ? dt.format(new Date(iso)) : "") };
}

const time = (iso: string | null, text: string) => (iso ? html`<time datetime="${iso}">${text}</time>` : "");

// ---------------------------------------------------------------- public

/** The subscribe form as a card: on /subscribe and on the front door. */
export function subscribeCard(ui: Ui, t: PublicTexts, site: string, opts: { error?: boolean; email?: string; heading?: "h1" | "h2" } = {}): Html {
  const title = opts.heading === "h2" ? html`<h2 class="kb-card-title">${t.subscribeTitle}</h2>` : html`<h1 class="kb-card-title">${t.subscribeTitle}</h1>`;
  return html`<section class="card kb-card-plain news-subscribe">
${title}
<p class="text-muted-foreground">${t.subscribeIntro(site)}</p>
<form class="grid gap-4" method="post" action="/subscribe">
${ui.input({ label: t.email, name: "email", type: "email", autocomplete: "email", required: true, value: opts.email ?? "", error: opts.error ? t.invalidEmail : undefined })}
<input class="news-trap" type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">
${ui.button({ label: t.subscribe, type: "submit", variant: "primary", block: true })}
</form>
</section>`;
}

export function checkInboxPage(ui: Ui, t: PublicTexts, back: string | null): Html {
  return ui.result({ tone: "accent", icon: "mail", title: t.checkTitle, text: t.checkText, actions: back ? ui.button({ label: t.back, href: back }) : undefined });
}

/** One question, one button that POSTs back to the same address. A GET never changes anything. */
export function questionPage(ui: Ui, title: string, text: string, button: string, action: string): Html {
  return html`<section class="card kb-card-plain news-question">
<h1 class="kb-card-title">${title}</h1>
<p>${text}</p>
<form class="grid gap-4" method="post">
<input type="hidden" name="action" value="${action}">
${ui.button({ label: button, type: "submit", variant: "primary", attrs: { name: "confirm", value: "1" } })}
</form>
</section>`;
}

export function donePage(ui: Ui, title: string, text: string, again?: { button: string; action: string }): Html {
  const form = again
    ? html`<form class="grid gap-4" method="post"><input type="hidden" name="action" value="${again.action}">${ui.button({ label: again.button, type: "submit", variant: "secondary" })}</form>`
    : undefined;
  return ui.result({ tone: "success", title, text, actions: form });
}

/** The front door of a newsletter: the site, the subscribe form, the editors' sign-in and a quiet link to the control panel. */
export function frontPage(ui: Ui, t: PublicTexts, site: Site, staff: { title: string; text: string; button: string; panel: string }): Html {
  const intro = site.intro
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => html`<p>${p}</p>`);
  return html`<header class="kb-hero"><h1>${site.name}</h1>${intro.length ? html`<div class="kb-intro">${intro}</div>` : ""}</header>
${subscribeCard(ui, t, site.name, { heading: "h2" })}
<section class="card kb-card-plain kb-door-staff"><h2 class="kb-card-title">${staff.title}</h2><p class="text-muted-foreground">${staff.text}</p>${ui.button({ label: staff.button, href: "/sign-in?next=%2Fadmin", icon: "lock", block: true })}</section>
<p class="kb-door-other">${ui.button({ label: staff.panel, href: "/_/", variant: "ghost", size: "sm", icon: "key" })}</p>`;
}

/** The form a customer pastes into their own site. Plain HTML: no script, works under any CSP that allows the form's target. */
export function formSnippet(base: string, t: PublicTexts): string {
  return `<form action="${base}/subscribe" method="post">
  <label>${t.email} <input type="email" name="email" autocomplete="email" required></label>
  <input type="text" name="website" tabindex="-1" autocomplete="off" aria-hidden="true" hidden>
  <button type="submit">${t.subscribe}</button>
</form>`;
}

// ---------------------------------------------------------------- editors: campaigns

export function campaignsList(
  ui: Ui,
  t: AdminTexts,
  fmt: Fmt,
  v: { rows: (CampaignRow & SendCounts)[]; counts: Record<CampaignStatus | "all", number>; status: CampaignStatus | "all" },
): Html {
  const tabs = ui.tabs(
    (["all", "draft", "sending", "sent"] as const).map((s) => ({
      label: s === "all" ? t.all : t.campaignStatus[s],
      href: s === "all" ? "/admin/campaigns" : `/admin/campaigns?status=${s}`,
      current: v.status === s,
      count: v.counts[s],
    })),
    t.tabsLabel,
    { target: "campaigns" },
  );
  const empty = t.campaignsEmpty[v.status];
  const table = ui.table({
    caption: t.campaigns,
    columns: [{ label: t.subject, primary: true }, { label: t.status }, { label: t.recipients, numeric: true }, { label: t.updated }],
    rows: v.rows.map((r) => [
      html`<a class="news-row-link" href="/admin/campaigns/${r.id}">${r.subject || t.noSubject}</a>`,
      ui.badge(t.campaignStatus[r.status], TONE[r.status], { dot: r.status === "sending" }),
      r.status === "draft" ? html`<span class="text-muted-foreground">${t.none}</span>` : t.sentOf(r.sent, r.total),
      time(r.updated_at, fmt.date(r.updated_at)),
    ]),
    empty: ui.empty({
      icon: "mail",
      title: empty.title,
      text: empty.text,
      actions: v.status === "all" ? newCampaignButton(ui, t) : undefined,
    }),
  });
  // The tabs swap the list in place (region "campaigns"); a plain link without JavaScript.
  return ui.region("campaigns", html`${tabs}${table}`);
}

export function newCampaignButton(ui: Ui, t: AdminTexts, variant: "primary" | "secondary" = "primary"): Html {
  return html`<form method="post" action="/admin/campaigns" class="news-inline-form">${ui.button({ label: t.newCampaign, type: "submit", variant, icon: "plus" })}</form>`;
}

export function draftMain(
  ui: Ui,
  t: AdminTexts,
  st: SendingTexts,
  v: {
    id: number;
    subject: string;
    recipients: number;
    footerMissing: boolean;
    sendingReady: boolean;
    flash: Html | "";
    bridge: string;
    /** The campaign's audience and the site's languages (the choice shows with more than one). */
    lang: string | null;
    langs: readonly SiteLang[];
  },
): Html {
  const check = (ok: boolean, label: string, fix?: Html) =>
    html`<li class="${ok ? "news-check news-check-ok" : "news-check"}">${ui.icon(ok ? "check-circle" : "alert")}<span>${label}</span><span class="sr-only"> (${ok ? t.checkOk : t.checkMissing})</span>${fix ?? ""}</li>`;
  const canSend = !v.footerMissing && v.sendingReady && v.subject !== "" && v.recipients > 0;
  const send = ui.card({
    title: t.sendTitle,
    description: t.sendDescription,
    form: { method: "post", action: `/admin/campaigns/${v.id}/send`, "data-kb-confirm": t.sendConfirm(v.recipients), "data-kb-confirm-label": t.sendButton(v.recipients) },
    body: html`<ul class="news-checks">
${check(!v.footerMissing, t.checkFooter, v.footerMissing ? ui.button({ label: t.openSettings, href: "/admin/settings", size: "sm", variant: "ghost" }) : undefined)}
${check(v.sendingReady, st.checkSending, v.sendingReady ? undefined : ui.button({ label: st.openSending, href: "/admin/sending", size: "sm", variant: "ghost" }))}
${check(v.subject !== "", t.checkSubject)}
${check(v.recipients > 0, t.checkRecipients(v.recipients))}
</ul>
${v.footerMissing ? ui.alert({ tone: "warning", text: t.needsFooter }) : ""}${v.sendingReady ? "" : ui.alert({ tone: "warning", text: st.needsSending })}${v.subject === "" ? ui.alert({ tone: "warning", text: t.needsSubject }) : ""}${v.recipients === 0 ? ui.alert({ tone: "neutral", text: t.noRecipients }) : ""}
${ui.checkbox({ label: t.sendCheck, name: "checked", value: "1", attrs: { required: true } })}`,
    footer: { actions: ui.button({ label: t.sendButton(v.recipients), type: "submit", variant: "primary", icon: "mail", disabled: !canSend }) },
  });
  // A plain form of its own (the send card is a form too): saving it reloads the page with the new count.
  const audience =
    v.langs.length > 1
      ? ui.card({
          title: t.audienceTitle,
          description: t.audienceDescription,
          form: { method: "post", action: `/admin/campaigns/${v.id}/lang` },
          body: ui.select({
            label: t.audienceLabel,
            name: "lang",
            value: v.lang ?? "",
            options: [{ value: "", label: t.audienceEveryone }, ...v.langs.map((l) => ({ value: l, label: LANG_NAMES[l] }))],
          }),
          footer: { actions: ui.button({ label: t.save, type: "submit", size: "sm" }) },
        })
      : "";
  return html`${v.flash}<p class="text-sm text-muted-foreground news-editor-help">${t.editorHelp}</p>
<iframe class="news-editor-frame" src="/admin/campaigns/${v.id}/editor#bridge=${v.bridge}" title="${t.editorTitle}" sandbox="allow-scripts" allow="clipboard-write" data-bridge="${v.bridge}" data-api="/admin/api/campaigns/${v.id}" data-test="/admin/api/campaigns/${v.id}/test"></iframe>
${audience}${send}`;
}

export function draftActions(ui: Ui, t: AdminTexts, id: number): Html {
  return html`${ui.button({ label: t.preview, icon: "eye", href: `/admin/campaigns/${id}/preview`, attrs: { target: "_blank", rel: "noopener" } })}<form method="post" action="/admin/campaigns/${id}/test" class="news-inline-form">${ui.button({ label: t.sendTest, type: "submit", icon: "mail" })}</form>${ui.menu({
    label: t.deleteDraft,
    iconOnly: true,
    icon: "more",
    items: [
      {
        label: t.deleteDraft,
        icon: "trash",
        danger: true,
        attrs: { "data-kb-confirm": t.deleteConfirm, "data-kb-confirm-danger": "", form: `news-delete-${id}`, type: "submit" },
      },
    ],
  })}<form id="news-delete-${id}" method="post" action="/admin/campaigns/${id}/delete" hidden></form>`;
}

export function campaignProgress(ui: Ui, t: AdminTexts, st: SendingTexts, fmt: Fmt, c: CampaignRow, counts: SendCounts, flash: Html | ""): Html {
  const audience = c.lang ? html`<p class="text-sm text-muted-foreground">${t.audienceOf(LANG_NAMES[c.lang as SiteLang] ?? c.lang)}</p>` : "";
  const done = counts.sent + counts.skipped + counts.suppressed + counts.uncertain + counts.failed;
  const state =
    c.status === "sent"
      ? ui.alert({ tone: "success", text: t.sentAt(fmt.dateTime(c.sent_at)) })
      : c.error
        ? ui.alert({
            tone: "danger",
            text: t.stopped(c.error),
            actions: html`<form method="post" action="/admin/campaigns/${c.id}/resume">${ui.button({ label: t.resume, type: "submit", variant: "primary", size: "sm" })}</form>`,
          })
        : html`<div data-news-refresh="3">${ui.alert({ tone: "accent", icon: "clock", text: t.sendingNow })}</div>`;
  return html`${flash}${state}
${ui.card({
  body: html`${audience}${ui.progress({ value: done, max: counts.total, label: t.progressLabel, text: t.sentOf(done, counts.total) })}
${ui.stats([
  { label: t.recipients, value: String(counts.total) },
  { label: t.statSent, value: String(counts.sent) },
  { label: t.statQueued, value: String(counts.queued) },
  { label: t.statNotSent, value: String(counts.skipped + counts.suppressed) },
  ...(counts.uncertain ? [{ label: st.statUncertain, value: String(counts.uncertain) }] : []),
  ...(counts.failed ? [{ label: st.statFailed, value: String(counts.failed) }] : []),
])}
${counts.skipped + counts.suppressed > 0 ? html`<p class="text-sm text-muted-foreground news-not-sent">${t.notSentDetail(counts.skipped, counts.suppressed)} ${counts.suppressed > 0 ? t.deliveryHelp : ""}</p>` : ""}
${counts.uncertain > 0 ? html`<p class="text-sm text-muted-foreground news-not-sent">${st.uncertainHelp}</p>` : ""}${counts.failed > 0 ? html`<p class="text-sm text-muted-foreground news-not-sent">${st.failedHelp}</p>` : ""}`,
})}
${ui.card({ title: t.message, flush: true, body: html`<iframe class="news-preview" src="/admin/campaigns/${c.id}/preview" title="${t.preview}" sandbox></iframe>` })}`;
}

/**
 * The editor's own document, framed by the campaign page. A bare page, not
 * the library's shell: the editor (MUI) lays itself out over the whole
 * viewport with fixed drawers, and its CSP (editorCsp) is looser than the
 * shell's, so it lives alone in the frame.
 */
export function editorDocument(t: AdminTexts, v: { id: number; lang: string; nonce: string; editorEmail: string; parent: string }): string {
  return `<!doctype html>
<html lang="${e(v.lang)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${e(t.editorTitle)}</title>
<link rel="stylesheet" href="/_news/news.css">
<script src="/_news/editor.js" defer></script>
</head>
<body class="news-editor-body">
<p id="news-editor-status" class="news-editor-status" role="status" aria-live="polite" hidden></p>
<div id="news-editor" data-campaign="${v.id}" data-parent="${e(v.parent)}"
 data-locale="${e(v.lang)}" data-nonce="${e(v.nonce)}"
 data-saved="${e(t.saved)}" data-failed="${e(t.failed)}" data-test-sent="${e(t.testSent(v.editorEmail))}"></div>
</body>
</html>
`;
}

// ---------------------------------------------------------------- editors: subscribers

export function subscribersList(
  ui: Ui,
  t: AdminTexts,
  fmt: Fmt,
  v: {
    rows: SubscriberRow[];
    counts: Record<SubscriberStatus | "all", number>;
    status: SubscriberStatus | "all";
    q: string;
    page: number;
    pages: number;
    total: number;
    perPage: number;
    href(p: { status?: SubscriberStatus | "all"; page?: number; q?: string }): string;
  },
): Html {
  const tabs = ui.tabs(
    (["all", ...SUBSCRIBER_STATUSES] as const).map((s) => ({
      label: s === "all" ? t.all : t.subscriberStatus[s],
      href: v.href({ status: s, page: 1 }),
      current: v.status === s,
      count: v.counts[s],
    })),
    t.tabsLabel,
    { target: "subscribers" },
  );
  const toolbar = ui.toolbar({
    action: "/admin/subscribers",
    hidden: v.status === "all" ? {} : { status: v.status },
    search: { name: "q", value: v.q, placeholder: t.search, label: t.search },
    target: "subscribers",
  });
  const empty = v.q ? t.noMatch(v.q) : t.subscribersEmpty[v.status];
  const table = ui.table({
    caption: t.subscribers,
    columns: [{ label: t.email, primary: true }, { label: t.status }, { label: t.source }, { label: t.added }],
    rows: v.rows.map((r) => [
      html`<a class="news-row-link" href="/admin/subscribers/${r.id}">${r.email}</a>`,
      html`${ui.badge(t.subscriberStatus[r.status], TONE[r.status])}${r.delivery_event?.startsWith("bounce:") && r.status === "subscribed" ? html` ${ui.badge(t.softBounce, "warning")}` : ""}`,
      t.sourceNames[r.source],
      time(r.created_at, fmt.date(r.created_at)),
    ]),
    empty: ui.empty({
      icon: v.q ? "search" : "users",
      title: empty.title,
      text: empty.text,
      actions: v.q ? ui.button({ label: t.clearSearch, href: v.href({ q: "", page: 1 }), target: "subscribers" }) : undefined,
    }),
  });
  const pagination =
    v.total > v.perPage ? ui.pagination({ page: v.page, pages: v.pages, total: v.total, perPage: v.perPage, href: (n) => v.href({ page: n }), target: "subscribers" }) : "";
  // Tabs, search and pages swap the list in place (the page's region "subscribers"); plain links and a GET form without JavaScript.
  return html`${tabs}${toolbar}${table}${pagination}`;
}

export function importDialog(ui: Ui, t: AdminTexts): Html {
  return ui.dialog({
    id: "news-import",
    title: t.importTitle,
    body: html`<form id="news-import-form" class="grid gap-4" method="post" action="/admin/subscribers/import" enctype="multipart/form-data">
<p class="text-sm text-muted-foreground">${t.importHelp}</p>
${ui.textarea({ label: t.importAddresses, name: "addresses", rows: 6, attrs: { spellcheck: "false" } })}
<div class="field"><label for="news-import-file">${t.importFile}</label><input class="input" id="news-import-file" type="file" name="file" accept=".csv,.txt,text/csv,text/plain"></div>
</form>`,
    footer: html`${ui.button({ label: ui.texts.cancel, attrs: { "data-kb-close": "" } })}${ui.button({ label: t.importSubmit, type: "submit", variant: "primary", attrs: { form: "news-import-form" } })}`,
  });
}

export function subscriberMain(ui: Ui, t: AdminTexts, fmt: Fmt, s: SubscriberDetail, v: { flash: Html | ""; language: string | null }): Html {
  const none = html`<span class="text-muted-foreground">${t.none}</span>`;
  const val = (x: string | null) => (x ? x : none);
  const active = s.status === "subscribed" || s.status === "pending";
  const subscription = ui.card({
    title: t.subscriptionTitle,
    actions: active
      ? html`<form method="post" action="/admin/subscribers/${s.id}/unsubscribe" data-kb-confirm="${t.unsubscribeConfirm}">${ui.button({ label: t.unsubscribe, type: "submit", size: "sm" })}</form>`
      : undefined,
    body: ui.dl([
      [t.status, ui.badge(t.subscriberStatus[s.status], TONE[s.status])],
      [t.source, t.sourceNames[s.source]],
      ...(v.language ? [[t.language, v.language] as [string, string]] : []),
      [t.added, time(s.created_at, fmt.dateTime(s.created_at))],
      [t.confirmedAt, s.confirmed_at ? time(s.confirmed_at, fmt.dateTime(s.confirmed_at)) : html`<span class="text-muted-foreground">${t.notConfirmed}</span>`],
    ]),
  });
  const consent = ui.card({
    title: t.consentTitle,
    description: t.consentDescription,
    body: ui.dl([
      [t.signupPage, s.signup_page ? html`<span class="font-mono news-break">${s.signup_page}</span>` : none],
      [t.signupIp, s.signup_ip ? html`<span class="font-mono">${s.signup_ip}</span>` : none],
      [t.confirmIp, s.confirm_ip ? html`<span class="font-mono">${s.confirm_ip}</span>` : none],
      [t.addedBy, val(s.added_by)],
    ]),
  });
  const delivery = ui.card({
    title: t.deliveryTitle,
    body: ui.dl([
      [t.received, String(s.received)],
      [
        t.lastEvent,
        s.delivery_event ? html`${t.deliveryEvents[s.delivery_event] ?? s.delivery_event} <span class="text-muted-foreground">${time(s.delivery_event_at, fmt.dateTime(s.delivery_event_at))}</span>` : none,
      ],
    ]),
  });
  const erase = ui.card({
    tone: "danger",
    title: t.eraseTitle,
    description: t.eraseText,
    form: { method: "post", action: `/admin/subscribers/${s.id}/erase`, "data-kb-confirm": t.eraseConfirm, "data-kb-confirm-danger": "", "data-kb-confirm-label": t.eraseButton },
    footer: { actions: ui.button({ label: t.eraseButton, type: "submit", variant: "danger", icon: "trash" }) },
  });
  return html`${v.flash}<div class="kb-settings">${subscription}${consent}${delivery}${erase}</div>`;
}

// ---------------------------------------------------------------- editors: settings

export function settingsMain(
  ui: Ui,
  t: AdminTexts,
  s: Settings,
  v: { site: string; flash: Html | ""; error?: string; snippet: string; origins: string[] },
): Html {
  const save = ui.button({ label: t.save, type: "submit", variant: "primary", size: "sm" });
  const card = (title: string, description: string, body: Html) =>
    ui.card({ title, description, form: { method: "post", action: "/admin/settings" }, body: html`<div class="kb-form-grid">${body}</div>`, footer: { actions: save } });
  return html`${v.flash}${v.error ? ui.alert({ tone: "danger", text: v.error }) : ""}
<div class="kb-settings">
${card(
  t.senderTitle,
  t.senderDescription,
  html`${ui.input({ label: t.fromName, name: "from_name", value: s.from_name, hint: t.fromNameHelp(v.site), optional: true, attrs: { maxlength: 100 }, })}
${ui.input({ label: t.replyTo, name: "reply_to", type: "email", value: s.reply_to, hint: t.replyToHelp, optional: true, error: v.error ? v.error : undefined, })}`,
)}
${card(
  t.footerTitle,
  t.footerDescription,
  ui.textarea({ label: t.footerIdentity, name: "footer_identity", value: s.footer_identity, rows: 3, required: true, hint: t.footerIdentityHelp, full: true, attrs: { maxlength: 500 }, }),
)}
${card(
  t.confirmTitle,
  t.confirmDescription,
  html`${ui.input({ label: t.confirmSubject, name: "confirm_subject", value: s.confirm_subject, optional: true, full: true, attrs: { maxlength: 200 }, })}
${ui.textarea({ label: t.confirmText, name: "confirm_text", value: s.confirm_text, rows: 4, optional: true, hint: t.confirmHelp, full: true, attrs: { maxlength: 2000 }, })}`,
)}
${ui.card({
  title: t.formTitle,
  description: t.formText(v.origins),
  attrs: { id: "form" },
  body: ui.code(v.snippet, { label: "HTML" }),
  footer: { actions: ui.button({ label: t.formPage, href: "/subscribe", icon: "external", size: "sm", variant: "ghost", attrs: { target: "_blank", rel: "noopener" } }) },
})}
</div>`;
}

