import { type App, type Context, type Html, html, LANG_LOCALES, type SiteLang, type User } from "@kamubase/core";
import { languageRule, type Outcome, systemPrompt } from "./engine.ts";
import { DEFAULT_LLM_MODEL } from "./model.ts";
import type { Service } from "./service.ts";
import { assistantTexts } from "./text.ts";

// The admin area's views for the people who look after the assistant (the
// `assistant` role): how it is doing, what it could not answer, what
// visitors asked, the messages they left, and the code for the site with a
// preview. They read; what the assistant knows is changed by a superadmin's
// agent through the tools (tools.ts), not here.

const PER_PAGE = 25;

const dateTime = (lang: SiteLang) => new Intl.DateTimeFormat(LANG_LOCALES[lang], { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** A calendar day (YYYY-MM-DD) in the same style, without the time. */
const day = (lang: SiteLang, iso: string) => new Intl.DateTimeFormat(LANG_LOCALES[lang], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
/** A language's name in the page's language ("suomi" on a Finnish page). */
const languageName = (lang: SiteLang, code: string) => new Intl.DisplayNames(LANG_LOCALES[lang], { type: "language" }).of(code) ?? code;
const outcomeTone = (o: Outcome): "success" | "warning" | "neutral" => (o === "answered" ? "success" : o === "unanswered" || o === "fallback" ? "warning" : "neutral");

/** An amount in euros, in the page's locale. */
const moneyIn = (lang: SiteLang) => (n: number) => new Intl.NumberFormat(LANG_LOCALES[lang], { style: "currency", currency: "EUR" }).format(n);

export function addAdminPages(app: App, service: Service, deps: { requireManager: (c: Context) => Promise<User>; snippet: string }): void {
  const { db, ui, routes } = app;
  const { store } = service;
  const { requireManager } = deps;
  const all = <T>(sql: string, ...args: (string | number)[]) => db.prepare(sql).all(...args) as unknown as T[];
  const count = (sql: string, ...args: (string | number)[]) => (db.prepare(sql).get(...args) as { n: number }).n;
  const paging = (c: Context, total: number) => {
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const page = Math.min(Math.max(1, Number(c.req.query("page")) || 1), pages);
    return { page, pages, offset: (page - 1) * PER_PAGE };
  };
  const time = (lang: SiteLang, iso: string) => html`<time datetime="${iso}">${dateTime(lang).format(new Date(iso))}</time>`;
  const postButton = (action: string, label: string) => ui.form({ action, body: ui.button({ label, size: "sm", variant: "secondary", type: "submit" }) });

  routes.get("/admin/assistant", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).overview;
    const live = store.live();
    const draft = store.draft();
    const stats = service.stats(30);
    const pages = store.pages();
    const failed = pages.filter((p) => p.status === "failed").length;
    const mode = service.modelFor(live.config).mode;
    const month = stats.month;
    const money = moneyIn(lang);
    const alerts = [
      mode === "none" ? ui.alert({ tone: "warning", text: t.modelNone }) : mode === "preview" ? ui.alert({ text: t.modelPreview }) : "",
      month.limit_reached ? ui.alert({ tone: "warning", text: t.limitReached }) : "",
      failed > 0 ? ui.alert({ tone: "warning", text: t.pagesFailed(failed) }) : "",
    ];
    const status = ui.dl([
      [t.live, live.published_at ? t.version(live.id, dateTime(lang).format(new Date(live.published_at))) : t.unpublished(live.id)],
      [t.draftLabel, draft ? t.draft(draft.id) : t.noDraft],
      [t.contentLabel, t.content(store.documents(live.id).length, pages.length)],
      [t.model, mode === "provider" ? live.config.model || app.secrets.find("ASSISTANT_LLM_MODEL") || app.env.ASSISTANT_LLM_MODEL || DEFAULT_LLM_MODEL : mode === "preview" ? t.modelPreviewName : t.modelMissing],
    ]);
    const figures = ui.stats([
      { label: t.conversations, value: String(stats.conversations) },
      { label: t.answered, value: String(stats.outcomes.answered ?? 0), tone: "success" },
      // The period's count, and what is still open whenever it was asked.
      { label: t.unanswered, value: String(stats.outcomes.unanswered ?? 0), delta: t.openNow(stats.unanswered_open), tone: stats.unanswered_open > 0 ? "danger" : "neutral" },
      { label: t.contacts, value: String(stats.contacts) },
      { label: t.clicks, value: String(stats.clicks.reduce((a, b) => a + b.n, 0)) },
      { label: t.speed, value: stats.first_text_ms_median === null ? t.notYet : t.speedValue(stats.first_text_ms_median) },
    ]);
    const thisMonth = ui.dl([
      [t.answers, t.monthAnswers(month.answers, month.answers_limit)],
      [t.cost, month.budget > 0 ? `${money(month.cost)} / ${money(month.budget)}` : money(month.cost)],
    ]);
    const main = html`<div class="kb-settings">
${alerts}
${ui.card({ title: t.status, body: status })}
${ui.card({ title: t.last30, body: html`<div class="ka-admin-stats">${figures}</div>` })}
${ui.card({ title: t.month, body: thisMonth })}
${ui.card({ title: t.agentTitle, description: t.agentText })}
</div>`;
    return app.renderAppPage(c, { title: assistantTexts(lang).places.overview.title, description: t.description, main, styles: ["/assistant-admin.css"] });
  });

  // ---------- Unanswered questions ----------

  routes.get("/admin/assistant/unanswered", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).unanswered;
    const showAll = c.req.query("show") === "all";
    const counts = db.prepare("SELECT count(*) AS total, count(*) FILTER (WHERE resolved_at IS NULL) AS open FROM assistant_unanswered").get() as { total: number; open: number };
    const where = showAll ? "" : "WHERE resolved_at IS NULL";
    const total = count(`SELECT count(*) AS n FROM assistant_unanswered ${where}`);
    const { page, pages, offset } = paging(c, total);
    const rows = all<{ id: number; question: string; created_at: string; resolved_at: string | null; conversation: string }>(
      `SELECT u.id, u.question, u.created_at, u.resolved_at, m.conversation_id AS conversation FROM assistant_unanswered u JOIN assistant_messages m ON m.id = u.message_id ${where.replace("resolved_at", "u.resolved_at")} ORDER BY u.id DESC LIMIT ? OFFSET ?`,
      PER_PAGE,
      offset,
    );
    const href = (n: number) => `/admin/assistant/unanswered?${new URLSearchParams({ ...(showAll ? { show: "all" } : {}), ...(n > 1 ? { page: String(n) } : {}) })}`;
    const tabs = ui.tabs(
      [
        { label: t.openOnly, href: "/admin/assistant/unanswered", current: !showAll, count: counts.open },
        { label: t.all, href: "/admin/assistant/unanswered?show=all", current: showAll, count: counts.total },
      ],
      assistantTexts(lang).places.unanswered.title,
    );
    const table = ui.table({
      caption: assistantTexts(lang).places.unanswered.title,
      columns: [{ label: t.question, primary: true }, { label: t.asked }, { label: "", actions: true }],
      rows: rows.map((r) => [
        html`<a href="/admin/assistant/conversations/${r.conversation}">${r.question}</a>`,
        time(lang, r.created_at),
        r.resolved_at ? ui.badge(t.resolved, "success") : postButton(`/admin/assistant/unanswered/${r.id}/resolve`, t.resolve),
      ]),
      empty: ui.empty({ icon: "check-circle", title: t.empty.title, text: t.empty.text }),
    });
    const pagination = total > PER_PAGE ? ui.pagination({ page, pages, total, perPage: PER_PAGE, href }) : "";
    return app.renderAppPage(c, { title: assistantTexts(lang).places.unanswered.title, description: t.description, main: html`${tabs}${table}${pagination}` });
  });

  routes.post("/admin/assistant/unanswered/:id{[0-9]+}/resolve", async (c) => {
    const user = await requireManager(c);
    const id = Number(c.req.param("id"));
    if (service.resolveUnanswered(id)) app.audit(user, "assistant.unanswered_resolve", String(id));
    return c.redirect("/admin/assistant/unanswered", 303);
  });

  // ---------- Conversations ----------

  routes.get("/admin/assistant/conversations", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).conversations;
    const total = count("SELECT count(*) AS n FROM assistant_conversations WHERE preview = 0");
    const { page, pages, offset } = paging(c, total);
    const rows = all<{ id: string; page: string; lang: string; created_at: string; messages: number; first: string | null }>(
      `SELECT c.id, c.page, c.lang, c.created_at,
              (SELECT count(*) FROM assistant_messages m WHERE m.conversation_id = c.id) AS messages,
              (SELECT body FROM assistant_messages m WHERE m.conversation_id = c.id AND m.role = 'visitor' ORDER BY m.id LIMIT 1) AS first
         FROM assistant_conversations c WHERE c.preview = 0 ORDER BY c.last_at DESC LIMIT ? OFFSET ?`,
      PER_PAGE,
      offset,
    );
    const table = ui.table({
      caption: assistantTexts(lang).places.conversations.title,
      columns: [{ label: t.firstQuestion, primary: true }, { label: t.page }, { label: t.language }, { label: t.messages, numeric: true }, { label: t.started }, { label: "", actions: true }],
      rows: rows.map((r) => [
        (r.first ?? "").length > 120 ? `${(r.first ?? "").slice(0, 120)}…` : (r.first ?? ""),
        html`<span class="font-mono">${r.page}</span>`,
        languageName(lang, r.lang),
        String(r.messages),
        time(lang, r.created_at),
        ui.button({ label: t.open, size: "sm", variant: "ghost", iconEnd: "chevron-right", href: `/admin/assistant/conversations/${r.id}` }),
      ]),
      empty: ui.empty({ icon: "message", title: t.empty.title, text: t.empty.text }),
    });
    const pagination = total > PER_PAGE ? ui.pagination({ page, pages, total, perPage: PER_PAGE, href: (n) => `/admin/assistant/conversations${n > 1 ? `?page=${n}` : ""}` }) : "";
    return app.renderAppPage(c, { title: assistantTexts(lang).places.conversations.title, description: t.description, main: html`${table}${pagination}` });
  });

  routes.get("/admin/assistant/conversations/:id", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).conversations;
    const title = t.title;
    const conversation = db.prepare("SELECT id, page, lang, created_at FROM assistant_conversations WHERE id = ?").get(c.req.param("id")) as { id: string; page: string; lang: string; created_at: string } | undefined;
    if (!conversation) return app.renderAppPage(c, { title, status: 404, main: ui.empty({ icon: "message", title: t.notFound }) });
    const notes = assistantTexts(lang).answerNotes;
    const messages = all<{ role: "visitor" | "assistant"; body: string; outcome: Outcome | null; sources: string; searches: string; feedback: "good" | "bad" | null; review: "ok" | "poor" | null; review_note: string | null; created_at: string }>(
      "SELECT role, body, outcome, sources, searches, feedback, review, review_note, created_at FROM assistant_messages WHERE conversation_id = ? ORDER BY id",
      conversation.id,
    );
    // Visitors' and the model's words as plain text: escaped by the template, never markup.
    const log = messages.map((m) => {
      const sources = JSON.parse(m.sources) as { title: string; url: string }[];
      const searches = JSON.parse(m.searches) as { query: string; found: string[] }[];
      const marks = html`${m.feedback ? ui.badge(m.feedback === "good" ? notes.good : notes.bad, m.feedback === "good" ? "success" : "warning") : ""} ${m.review ? ui.badge(m.review === "ok" ? notes.ok : notes.poor, m.review === "ok" ? "success" : "danger") : ""}`;
      return ui.card({
        title: html`${m.role === "visitor" ? t.visitor : t.assistant} ${m.outcome ? ui.badge(t.outcome[m.outcome] ?? m.outcome, outcomeTone(m.outcome)) : ""} ${marks}`,
        footer: searches.length || m.review_note ? { text: html`${searches.length ? html`${notes.searches}: ${searches.map((s, i) => html`${i ? "; " : ""}"${s.query}" → ${s.found.length ? s.found.join(", ") : notes.nothing}`)}` : ""}${m.review_note ? html`${searches.length ? html`<br>` : ""}${m.review_note}` : ""}` } : undefined,
        description: time(lang, m.created_at),
        body: html`<p class="ka-admin-text">${m.body}</p>${sources.length ? html`<p class="ka-admin-sources">${t.sources}: ${sources.map((s, i) => html`${i ? ", " : ""}<a href="${s.url}" rel="noopener noreferrer">${s.title || s.url}</a>`)}</p>` : ""}`,
      });
    });
    return app.renderAppPage(c, {
      title,
      description: html`${t.page} <span class="font-mono">${conversation.page}</span>, ${languageName(lang, conversation.lang)}`,
      breadcrumbs: [{ label: t.back, href: "/admin/assistant/conversations" }, { label: dateTime(lang).format(new Date(conversation.created_at)) }],
      width: "narrow",
      main: html`<div class="kb-settings">${log}</div>`,
      styles: ["/assistant-admin.css"],
    });
  });

  // ---------- Contact requests ----------

  routes.get("/admin/assistant/contacts", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).contacts;
    const total = count("SELECT count(*) AS n FROM assistant_contacts");
    const { page, pages, offset } = paging(c, total);
    const rows = all<{ id: number; conversation_id: string | null; name: string; email: string; message: string; status: "new" | "handled"; created_at: string }>(
      "SELECT id, conversation_id, name, email, message, status, created_at FROM assistant_contacts ORDER BY status = 'new' DESC, id DESC LIMIT ? OFFSET ?",
      PER_PAGE,
      offset,
    );
    const table = ui.table({
      caption: assistantTexts(lang).places.contacts.title,
      columns: [{ label: t.from, primary: true }, { label: t.message }, { label: t.received }, { label: "", actions: true }],
      rows: rows.map((r) => [
        html`${r.name ? html`${r.name}<br>` : ""}<a class="ka-admin-link" href="mailto:${r.email}">${r.email}</a>`,
        html`<p class="ka-admin-text ka-admin-message">${r.message}</p>${r.conversation_id ? html`<p class="ka-admin-more"><a class="ka-admin-link" href="/admin/assistant/conversations/${r.conversation_id}">${t.conversation}</a></p>` : ""}`,
        time(lang, r.created_at),
        r.status === "handled" ? ui.badge(t.handled, "success") : html`${ui.badge(t.isNew, "warning")} ${postButton(`/admin/assistant/contacts/${r.id}/handle`, t.handle)}`,
      ]),
      empty: ui.empty({ icon: "message", title: t.empty.title, text: t.empty.text }),
    });
    const pagination = total > PER_PAGE ? ui.pagination({ page, pages, total, perPage: PER_PAGE, href: (n) => `/admin/assistant/contacts${n > 1 ? `?page=${n}` : ""}` }) : "";
    return app.renderAppPage(c, { title: assistantTexts(lang).places.contacts.title, description: t.description, main: html`${table}${pagination}`, styles: ["/assistant-admin.css"] });
  });

  routes.post("/admin/assistant/contacts/:id{[0-9]+}/handle", async (c) => {
    const user = await requireManager(c);
    const id = Number(c.req.param("id"));
    if (service.handleContact(id)) app.audit(user, "assistant.contact_handle", String(id));
    return c.redirect("/admin/assistant/contacts", 303);
  });

  // ---------- The content, in full ----------
  //
  // Everything an answer can come from, as the model gets it: the documents
  // of the live version (or the draft), the text read from the site's pages,
  // and the instructions sent with every question.
  routes.get("/admin/assistant/content", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).content;
    const draft = store.draft();
    const version = c.req.query("version") === "draft" && draft ? draft : store.live();
    const today = new Date().toISOString().slice(0, 10);
    // The summary says what a press does: one label shows while folded, the other while open (admin.css).
    const fold = (inner: Html, open: boolean) =>
      html`<details class="ka-admin-doc"${open ? html` open` : ""}><summary>${ui.icon("chevron-right")}<span class="ka-admin-show">${t.showText}</span><span class="ka-admin-hide">${t.hideText}</span></summary>${inner}</details>`;
    const text = (body: string, open = false) => fold(html`<div class="ka-admin-text">${body}</div>`, open);
    const markdown = (body: string, open = false) => fold(html`<div class="ka-admin-md">${markdownBlocks(body)}</div>`, open);
    const documents = store.documents(version.id).map((d) => {
      const doc = store.document(version.id, d.slug)!;
      const expired = doc.valid_until !== null && doc.valid_until < today;
      return ui.card({
        title: html`${doc.title} ${expired ? ui.badge(t.expired(day(lang, doc.valid_until!)), "warning") : doc.valid_until ? ui.badge(t.until(day(lang, doc.valid_until)), "neutral") : ""}`,
        description: html`<span class="font-mono">${doc.slug}</span> · ${t.updated} ${time(lang, doc.updated_at)}${doc.source_url ? html` · ${t.source}: <a href="${doc.source_url}" rel="noopener noreferrer">${doc.source_url}</a>` : ""}`,
        body: markdown(doc.body, true),
      });
    });
    const pages = all<{ url: string; title: string; body: string; status: string; ok_at: string | null }>("SELECT url, title, body, status, ok_at FROM assistant_pages ORDER BY url").map((p) =>
      ui.card({
        title: html`${p.title || p.url} ${p.status === "failed" ? ui.badge(t.failed, "warning") : ""}`,
        description: html`<a href="${p.url}" rel="noopener noreferrer">${p.url}</a>${p.ok_at ? html` · ${t.fetched} ${time(lang, p.ok_at)}` : ""}`,
        body: p.body ? markdown(p.body) : "",
      }),
    );
    const contentLang = version.config.languages[0]!;
    const main = html`<div class="kb-settings">
${ui.alert({ text: version.status === "draft" ? t.draft(version.id) : t.live(version.id) })}
${draft ? html`<p>${ui.button({ label: version.status === "draft" ? t.showLive : t.showDraft, href: `/admin/assistant/content${version.status === "draft" ? "" : "?version=draft"}`, variant: "secondary", size: "sm" })}</p>` : ""}
<h2 class="ka-admin-heading">${t.documents}</h2>
${documents.length ? documents : html`<p>${t.documentsEmpty}</p>`}
<h2 class="ka-admin-heading">${t.pages}</h2>
${pages.length ? pages : html`<p>${t.pagesEmpty}</p>`}
<h2 class="ka-admin-heading">${t.rules}</h2>
${ui.card({ description: t.rulesText, body: text(`${systemPrompt(version.config, contentLang, today)}\n\n${languageRule(contentLang)}`) })}
</div>`;
    return app.renderAppPage(c, { title: assistantTexts(lang).places.content.title, description: t.description, main, styles: ["/assistant-admin.css"] });
  });

  // ---------- Install and preview ----------

  routes.get("/admin/assistant/install", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang).install;
    const origins = app.config.trustedOrigins;
    const sites = origins.length
      ? html`<ul class="ka-admin-sites">${origins.map((o) => html`<li>${ui.icon("globe")}<span class="font-mono">${o}</span>${ui.badge(t.allowed, "success")}</li>`)}</ul>`
      : ui.alert({ tone: "warning", title: t.sitesNone, text: t.sitesHelp });
    const main = html`<div class="kb-settings">
${ui.card({ title: t.snippetTitle, description: t.snippetText, body: ui.code(deps.snippet, { label: "HTML", wrap: true }) })}
${ui.card({ title: t.sitesTitle, description: t.sitesText, body: sites, footer: origins.length ? { text: t.sitesHelp } : undefined })}
${ui.card({ title: t.previewTitle, description: t.previewText, body: ui.button({ label: t.previewOpen, href: "/admin/assistant/preview", iconEnd: "chevron-right" }) })}
</div>`;
    return app.renderAppPage(c, { title: assistantTexts(lang).places.install.title, description: t.description, width: "narrow", main, styles: ["/assistant-admin.css"] });
  });

  // The widget itself, against the draft when there is one. The script reads
  // its options from its address here (the page shell sets no attributes).
  routes.get("/admin/assistant/preview", async (c) => {
    await requireManager(c);
    const lang = app.lang(c);
    const t = assistantTexts(lang);
    // The alert stays left of the open widget (admin.css), which sits in the right corner.
    const main = html`<div class="kb-settings ka-admin-preview">${ui.alert({ title: store.draft() ? t.install.previewDraft : t.install.previewLive, text: t.previewPage.text })}</div>`;
    return app.renderAppPage(c, {
      title: t.previewPage.title,
      current: "/admin/assistant/install",
      breadcrumbs: [{ label: t.places.install.title, href: "/admin/assistant/install" }, { label: t.previewPage.title }],
      main,
      styles: ["/assistant-admin.css"],
      scripts: ["/assistant.js?preview=1&open=1"],
    });
  });
}

/**
 * A document's Markdown as the admin page shows it: "#" lines as headings,
 * everything else as plain text with its line breaks. Built only from
 * escaped text; nothing from the document passes through as markup.
 */
function markdownBlocks(body: string): Html[] {
  const blocks: Html[] = [];
  let lines: string[] = [];
  const flush = () => {
    const text = lines.join("\n").replace(/^\n+|\n+$/g, "");
    if (text) blocks.push(html`<p class="ka-admin-text">${text}</p>`);
    lines = [];
  };
  for (const line of body.split("\n")) {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (!heading) {
      lines.push(line);
      continue;
    }
    flush();
    const level = heading[1]!.length;
    blocks.push(level === 1 ? html`<h3 class="ka-admin-md-h1">${heading[2]}</h3>` : level === 2 ? html`<h4 class="ka-admin-md-h2">${heading[2]}</h4>` : html`<h5 class="ka-admin-md-h3">${heading[2]}</h5>`);
  }
  flush();
  return blocks;
}
