import { type App, type Context, type Dictionary, html, LANG_LOCALES, type ToolSuperadmin, type User } from "@kamubase/core";

// The moderators' view at /admin/comments, on the design system's list
// blueprint: status tabs with counts, a search, the comments as a table with
// actions, pagination. Moderators only (requireModerator; app.renderAppPage
// sends anyone without a role to sign in). Rendered on the server. Every
// action is a form posting to /admin/comments/:id/<action>, which redirects
// back to the list as it was; ui.js sends it in the background and swaps in
// the list (region "comments"), so rows go one after another without a
// reload. Without JavaScript the same forms post and the page loads again.
// In the request's language (app.lang), dates too.

type Status = "pending" | "visible" | "hidden";
const STATUSES: Status[] = ["pending", "visible", "hidden"];
const PER_PAGE = 25;

interface Texts {
  title: string;
  description: string;
  tabs: Record<Status, string>;
  tabsLabel: string;
  search: string;
  comment: string;
  page: string;
  date: string;
  approve: string;
  hide: string;
  remove: string;
  confirmRemove: string;
  removeLabel: string;
  approved: string;
  hidden: string;
  removed: string;
  empty: Record<Status, { title: string; text: string }>;
  noMatch(q: string): { title: string; text: string };
  clear: string;
  reply: string;
  hasLink: string;
  onPage(path: string): string;
  allPages: string;
}

const TEXTS = {
  fi: {
    title: "Moderointi",
    description: "Uuden kommentoijan ensimmäinen kommentti ja jokainen linkin sisältävä kommentti odottavat hyväksyntää. Hyväksytyn kommentoijan muut kommentit näkyvät heti.",
    tabs: { pending: "Odottavat", visible: "Näkyvissä", hidden: "Piilotetut" },
    tabsLabel: "Kommenttien tila",
    search: "Hae kommentista, nimestä tai sivusta",
    comment: "Kommentti",
    page: "Sivu",
    date: "Päivä",
    approve: "Hyväksy",
    hide: "Piilota",
    remove: "Poista",
    confirmRemove: "Poistetaanko kommentti? Myös sen vastaukset poistuvat.",
    removeLabel: "Poista",
    approved: "Kommentti hyväksytty.",
    hidden: "Kommentti piilotettu.",
    removed: "Kommentti poistettu.",
    empty: {
      pending: { title: "Ei hyväksyttävää.", text: "Hyväksyntää odottavat kommentit tulevat tähän." },
      visible: { title: "Ei näkyviä kommentteja.", text: "Hyväksytyt kommentit näkyvät sivustolla ja tässä." },
      hidden: { title: "Ei piilotettuja kommentteja.", text: "Piilottamasi kommentit tulevat tähän. Ne voi palauttaa näkyviin." },
    },
    noMatch: (q) => ({ title: "Ei osumia.", text: `Haulla ”${q}” ei löytynyt kommentteja.` }),
    clear: "Tyhjennä haku",
    reply: "vastaus",
    hasLink: "sisältää linkin",
    onPage: (p) => `Vain sivu ${p}`,
    allPages: "Kaikki sivut",
  },
  en: {
    title: "Moderation",
    description: "A new commenter's first comment, and every comment with a link, waits for approval. An approved commenter's other comments show at once.",
    tabs: { pending: "Waiting", visible: "Visible", hidden: "Hidden" },
    tabsLabel: "Comment status",
    search: "Search comments, names or pages",
    comment: "Comment",
    page: "Page",
    date: "Date",
    approve: "Approve",
    hide: "Hide",
    remove: "Delete",
    confirmRemove: "Delete the comment? Its replies are deleted too.",
    removeLabel: "Delete",
    approved: "Comment approved.",
    hidden: "Comment hidden.",
    removed: "Comment deleted.",
    empty: {
      pending: { title: "Nothing to approve.", text: "Comments that wait for a moderator show up here." },
      visible: { title: "No visible comments.", text: "Approved comments show on the site and here." },
      hidden: { title: "No hidden comments.", text: "Comments you hide show up here. You can make them visible again." },
    },
    noMatch: (q) => ({ title: "No matches.", text: `No comments match “${q}”.` }),
    clear: "Clear search",
    reply: "reply",
    hasLink: "has a link",
    onPage: (p) => `Only the page ${p}`,
    allPages: "All pages",
  },
  sv: {
    title: "Moderering",
    description: "En ny kommentators första kommentar och varje kommentar med en länk väntar på godkännande. En godkänd kommentators övriga kommentarer syns direkt.",
    tabs: { pending: "Väntar", visible: "Synliga", hidden: "Dolda" },
    tabsLabel: "Kommentarernas status",
    search: "Sök i kommentarer, namn eller sidor",
    comment: "Kommentar",
    page: "Sida",
    date: "Datum",
    approve: "Godkänn",
    hide: "Dölj",
    remove: "Ta bort",
    confirmRemove: "Ta bort kommentaren? Svaren på den tas också bort.",
    removeLabel: "Ta bort",
    approved: "Kommentaren är godkänd.",
    hidden: "Kommentaren är dold.",
    removed: "Kommentaren är borttagen.",
    empty: {
      pending: { title: "Inget att godkänna.", text: "Kommentarer som väntar på en moderator visas här." },
      visible: { title: "Inga synliga kommentarer.", text: "Godkända kommentarer syns på webbplatsen och här." },
      hidden: { title: "Inga dolda kommentarer.", text: "Kommentarer du döljer visas här. De kan göras synliga igen." },
    },
    noMatch: (q) => ({ title: "Inga träffar.", text: `Inga kommentarer matchar ”${q}”.` }),
    clear: "Rensa sökningen",
    reply: "svar",
    hasLink: "innehåller en länk",
    onPage: (p) => `Bara sidan ${p}`,
    allPages: "Alla sidor",
  },
} satisfies Dictionary<Texts>;

