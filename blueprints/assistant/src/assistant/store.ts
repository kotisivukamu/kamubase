// What the assistant knows and how it is set up, in the database: versions
// (one live, at most one draft, old ones for rollback), their documents, the
// pages read from the site, and the search index over both.
//
// The index is built lazily: a document or page whose `indexed_at` is NULL
// is cut into passages and indexed at the next search. So a write is one
// plain row (the test data in dev/seed.sql is just rows too), and nothing is
// indexed twice.

import { type DatabaseSync, HTTPException } from "@kamubase/core";
import { type AssistantConfig, readConfig } from "./config.ts";
import { indexTerms, type Lang, LANGS, passages, type Posting, queryStems, rank } from "./search.ts";

export interface Version {
  id: number;
  status: "draft" | "live" | "old";
  config: AssistantConfig;
  note: string;
  created_at: string;
  created_by: string;
  changed_at: string;
  published_at: string | null;
  published_by: string | null;
}

export interface DocumentRow {
  id: number;
  version_id: number;
  slug: string;
  title: string;
  body: string;
  source_url: string;
  valid_until: string | null;
  lang: string;
  updated_at: string;
}

export interface DocumentInput {
  slug: string;
  title: string;
  body: string;
  source_url?: string;
  valid_until?: string | null;
  lang?: string;
}

export interface PageRow {
  id: number;
  url: string;
  title: string;
  lang: string;
  status: "new" | "ok" | "failed";
  error: string | null;
  fetched_at: string | null;
  ok_at: string | null;
  chars: number;
}

export interface SearchResult {
  /** The passage's place in this result list, from 1: what an answer cites. */
  ref: number;
  title: string;
  url: string;
  text: string;
  valid_until: string | null;
  kind: "document" | "page";
  score: number;
}

/** Old versions kept for rollback. */
const KEEP_OLD = 10;
export const MAX_DOCUMENT_CHARS = 50_000;
export const MAX_DOCUMENTS = 200;
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;

const now = () => new Date().toISOString();
const today = () => now().slice(0, 10);

type VersionRow = Omit<Version, "config"> & { config: string };
const toVersion = (row: VersionRow): Version => ({ ...row, config: readConfig(row.config) });

export type Store = ReturnType<typeof createStore>;

