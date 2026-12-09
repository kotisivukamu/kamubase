import { type App, type Context, HTTPException, loadAssets, localized, localizedRecord, type RoleDefinition, type ToolSuperadmin, type User } from "@kamubase/core";
import { addModeratorPage, type ModerateAction } from "./moderator.ts";
import { TALK_TEXTS, type TalkTexts, talkTexts } from "./text.ts";
import { addTalkTools } from "./tools.ts";
import { addModeratorViews } from "./views.ts";

const MAX_BODY = 4000;
/** Comments per commenter (account) an hour, counted from the table. */
const MAX_PER_HOUR = 10;
/** The widget's page of comments: rows by default, and at most. */
const PAGE_ROWS = 50;
const MAX_PAGE_ROWS = 200;

/** The app's rate limits (AGENTS.md, "Rate limits"); tests change them by name through `config.limits`. */
export const TALK_LIMITS = {
  /** R5: new comments from one client (address), whatever the account; the per-account 10 an hour stays. */
  post: { name: "comment post", by: "client", max: 30, per: 60 * 60 },
  /** R11: reading the widget's comments, per client. */
  read: { name: "comment read", by: "client", max: 120, per: 60 },
} as const;
/** The moderators' "comments are waiting" mail: at most one per this many minutes. */
const NOTIFY_EVERY_MINUTES = 15;
/** Comments named in one such mail. */
const NOTIFY_LIST = 10;

/**
 * Comments with a link always wait for a moderator: links are what spam is
 * for. An address-like word counts too (example.fi/x, www.x).
 */
// A domain label is at most 63 characters: bounding it keeps the test linear
// (an unbounded [a-z0-9-]+ after \b backtracks quadratically on "a-a-a-...").
export const HAS_LINK = /(https?:\/\/|www\.|\b[a-z0-9][a-z0-9-]{0,62}\.(?:fi|se|com|net|org|io|eu|info|biz|ru|cn|xyz|top|shop|online|site|link|club|app|dev|co)\b(?:\/|\s|$))/i;

interface CommentRow {
  id: number;
  parent_id: number | null;
  user_id: string;
  author: string;
  body: string;
  status: "pending" | "visible" | "hidden";
  deleted_at: string | null;
  created_at: string;
}