interface Row {
  id: number;
  page: string;
  parent_id: number | null;
  author: string;
  email: string;
  body: string;
  status: Status;
  held_reason: "first" | "link" | null;
  created_at: string;
}

export type ModerateAction = "approve" | "hide" | "delete";

export function addModeratorPage(
  app: App,
  requireModerator: (c: Context) => Promise<User>,
  moderate: (moderator: User | ToolSuperadmin, id: number, action: ModerateAction) => void,
): void {
  const { db, ui } = app;

  const where =
    "c.status = ? AND c.deleted_at IS NULL AND (? = '' OR c.body LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR c.page LIKE ? ESCAPE '\\') AND (? = '' OR c.page = ?)";
  const countOf = db.prepare(`SELECT count(*) AS n FROM comments c JOIN user u ON u.id = c.user_id WHERE ${where}`);
  const pageOf = db.prepare(
    // The queue oldest first, the rest newest first.
    `SELECT c.id, c.page, c.parent_id, u.name AS author, u.email, c.body, c.status, c.held_reason, c.created_at
       FROM comments c JOIN user u ON u.id = c.user_id WHERE ${where}
      ORDER BY CASE WHEN c.status = 'pending' THEN c.id ELSE -c.id END LIMIT ? OFFSET ?`,
  );

  app.routes.get("/admin/comments", async (c) => {
    await requireModerator(c);
    const lang = app.lang(c);
    const t = TEXTS[lang];
    const fmt = new Intl.DateTimeFormat(LANG_LOCALES[lang], { day: "numeric", month: "short", year: "numeric" });

    const requested = c.req.query("status") as Status | undefined;
    const status: Status = requested && STATUSES.includes(requested) ? requested : "pending";
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    const like = `%${q.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
    const path = (c.req.query("path") ?? "").slice(0, 500);
    const args = (s: Status) => [s, q, like, like, like, path, path] as const;
    const counts = Object.fromEntries(STATUSES.map((s) => [s, (countOf.get(...args(s)) as { n: number }).n])) as Record<Status, number>;
    const total = counts[status];
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const page = Math.min(Math.max(1, Number(c.req.query("page")) || 1), pages);
    const rows = pageOf.all(...args(status), PER_PAGE, (page - 1) * PER_PAGE) as unknown as Row[];

    const href = (params: { status?: Status; page?: number; q?: string; path?: string }) => {
      const u = new URLSearchParams();
      const s = params.status ?? status;
      if (s !== "pending") u.set("status", s);
      const query = params.q ?? q;
      if (query) u.set("q", query);
      const only = params.path ?? path;
      if (only) u.set("path", only);
      if (params.page && params.page > 1) u.set("page", String(params.page));
      const qs = u.toString();
      return `/admin/comments${qs ? `?${qs}` : ""}`;
    };

    const tabs = ui.tabs(
      STATUSES.map((s) => ({ label: t.tabs[s], href: href({ status: s }), current: s === status, count: counts[s] })),
      t.tabsLabel,
      { target: "comments" },
    );
    const toolbar = ui.toolbar({
      action: "/admin/comments",
      hidden: { ...(status === "pending" ? {} : { status }), ...(path ? { path } : {}) },
      search: { name: "q", value: q, placeholder: t.search, label: t.search },
      target: "comments",
    });
    // Back to the list as it is now: the same tab, search and page.
    const back = href({ page });
    const action = (kind: ModerateAction, label: string, id: number, variant: "primary" | "secondary" | "ghost") =>
      ui.form({
        action: `/admin/comments/${id}/${kind}`,
        target: "comments",
        hidden: { back },
        body: ui.button({
          label,
          type: "submit",
          size: "sm",
          variant,
          iconOnly: kind === "delete",
          icon: kind === "approve" ? "check" : kind === "hide" ? "eye-off" : "trash",
          confirm: kind === "delete" ? { text: t.confirmRemove, confirmLabel: t.removeLabel, danger: true } : undefined,
        }),
      });
    const empty = q ? t.noMatch(q) : t.empty[status];
    const table = ui.table({
      caption: t.tabs[status],
      columns: [{ label: t.comment, primary: true }, { label: t.page }, { label: t.date }, { label: "", actions: true }],
      rows: rows.map((r) => [
        html`<div class="kt-mod-comment">${ui.avatar({ name: r.author, size: "sm" })}<div class="kt-mod-text"><p class="kt-mod-author"><strong>${r.author}</strong> <span class="text-muted-foreground">${r.email}</span>${r.parent_id ? html` ${ui.badge(t.reply, "neutral")}` : ""}${r.status === "pending" && r.held_reason === "link" ? html` ${ui.badge(t.hasLink, "warning")}` : ""}</p><p class="kt-mod-body">${r.body}</p></div></div>`,
        html`<span class="font-mono kt-mod-page">${r.page}</span>`,
        html`<time datetime="${r.created_at}">${fmt.format(new Date(r.created_at))}</time>`,
        html`${r.status !== "visible" ? action("approve", t.approve, r.id, "secondary") : ""}${r.status !== "hidden" ? action("hide", t.hide, r.id, "ghost") : ""}${action("delete", t.remove, r.id, "ghost")}`,
      ]),
      empty: ui.empty({
        icon: q ? "search" : status === "pending" ? "check-circle" : "message",
        title: empty.title,
        text: empty.text,
        actions: q ? ui.button({ label: t.clear, href: href({ q: "" }), target: "comments" }) : undefined,
      }),
    });
    const pagination = total > PER_PAGE ? ui.pagination({ page, pages, total, perPage: PER_PAGE, href: (n) => href({ page: n }), target: "comments" }) : "";
    const done = c.req.query("done");
    const flash = done === "approve" || done === "hide" || done === "delete" ? ui.alert({ tone: "success", text: { approve: t.approved, hide: t.hidden, delete: t.removed }[done] }) : "";
    const onPage = path ? ui.alert({ tone: "neutral", icon: "filter", text: t.onPage(path), actions: ui.button({ label: t.allPages, size: "sm", href: href({ path: "" }), target: "comments" }) }) : "";

    return app.renderAppPage(c, {
      title: t.title,
      description: t.description,
      main: ui.region("comments", html`${flash}${onPage}${tabs}${toolbar}${table}${pagination}`),
      styles: ["/moderator.css"],
    });
  });

  // The row actions, as forms: back to the list the moderator was on.
  app.routes.post("/admin/comments/:id{[0-9]+}/:action{approve|hide|delete}", async (c) => {
    const moderator = await requireModerator(c);
    const action = c.req.param("action") as ModerateAction;
    moderate(moderator, Number(c.req.param("id")), action);
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const back = typeof body.back === "string" && /^\/admin\/comments(\?[^#]*)?$/.test(body.back) ? body.back : "/admin/comments";
    return c.redirect(`${back}${back.includes("?") ? "&" : "?"}done=${action}`, 303);
  });
}