export function createStore(db: DatabaseSync) {
  const one = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as Record<string, unknown> | undefined;
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const transaction = <T>(work: () => T): T => {
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      db.exec("COMMIT");
      return result;
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  };

  // ---------- Versions ----------

  const byStatus = (status: "live" | "draft") => {
    const row = one("SELECT * FROM assistant_versions WHERE status = ?", status) as VersionRow | undefined;
    return row ? toVersion(row) : null;
  };
  /** What visitors get. There always is one (the migration makes the first). */
  const live = (): Version => byStatus("live")!;
  const draft = (): Version | null => byStatus("draft");
  const requireDraft = (): Version => {
    const d = draft();
    if (!d) throw new HTTPException(409, { message: "There is no draft. Start one first." });
    return d;
  };
  const version = (id: number): Version | null => {
    const row = one("SELECT * FROM assistant_versions WHERE id = ?", id) as VersionRow | undefined;
    return row ? toVersion(row) : null;
  };
  const versions = (): Version[] => (db.prepare("SELECT * FROM assistant_versions ORDER BY id DESC").all() as unknown as VersionRow[]).map(toVersion);
  const touch = (id: number) => run("UPDATE assistant_versions SET changed_at = ? WHERE id = ?", now(), id);

  /** A draft: a copy of the live version's settings and documents, to change and test. One at a time. */
  const startDraft = (by: string, note = ""): Version => {
    if (draft()) throw new HTTPException(409, { message: "A draft exists already. Publish or discard it first." });
    return transaction(() => {
      const from = live();
      const id = Number(run("INSERT INTO assistant_versions (status, config, note, created_by) VALUES ('draft', ?, ?, ?)", JSON.stringify(from.config), note, by).lastInsertRowid);
      run(
        `INSERT INTO assistant_documents (version_id, slug, title, body, source_url, valid_until, lang, updated_at)
         SELECT ?, slug, title, body, source_url, valid_until, lang, updated_at FROM assistant_documents WHERE version_id = ?`,
        id,
        from.id,
      );
      return version(id)!;
    });
  };

  const discardDraft = (): number => {
    const d = requireDraft();
    run("DELETE FROM assistant_versions WHERE id = ?", d.id);
    return d.id;
  };

  const setConfig = (id: number, config: AssistantConfig) => {
    run("UPDATE assistant_versions SET config = ?, changed_at = ? WHERE id = ?", JSON.stringify(config), now(), id);
  };

  /** The draft becomes what visitors get; the version it replaces is kept for rollback. The caller has checked the tests. */
  const publish = (by: string): Version => {
    const d = requireDraft();
    return transaction(() => {
      run("UPDATE assistant_versions SET status = 'old' WHERE status = 'live'");
      run("UPDATE assistant_versions SET status = 'live', published_at = ?, published_by = ? WHERE id = ?", now(), by, d.id);
      run("DELETE FROM assistant_versions WHERE status = 'old' AND id NOT IN (SELECT id FROM assistant_versions WHERE status = 'old' ORDER BY id DESC LIMIT ?)", KEEP_OLD);
      return version(d.id)!;
    });
  };

  /** An earlier version becomes live again (default: the one before the live one). The one it replaces is kept. */
  const rollback = (by: string, to?: number): Version => {
    const target = to === undefined ? (one("SELECT id FROM assistant_versions WHERE status = 'old' AND id < (SELECT id FROM assistant_versions WHERE status = 'live') ORDER BY id DESC LIMIT 1") as { id: number } | undefined) : { id: to };
    const row = target && version(target.id);
    if (!row || row.status !== "old") throw new HTTPException(404, { message: "No such earlier version to go back to." });
    return transaction(() => {
      run("UPDATE assistant_versions SET status = 'old' WHERE status = 'live'");
      run("UPDATE assistant_versions SET status = 'live', published_at = ?, published_by = ? WHERE id = ?", now(), by, row.id);
      return version(row.id)!;
    });
  };

  // ---------- Documents ----------

  const documents = (versionId: number): Omit<DocumentRow, "body">[] =>
    db.prepare("SELECT id, version_id, slug, title, source_url, valid_until, lang, updated_at, length(body) AS chars FROM assistant_documents WHERE version_id = ? ORDER BY slug").all(versionId) as unknown as Omit<DocumentRow, "body">[];
  const document = (versionId: number, slug: string): DocumentRow | null =>
    (one("SELECT id, version_id, slug, title, body, source_url, valid_until, lang, updated_at FROM assistant_documents WHERE version_id = ? AND slug = ?", versionId, slug) as DocumentRow | undefined) ?? null;

  /** Adds a document to a version, or replaces the one with the same slug. Answers whether it was new. */
  const putDocument = (versionId: number, input: DocumentInput): { created: boolean } => {
    const bad = (message: string): never => {
      throw new HTTPException(400, { message });
    };
    if (!SLUG.test(input.slug)) bad("slug must be lowercase letters, digits and - (at most 60)");
    const title = input.title.trim();
    if (title === "" || title.length > 200) bad("title must be 1-200 characters");
    const body = input.body.trim();
    if (body === "" || body.length > MAX_DOCUMENT_CHARS) bad(`body must be 1-${MAX_DOCUMENT_CHARS} characters`);
    const source = (input.source_url ?? "").trim();
    if (source !== "" && !/^https:\/\/\S+$/.test(source) && !/^http:\/\/localhost\b/.test(source)) bad("source_url must be an https address");
    const until = input.valid_until ?? null;
    if (until !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)))) bad("valid_until must be a date as YYYY-MM-DD");
    const lang = input.lang ?? "";
    if (lang !== "" && !LANGS.includes(lang as Lang)) bad(`lang must be one of ${LANGS.join(", ")}`);
    const existing = document(versionId, input.slug);
    if (!existing && (one("SELECT count(*) AS n FROM assistant_documents WHERE version_id = ?", versionId) as { n: number }).n >= MAX_DOCUMENTS) bad(`A version holds at most ${MAX_DOCUMENTS} documents`);
    if (existing) {
      run("UPDATE assistant_documents SET title = ?, body = ?, source_url = ?, valid_until = ?, lang = ?, updated_at = ?, indexed_at = NULL WHERE id = ?", title, body, source, until, lang, now(), existing.id);
    } else {
      run("INSERT INTO assistant_documents (version_id, slug, title, body, source_url, valid_until, lang) VALUES (?, ?, ?, ?, ?, ?, ?)", versionId, input.slug, title, body, source, until, lang);
    }
    touch(versionId);
    return { created: !existing };
  };

  const deleteDocument = (versionId: number, slug: string): boolean => {
    const done = run("DELETE FROM assistant_documents WHERE version_id = ? AND slug = ?", versionId, slug).changes > 0;
    if (done) touch(versionId);
    return done;
  };

  // ---------- Pages read from the site ----------

  const pages = (): PageRow[] =>
    db.prepare("SELECT id, url, title, lang, status, error, fetched_at, ok_at, length(body) AS chars FROM assistant_pages ORDER BY url").all() as unknown as PageRow[];

  /** A fetch that worked: the page's text is replaced (and indexed again) only if it changed. */
  const pageFetched = (url: string, page: { title: string; body: string; lang: string; hash: string }) => {
    const at = now();
    const existing = one("SELECT id, hash FROM assistant_pages WHERE url = ?", url) as { id: number; hash: string } | undefined;
    if (!existing) run("INSERT INTO assistant_pages (url, title, body, lang, hash, status, fetched_at, ok_at) VALUES (?, ?, ?, ?, ?, 'ok', ?, ?)", url, page.title, page.body, page.lang, page.hash, at, at);
    else if (existing.hash === page.hash) run("UPDATE assistant_pages SET status = 'ok', error = NULL, fetched_at = ?, ok_at = ? WHERE id = ?", at, at, existing.id);
    else run("UPDATE assistant_pages SET title = ?, body = ?, lang = ?, hash = ?, status = 'ok', error = NULL, fetched_at = ?, ok_at = ?, indexed_at = NULL WHERE id = ?", page.title, page.body, page.lang, page.hash, at, at, existing.id);
    return !existing || existing.hash !== page.hash;
  };
  /** A fetch that failed: the last text that worked stays in use. */
  const pageFailed = (url: string, error: string) => {
    const at = now();
    const changed = run("UPDATE assistant_pages SET status = 'failed', error = ?, fetched_at = ? WHERE url = ?", error, at, url).changes;
    if (!changed) run("INSERT INTO assistant_pages (url, status, error, fetched_at) VALUES (?, 'failed', ?, ?)", url, error, at);
  };
  /** Pages no longer among the sources go, with their passages. */
  const keepPages = (urls: readonly string[]): number => {
    const keep = new Set(urls);
    let removed = 0;
    for (const p of pages()) {
      if (keep.has(p.url)) continue;
      run("DELETE FROM assistant_pages WHERE id = ?", p.id);
      removed += 1;
    }
    return removed;
  };

  // ---------- The index ----------

  const insertChunk = db.prepare("INSERT INTO assistant_chunks (document_id, page_id, heading, body, words) VALUES (?, ?, ?, ?, ?)");
  const insertTerm = db.prepare("INSERT INTO assistant_terms (term, chunk_id, n) VALUES (?, ?, ?)");
  const index = (owner: { document?: number; page?: number }, title: string, body: string, lang: Lang) => {
    if (owner.document !== undefined) run("DELETE FROM assistant_chunks WHERE document_id = ?", owner.document);
    else run("DELETE FROM assistant_chunks WHERE page_id = ?", owner.page!);
    for (const p of passages(title, body)) {
      const { terms, words } = indexTerms(p.heading, p.body, lang);
      const chunk = Number(insertChunk.run(owner.document ?? null, owner.page ?? null, p.heading, p.body, words).lastInsertRowid);
      for (const [term, n] of terms) insertTerm.run(term, chunk, n);
    }
  };
  const asLang = (lang: string, fallback: Lang): Lang => (LANGS.includes(lang as Lang) ? (lang as Lang) : fallback);

  /** Indexes every document and page written since its last indexing. */
  const ensureIndexed = (): number => {
    const docs = db.prepare("SELECT d.id, d.title, d.body, d.lang, v.config FROM assistant_documents d JOIN assistant_versions v ON v.id = d.version_id WHERE d.indexed_at IS NULL").all() as unknown as {
      id: number;
      title: string;
      body: string;
      lang: string;
      config: string;
    }[];
    const fresh = db.prepare("SELECT id, title, body, lang FROM assistant_pages WHERE indexed_at IS NULL AND body <> ''").all() as unknown as { id: number; title: string; body: string; lang: string }[];
    if (docs.length + fresh.length === 0) return 0;
    const at = now();
    transaction(() => {
      for (const d of docs) {
        index({ document: d.id }, d.title, d.body, asLang(d.lang, readConfig(d.config).contentLanguages[0]!));
        run("UPDATE assistant_documents SET indexed_at = ? WHERE id = ?", at, d.id);
      }
      const pageLang = live().config.contentLanguages[0]!;
      for (const p of fresh) {
        index({ page: p.id }, p.title, p.body, asLang(p.lang, pageLang));
        run("UPDATE assistant_pages SET indexed_at = ? WHERE id = ?", at, p.id);
      }
    });
    return docs.length + fresh.length;
  };

  // A passage counts for a version when it is a page's, or a document's of
  // that version that has not passed its valid_until.
  const SCOPE = "(c.page_id IS NOT NULL OR (d.version_id = :version AND (d.valid_until IS NULL OR d.valid_until >= :today)))";
  const FROM = "FROM assistant_terms t JOIN assistant_chunks c ON c.id = t.chunk_id LEFT JOIN assistant_documents d ON d.id = c.document_id";
  const exact = db.prepare(`SELECT t.term, t.chunk_id AS chunk, t.n, c.words ${FROM} WHERE t.term = :term AND ${SCOPE}`);
  const prefixed = db.prepare(`SELECT t.term, t.chunk_id AS chunk, t.n, c.words ${FROM} WHERE t.term > :term AND t.term < :end AND ${SCOPE} LIMIT 400`);
  // A compound word's stem ends with its last part's stem (hiustenleikkaus: hiustenlei, leikkaus: lei),
  // so a stem also finds the longer stems that end with it. A scan, on a table of a few thousand rows.
  const compound = db.prepare(`SELECT t.term, t.chunk_id AS chunk, t.n, c.words ${FROM} WHERE t.term LIKE :like AND length(t.term) >= :min AND ${SCOPE} LIMIT 400`);
  const totals = db.prepare(`SELECT count(*) AS n, coalesce(avg(c.words), 1) AS words FROM assistant_chunks c LEFT JOIN assistant_documents d ON d.id = c.document_id WHERE ${SCOPE}`);
  const passage = db.prepare(
    `SELECT c.heading, c.body, c.page_id, d.source_url, d.valid_until, p.url FROM assistant_chunks c
       LEFT JOIN assistant_documents d ON d.id = c.document_id LEFT JOIN assistant_pages p ON p.id = c.page_id WHERE c.id = ?`,
  );

  /**
   * The passages of a version's content (its documents, and the site's
   * pages) that best match a question, best first. Empty when nothing has
   * any of the question's words: the caller says so instead of guessing.
   */
  const search = (versionId: number, question: string, limit = 5): SearchResult[] => {
    ensureIndexed();
    const v = version(versionId);
    if (!v) return [];
    const groups = queryStems(question, v.config.contentLanguages);
    if (groups.length === 0) return [];
    const scope = { version: versionId, today: today() };
    const postings: (Posting & { partial?: boolean })[] = [];
    for (const stemmed of new Set(groups.flat())) {
      postings.push(...(exact.all({ ...scope, term: stemmed }) as unknown as Posting[]));
      // A stem also finds longer words that begin with it (hinn: hinnasto), for half the weight.
      if (stemmed.length >= 4) postings.push(...(prefixed.all({ ...scope, term: stemmed, end: `${stemmed}\uffff` }) as unknown as Posting[]).map((p) => ({ ...p, partial: true })));
      if (stemmed.length >= 3 && /^\p{L}+$/u.test(stemmed)) postings.push(...(compound.all({ ...scope, like: `%${stemmed}`, min: stemmed.length + 4 }) as unknown as Posting[]).map((p) => ({ ...p, partial: true })));
    }
    if (postings.length === 0) return [];
    const { n, words } = totals.get(scope) as { n: number; words: number };
    const ranked = rank(groups, postings, n, words);
    // Passages far below the best one are noise: a long question always matches something.
    const floor = ranked[0]!.score * 0.35;
    return ranked
      .filter((r) => r.score >= floor)
      .slice(0, limit)
      .map((r, i) => {
        const row = passage.get(r.chunk) as { heading: string; body: string; page_id: number | null; source_url: string | null; valid_until: string | null; url: string | null };
        return { ref: i + 1, title: row.heading, url: row.url ?? row.source_url ?? "", text: row.body, valid_until: row.valid_until, kind: row.page_id === null ? ("document" as const) : ("page" as const), score: Math.round(r.score * 100) / 100 };
      });
  };

  return { live, draft, requireDraft, version, versions, startDraft, discardDraft, setConfig, publish, rollback, documents, document, putDocument, deleteDocument, pages, pageFetched, pageFailed, keepPages, ensureIndexed, search };
}