/** Comments are keyed by page path: no query, no fragment, no trailing slash. `invalid`: the refusal's words. */
function pagePath(raw: unknown, invalid: string): string {
  if (typeof raw !== "string" || !raw.startsWith("/") || raw.length > 500) {
    throw new HTTPException(400, { message: invalid });
  }
  const path = raw.split(/[?#]/)[0]!.replace(/\/+$/, "");
  return path === "" ? "/" : path;
}

export interface CommentsOptions {
  /** At most one "comments are waiting" mail to the moderators per this many minutes (default 15). Tests shorten it. */
  notifyEveryMinutes?: number;
}

/** What the blueprint gives the rest of the app (`app.blueprint(theBlueprint)`). */
export interface Comments {
  /** Sends the moderators' "comments are waiting" mail now if anything new waits, whatever the window. Tests and operators. */
  notifyModerators(): Promise<number>;
}

/**
 * Moderators are user accounts with the `moderator` role, given by a
 * superadmin in the control plane; they sign in on the front page or in the
 * widget like commenters. The role also counts on the customer's trusted
 * sites, so the widget moderates in place there: approving, hiding and
 * deleting comments is the most a stolen moderator session on that site
 * can do. Commenters sign up with email and password (the default) or a link.
 */
export const COMMENTS_ROLES: RoleDefinition[] = [
  {
    name: "moderator",
    label: { fi: "Moderaattori", en: "Moderator", sv: "Moderator" },
    description: { fi: "Hyväksyy, piilottaa ja poistaa kommentteja, myös sivustolla itsessään.", en: "Approves, hides and deletes comments, also in the widget on the site.", sv: "Godkänner, döljer och tar bort kommentarer, även på webbplatsen." },
    crossSite: true,
  },
];

export const COMMENTS_AGENT_INSTRUCTIONS =
  "Comments: a comment section for the website. You moderate as the superadmin: approve, hide and delete comments, and reply under the superadmin's own account on the site (the one with the same address). Before deleting, prefer hiding when unsure: a hidden comment can be approved again.";

/** Registers the comments on the app: the widget's API and files, the moderators' pages, tools and the moderators' notice. */
export async function installComments(app: App, options: CommentsOptions = {}): Promise<Comments> {
  const { db, routes } = app;
  const files = await loadAssets(new URL("../../public/comments", import.meta.url));
  const base = app.config.baseUrl.replace(/\/+$/, "");
  // Checked at boot, so a file missing from the package stops the start instead of 500ing later.
  const serve = (name: string, headers?: Record<string, string>) => {
    if (!files.names.includes(name)) throw new Error(`comments: public/comments/${name} is missing`);
    return (c: Context) => files.response(name, headers, c.req.raw)!;
  };

  // The refusals in the request's language. `app.ui` follows the request
  // being served (the widget's KB-Lang first; `/mcp` is English), so the
  // shared operations need no Context for it.
  const refusal = () => talkTexts(app.ui.lang).errors;

  const commentId = (c: Context) => {
    const id = Number(c.req.param("id"));
    if (!Number.isSafeInteger(id)) throw new HTTPException(404, { message: refusal().noComment });
    return id;
  };

  // ---------- Access ----------
  //
  // Every check for moderating goes through requireModerator, the one place
  // that says who a moderator is: a user holding the `moderator` role.
  const requireModerator = (c: Context): Promise<User> => app.requireRole(c, "moderator");
  const moderatorOf = (c: Context): Promise<User | null> => app.getUserWithRole(c, "moderator");

  const snippet = `<div id="kamutalk"></div>\n<script src="${base}/embed.js" defer></script>`;
  /**
   * Deletes a comment (`userId`: only if it is theirs). One with replies
   * stays as a placeholder, body emptied, so the others' replies stay; a
   * placeholder whose last reply goes goes too. Says which, or false if
   * there was no such (live) comment.
   */
  const removeComment = (id: number, userId?: string): "deleted" | "placeholder" | false => {
    const row = db.prepare("SELECT id, parent_id, user_id FROM comments WHERE id = ? AND deleted_at IS NULL").get(id) as
      | { id: number; parent_id: number | null; user_id: string }
      | undefined;
    if (!row || (userId !== undefined && row.user_id !== userId)) return false;
    const hasReplies = db.prepare("SELECT 1 FROM comments WHERE parent_id = ? LIMIT 1").get(id) !== undefined;
    if (hasReplies) {
      db.prepare("UPDATE comments SET body = '', held_reason = NULL, deleted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?").run(id);
      return "placeholder";
    }
    db.prepare("DELETE FROM comments WHERE id = ?").run(id);
    if (row.parent_id !== null) {
      db.prepare(
        "DELETE FROM comments WHERE id = ? AND deleted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM comments r WHERE r.parent_id = comments.id)",
      ).run(row.parent_id);
    }
    return "deleted";
  };

  // ---------- Shared operations ----------
  //
  // The moderators' and commenters' operations, shared by the widget's API,
  // the moderator pages and the agents' tools (tools.ts). Each checks its
  // input, throws a 400/404/429, and audits itself as `by` (once, whichever
  // caller). Callers check access first (requireModerator / requireUser);
  // an agent's tool acts as a superadmin (tools.ts), audited as one.

  /** A moderator's or a superadmin's (through an agent) approve, hide or delete (audited). A delete answers whether a placeholder stayed for the replies. */
  const moderate = (moderator: User | ToolSuperadmin, id: number, action: ModerateAction): "visible" | "hidden" | "deleted" | "placeholder" => {
    let done: "visible" | "hidden" | "deleted" | "placeholder" | false;
    if (action === "delete") done = removeComment(id);
    else {
      const status = action === "approve" ? "visible" : "hidden";
      done = db.prepare("UPDATE comments SET status = ?, held_reason = NULL WHERE id = ? AND deleted_at IS NULL").run(status, id).changes > 0 ? status : false;
    }
    if (!done) throw new HTTPException(404, { message: refusal().noComment });
    app.audit(moderator, `comment.${action}`, String(id));
    return done;
  };

  /** What waits for a moderator, across all pages, oldest first; `after` a comment id, `limit` rows (all without one). */
  const pendingComments = (opts: { after?: number; limit?: number } = {}) =>
    db
      .prepare(
        `SELECT c.id, c.page, c.parent_id, u.name AS author, c.body, c.status, c.held_reason, c.created_at
           FROM comments c JOIN user u ON u.id = c.user_id
          WHERE c.status = 'pending' AND c.deleted_at IS NULL AND c.id > ? ORDER BY c.id LIMIT ?`,
      )
      .all(opts.after ?? 0, opts.limit ?? -1) as unknown as (Omit<CommentRow, "user_id" | "deleted_at"> & { page: string; held_reason: string | null })[];

  const postLimit = app.rateLimit(TALK_LIMITS.post);
  const readLimit = app.rateLimit(TALK_LIMITS.read);
  addModeratorPage(app, requireModerator, moderate);
  addModeratorViews(app, requireModerator, snippet);

  // Labels the library shows are given in every language; it picks the request's.
  // On the admin home: the queue, the pages, how to put the widget on a site.
  app.addPlace({ label: localized(TALK_TEXTS, (t) => t.moderate), text: localized(TALK_TEXTS, (t) => t.moderateText), href: "/admin/comments", icon: "message", roles: ["moderator"] });
  app.addPlace({ label: localized(TALK_TEXTS, (t) => t.pages), text: localized(TALK_TEXTS, (t) => t.pagesText), href: "/admin/comments/pages", icon: "file", roles: ["moderator"] });
  app.addPlace({ label: localized(TALK_TEXTS, (t) => t.install), text: localized(TALK_TEXTS, (t) => t.installText), href: "/admin/comments/install", icon: "code", roles: ["moderator"] });
  const any = (sql: string) => db.prepare(sql).get() !== undefined;
  const step = (key: keyof TalkTexts["setup"], href: string, done: () => boolean) =>
    app.addSetupStep({ label: localized(TALK_TEXTS, (t) => t.setup[key].title), text: localized(TALK_TEXTS, (t) => t.setup[key].text), href, done });
  step("sites", "/admin/comments/install", () => app.config.trustedOrigins.length > 0);
  step("embed", "/admin/comments/install", () => any("SELECT 1 FROM comments LIMIT 1"));
  step("approve", "/admin/comments", () => any("SELECT 1 FROM comments WHERE status = 'visible' LIMIT 1"));
  app.addAuditLabels(localizedRecord(TALK_TEXTS, (t) => t.audit));
  app.addExport({
    id: "comments",
    label: localized(TALK_TEXTS, (t) => t.exportComments.title),
    description: localized(TALK_TEXTS, (t) => t.exportComments.text),
    columns: ["id", "page", "parent_id", "author", "email", "body", "status", "created_at"],
    // Row by row (the control plane writes the CSV in pieces), never the whole table at once.
    rows: function* () {
      const all = db.prepare(
        "SELECT c.id, c.page, c.parent_id, u.name, u.email, c.body, c.status, c.created_at FROM comments c JOIN user u ON u.id = c.user_id WHERE c.deleted_at IS NULL ORDER BY c.id",
      );
      for (const r of all.iterate() as Iterable<Record<string, unknown>>) yield Object.values(r);
    },
  });
  app.addUsage({
    label: localized(TALK_TEXTS, (t) => t.usageComments),
    perDay: (from) => db.prepare("SELECT substr(created_at, 1, 10) AS day, count(*) AS n FROM comments WHERE created_at >= ? GROUP BY day").all(from) as { day: string; n: number }[],
  });
  // A commenter deleting their account takes their comments (and the replies to them) along: ON DELETE CASCADE.
  app.onUserDelete(() => {}, localized(TALK_TEXTS, (t) => t.deleteNote));

  // ---------- The moderators' "comments are waiting" mail ----------
  //
  // Digest-friendly: the first comment after a quiet spell is mailed at once;
  // anything else that arrives within the window goes in one mail when the
  // window ends. Each mail names what is new since the last one.
  const windowMs = (options.notifyEveryMinutes ?? NOTIFY_EVERY_MINUTES) * 60_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const notifyModerators = async (): Promise<number> => {
    const state = db.prepare("SELECT last_sent_at, last_comment_id FROM moderation_notices WHERE id = 1").get() as { last_sent_at: string | null; last_comment_id: number };
    const fresh = db
      .prepare(
        `SELECT c.id, c.page, c.body, u.name AS author FROM comments c JOIN user u ON u.id = c.user_id
          WHERE c.status = 'pending' AND c.deleted_at IS NULL AND c.id > ? ORDER BY c.id`,
      )
      .all(state.last_comment_id) as { id: number; page: string; body: string; author: string }[];
    if (fresh.length === 0) return 0;
    const to = app.roles.holders("moderator").map((m) => m.email);
    db.prepare(`UPDATE moderation_notices SET last_sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), last_comment_id = ? WHERE id = 1`).run(fresh.at(-1)!.id);
    // The comments are quoted as written; our words are in each moderator's own language.
    const lines = fresh.slice(0, NOTIFY_LIST).map((r) => {
      const body = r.body.replace(/\s+/g, " ").trim();
      return `- ${r.author} (${r.page}): ${body.length > 160 ? `${body.slice(0, 160)}…` : body}`;
    });
    for (const email of to) {
      const d = talkTexts(app.userLang(email)).digest(fresh.length, app.site.name);
      const text = [d.intro, "", ...lines, ...(fresh.length > NOTIFY_LIST ? [d.more(fresh.length - NOTIFY_LIST)] : []), "", d.open, `${base}/admin/comments`, ""].join("\n");
      await app.sendEmail({ to: email, subject: d.subject, text }).catch((err) => console.error(`comments: notice to ${email} failed:`, err));
    }
    return fresh.length;
  };
  /** After a new waiting comment: mail now, or once the window since the last mail ends. */
  const scheduleNotice = () => {
    if (closed || timer) return;
    const { last_sent_at } = db.prepare("SELECT last_sent_at FROM moderation_notices WHERE id = 1").get() as { last_sent_at: string | null };
    const wait = last_sent_at ? Date.parse(last_sent_at) + windowMs - Date.now() : 0;
    const run = () => {
      timer = undefined;
      if (!closed) void notifyModerators().catch((err) => console.error("comments: moderation notice failed:", err));
    };
    if (wait <= 0) return run();
    timer = setTimeout(run, wait);
  };

  // The widget is loaded from the customer's site, so it lives at fixed root paths.
  for (const file of ["embed.js", "embed.css", "moderator.css"]) {
    routes.get(`/${file}`, serve(file));
  }

  // ---------- The widget's API: commenters (the user pool) ----------

  routes.get("/api/comments/me", async (c) => {
    const user = await app.getUser(c);
    return c.json({ user: user && { id: user.id, name: user.name }, moderator: user !== null && (await moderatorOf(c)) !== null });
  });

  // Everyone sees visible comments; a commenter also their own pending ones;
  // a moderator everything on the page, to moderate in place. A deleted
  // comment shows as a placeholder (no author, no text) while replies to it
  // show. Thread by thread (a first comment, then its replies), at most
  // `limit` rows (default PAGE_ROWS, at most MAX_PAGE_ROWS); `next` is the
  // cursor for the rows after these (`after=`), null at the end.
  const pageRows = db.prepare(
    `SELECT c.id, c.parent_id, c.user_id, u.name AS author, c.body, c.status, c.deleted_at, c.created_at
       FROM comments c JOIN user u ON u.id = c.user_id
      WHERE c.page = :page
        AND (coalesce(c.parent_id, c.id) > :thread OR (coalesce(c.parent_id, c.id) = :thread AND c.id > :id))
        AND (c.status = 'visible' OR :moderator = 1 OR (c.status = 'pending' AND c.user_id = :user))
        AND (c.deleted_at IS NULL OR EXISTS (
              SELECT 1 FROM comments r WHERE r.parent_id = c.id AND r.deleted_at IS NULL
                 AND (r.status = 'visible' OR :moderator = 1 OR (r.status = 'pending' AND r.user_id = :user))))
      ORDER BY coalesce(c.parent_id, c.id), c.id
      LIMIT :limit`,
  );
  /** A page's comments as `viewer` may see them, thread by thread; `next` continues after these (null at the end). */
  const pageComments = (page: string, viewer: { user: User | null; moderator: boolean }, limit: number, after?: { thread: number; id: number }) => {
    const rows = pageRows.all({
      page,
      thread: after?.thread ?? 0,
      id: after?.id ?? 0,
      moderator: viewer.moderator ? 1 : 0,
      user: viewer.user?.id ?? "",
      limit: limit + 1,
    }) as unknown as CommentRow[];
    const more = rows.length > limit;
    const shown = rows.slice(0, limit);
    const last = shown.at(-1);
    return {
      comments: shown.map(({ user_id, deleted_at, ...row }) =>
        deleted_at ? { ...row, author: "", body: "", deleted: true, mine: false } : { ...row, mine: user_id === viewer.user?.id },
      ),
      next: more && last ? `${last.parent_id ?? last.id}.${last.id}` : null,
    };
  };
  routes.get("/api/comments", async (c) => {
    readLimit.enforce(c);
    const page = pagePath(c.req.query("page"), refusal().page);
    const rawLimit = Number(c.req.query("limit") ?? PAGE_ROWS);
    const limit = Number.isSafeInteger(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, MAX_PAGE_ROWS) : PAGE_ROWS;
    const after = /^(\d{1,15})\.(\d{1,15})$/.exec(c.req.query("after") ?? "");
    const user = await app.getUser(c);
    const moderator = user !== null && (await moderatorOf(c)) !== null;
    // `lang`: the language this answer was made in. The widget shows its own
    // words in it, so a host page in a language the instance does not speak
    // gets the instance's choice (the default) instead of a mix.
    return c.json({ lang: app.lang(c), ...pageComments(page, { user, moderator }, limit, after ? { thread: Number(after[1]), id: Number(after[2]) } : undefined) });
  });

  /**
   * A new comment or reply by `user` (a commenter, or a moderator answering).
   * `moderator`: the caller checked the role (a moderator may answer a
   * waiting comment). Rate limits as for anyone: per client and per account.
   */
  const postComment = (c: Context, user: User, input: { page: unknown; body: unknown; parent_id?: unknown }, moderator: boolean) => {
    postLimit.enforce(c);
    const said = talkTexts(app.lang(c)).errors;
    const page = pagePath(input.page, said.page);
    const body = typeof input.body === "string" ? input.body.trim() : "";
    if (body === "" || body.length > MAX_BODY) {
      throw new HTTPException(400, { message: said.body(MAX_BODY) });
    }
    let parentId: number | null = null;
    if (input.parent_id != null) {
      // Only a comment everyone sees takes replies (a moderator may answer a
      // waiting one too), and only while its thread is visible: a reply never
      // hangs under a waiting, hidden or deleted comment.
      const parent = db
        .prepare(
          `SELECT p.id, p.page, p.parent_id, p.status, p.deleted_at, t.status AS thread_status
             FROM comments p JOIN comments t ON t.id = coalesce(p.parent_id, p.id) WHERE p.id = ?`,
        )
        .get(Number(input.parent_id)) as
        | { id: number; page: string; parent_id: number | null; status: string; deleted_at: string | null; thread_status: string }
        | undefined;
      const open = (status: string) => status === "visible" || (status === "pending" && moderator);
      if (!parent || parent.page !== page || parent.deleted_at !== null || !open(parent.status) || !open(parent.thread_status)) {
        throw new HTTPException(400, { message: said.noParent });
      }
      // One level of replies: a reply to a reply joins the same thread.
      parentId = parent.parent_id ?? parent.id;
    }
    const recent = db
      .prepare("SELECT count(*) AS n FROM comments WHERE user_id = ? AND created_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hour')")
      .get(user.id) as { n: number };
    if (recent.n >= MAX_PER_HOUR) throw new HTTPException(429, { message: said.tooMany });

    // A first comment waits for a moderator. Once one comment of a person has
    // been approved, their later ones show at once.
    // A comment with a link always waits.
    const trusted = db.prepare("SELECT 1 FROM comments WHERE user_id = ? AND status = 'visible' LIMIT 1").get(user.id) !== undefined;
    const held = HAS_LINK.test(body) ? "link" : trusted ? null : "first";
    const status = held ? "pending" : "visible";
    const result = db
      .prepare("INSERT INTO comments (page, parent_id, user_id, body, status, held_reason) VALUES (?, ?, ?, ?, ?, ?)")
      .run(page, parentId, user.id, body, status, held);
    if (held) scheduleNotice();
    return { id: Number(result.lastInsertRowid), page, parent_id: parentId, status, held };
  };

  routes.post("/api/comments", async (c) => {
    const user = await app.requireUser(c);
    const input = await c.req.json().catch(() => null);
    // A field people never see; a bot fills it. The bot is told its comment waits, and nothing is stored.
    if (typeof input?.website === "string" && input.website !== "") {
      postLimit.enforce(c);
      return c.json({ id: 0, status: "pending", held: "first" }, 201);
    }
    // Whether the caller moderates matters only for answering a waiting comment.
    const moderator = input?.parent_id != null && (await moderatorOf(c)) !== null;
    const { id, status, held } = postComment(c, user, { page: input?.page, body: input?.body, parent_id: input?.parent_id }, moderator);
    return c.json({ id, status, held }, 201);
  });

  // A commenter deletes their own; a moderator any (audited). Either way a
  // comment with replies stays as a placeholder (removeComment).
  routes.delete("/api/comments/:id", async (c) => {
    const user = await app.requireUser(c);
    const id = commentId(c);
    if (removeComment(id, user.id)) return c.json({ ok: true });
    moderate(await requireModerator(c), id, "delete");
    return c.json({ ok: true });
  });

  // ---------- Moderation: the moderator role, here and in the widget ----------

  routes.post("/api/comments/:id/:action{approve|hide}", async (c) => {
    const action = c.req.param("action") as "approve" | "hide";
    moderate(await requireModerator(c), commentId(c), action);
    return c.json({ ok: true, status: action === "approve" ? "visible" : "hidden" });
  });

  // What waits for a moderator, across all pages.
  routes.get("/api/pending", async (c) => {
    await requireModerator(c);
    return c.json({ comments: pendingComments().map(({ held_reason: _, ...row }) => row) });
  });

  addTalkTools(app, { db, site: app.site, trustedOrigins: app.config.trustedOrigins, moderate, pendingComments, pageComments, postComment, pagePath: (raw) => pagePath(raw, refusal().page) });

  // Comments that arrived while the instance was down, or within a window that ended with it.
  scheduleNotice();

  app.onClose(() => {
    closed = true;
    if (timer) clearTimeout(timer);
  });
  return { notifyModerators };
}
