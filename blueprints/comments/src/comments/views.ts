import { type App, type Context, html, LANG_LOCALES, type SiteLang, type User } from "@kamubase/core";
import { talkTexts } from "./text.ts";

// Two moderator views besides the moderation list: the pages with their comment
// counts (the list blueprint) and the install page (a stack of cards), in
// the request's language.

const PER_PAGE = 25;

interface PageRow {
  page: string;
  visible: number;
  pending: number;
  hidden: number;
  latest: string;
}

const dateFormat = (lang: SiteLang) => new Intl.DateTimeFormat(LANG_LOCALES[lang], { day: "numeric", month: "short", year: "numeric" });

export function addModeratorViews(app: App, requireModerator: (c: Context) => Promise<User>, snippet: string): void {
  const { db, ui } = app;

  const count = db.prepare("SELECT count(DISTINCT page) AS n FROM comments WHERE deleted_at IS NULL AND (? = '' OR page LIKE ? ESCAPE '\\')");
  const list = db.prepare(
    `SELECT page,
            sum(status = 'visible') AS visible, sum(status = 'pending') AS pending, sum(status = 'hidden') AS hidden,
            max(created_at) AS latest
       FROM comments WHERE deleted_at IS NULL AND (? = '' OR page LIKE ? ESCAPE '\\')
      GROUP BY page ORDER BY pending > 0 DESC, latest DESC LIMIT ? OFFSET ?`,
  );

  app.routes.get("/admin/comments/pages", async (c) => {
    await requireModerator(c);
    const t = talkTexts(app.lang(c));
    const fmt = dateFormat(app.lang(c));
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const total = (count.get(q, like) as { n: number }).n;
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const page = Math.min(Math.max(1, Number(c.req.query("page")) || 1), pages);
    const rows = list.all(q, like, PER_PAGE, (page - 1) * PER_PAGE) as unknown as PageRow[];
    const href = (p: { page?: number; q?: string }) => {
      const u = new URLSearchParams();
      const query = p.q ?? q;
      if (query) u.set("q", query);
      if ((p.page ?? 1) > 1) u.set("page", String(p.page));
      const qs = u.toString();
      return `/admin/comments/pages${qs ? `?${qs}` : ""}`;
    };
    const empty = q ? t.noMatch(q) : t.pagesEmpty;
    const table = ui.table({
      caption: t.pages,
      columns: [
        { label: t.page, primary: true },
        { label: t.visible, numeric: true },
        { label: t.waiting, numeric: true },
        { label: t.hidden, numeric: true },
        { label: t.latest },
        { label: "", actions: true },
      ],
      rows: rows.map((r) => [
        html`<span class="font-mono kt-page-path">${r.page}</span>`,
        String(r.visible),
        r.pending > 0 ? ui.badge(String(r.pending), "warning") : "0",
        String(r.hidden),
        html`<time datetime="${r.latest}">${fmt.format(new Date(r.latest))}</time>`,
        ui.button({
          label: t.moderateThis,
          size: "sm",
          variant: "ghost",
          iconEnd: "chevron-right",
          href: `/admin/comments?${new URLSearchParams({ ...(r.pending > 0 ? {} : { status: "visible" }), path: r.page })}`,
        }),
      ]),
      empty: ui.empty({ icon: q ? "search" : "file", title: empty.title, text: empty.text, actions: q ? ui.button({ label: t.clear, href: href({ q: "" }) }) : undefined }),
    });
    const toolbar = ui.toolbar({ action: "/admin/comments/pages", search: { name: "q", value: q, placeholder: t.search, label: t.search } });
    const pagination = total > PER_PAGE ? ui.pagination({ page, pages, total, perPage: PER_PAGE, href: (n) => href({ page: n }) }) : "";
    return app.renderAppPage(c, { title: t.pages, description: t.pagesDescription, main: html`${toolbar}${table}${pagination}`, styles: ["/moderator.css"] });
  });

  app.routes.get("/admin/comments/install", async (c) => {
    await requireModerator(c);
    const t = talkTexts(app.lang(c));
    const origins = app.config.trustedOrigins;
    const sites = origins.length
      ? html`<ul class="kt-sites">${origins.map((o) => html`<li>${ui.icon("globe")}<span class="font-mono">${o}</span>${ui.badge(t.allowed, "success")}</li>`)}</ul>`
      : ui.alert({ tone: "warning", title: t.sitesNone, text: t.sitesHelp });
    const main = html`<div class="kb-settings">
${ui.card({ title: t.snippetTitle, description: t.snippetText, body: ui.code(snippet, { label: "HTML" }) })}
${ui.card({ title: t.sitesTitle, description: t.sitesText, body: sites, footer: origins.length ? { text: t.sitesHelp } : undefined })}
${ui.card({ title: t.stepsTitle, body: html`<ol class="kt-steps">${t.steps.map((s) => html`<li>${s}</li>`)}</ol>` })}
${ui.card({ title: t.spamTitle, body: html`<ul class="kt-steps">${t.spamText.map((s) => html`<li>${s}</li>`)}</ul>` })}
</div>`;
    return app.renderAppPage(c, { title: t.install, description: t.installDescription, width: "narrow", main, styles: ["/moderator.css"] });
  });
}
