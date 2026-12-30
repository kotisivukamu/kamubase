// The assistant's shared operations: answering, the limits and the usage
// count, contact requests, the saved tests and the publish gate, the
// figures, the cleanup and the weekly mail. The widget's API (app.ts), the
// admin pages (admin.ts), the agents' tools (tools.ts) and the scheduled
// jobs all call these, so a rule lives in one place.

import { type App, HTTPException, randomToken } from "@kamubase/core";
import { ASSUMED_PRICES, type AssistantConfig, pick } from "./config.ts";
import { createCrawler } from "./crawl.ts";
import { type Outcome, runTurn, type TurnEvent, type VisitorTools } from "./engine.ts";
import { languageOf } from "./lang.ts";
import { DEFAULT_LLM_MODEL, DEFAULT_LLM_URL, LLM_KEY_SECRET, llmOptions, type Model, openaiModel, previewModel } from "./model.ts";
import { type Lang, LANGS } from "./search.ts";
import { createStore, type Version } from "./store.ts";
import { assistantTexts } from "./text.ts";
import { checkVisitorTools, type Visitor, type VisitorTool, VisitorToolError, visitorToolInput, visitorToolSpecs } from "./visitor.ts";

export const MAX_QUESTION_CHARS = 1000;
export const MAX_CONTACT_CHARS = 2000;
/** Messages (questions and answers) one conversation holds; after that the visitor starts a new one. */
export const MAX_CONVERSATION_MESSAGES = 60;
/** Test questions answered at the same time in a run. */
const TEST_CONCURRENCY = 4;
export const MAX_TESTS = 200;

export interface AssistantOptions {
  /** Instead of the global fetch: the model's API and the site reader go through it (tests). */
  fetch?: typeof fetch;
  /** The app's own tools for signed-in visitors (visitor.ts): their bookings, orders and the like. */
  tools?: (app: App) => VisitorTool[];
}

/** How long a change waits for the visitor's confirmation. */
const PENDING_MINUTES = 15;

export interface Answer {
  conversation: string;
  lang: Lang;
  /** The stored answer's id. */
  id: number;
  text: string;
  outcome: Outcome;
  reason: string | null;
  sources: { title: string; url: string }[];
  actions: string[];
}

export interface TestRow {
  id: number;
  question: string;
  lang: Lang;
  expect: "answer" | "no_answer";
  must_include: string[];
  must_not_include: string[];
  note: string;
}

export interface TestResult {
  test: number;
  question: string;
  ok: boolean;
  outcome: Outcome;
  answer: string;
  problems: string[];
}

const now = () => new Date().toISOString();
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const month = () => now().slice(0, 7);
/** The business's day (YYYY-MM-DD): what the daily budgets count by. */
const dayOf = (at: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Helsinki" }).format(at);
/** The row of assistant_spend that holds all visitors together. */
const EVERYONE = "*";
export const asLang = (v: unknown): Lang | null => (typeof v === "string" && LANGS.includes(v.toLowerCase().split("-")[0] as Lang) ? (v.toLowerCase().split("-")[0] as Lang) : null);

/** How a required fact is compared: without case, spacing and the comma/point difference ("65 €" is "65€", "9,50" is "9.50"). */
export const comparable = (text: string) => text.normalize("NFC").toLowerCase().replace(/[\s ]+/g, "").replace(/,/g, ".");

export type Service = ReturnType<typeof createService>;

export function createService(app: App, options: AssistantOptions) {
  const { db } = app;
  const store = createStore(db);
  const fetcher: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const crawler = createCrawler({ store, fetch: fetcher, trustedOrigins: app.config.trustedOrigins });
  const visitorTools = options.tools?.(app) ?? [];
  checkVisitorTools(visitorTools);
  const visitorSpecs = visitorToolSpecs(visitorTools);
  const one = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).get(...args) as Record<string, unknown> | undefined;
  const run = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args);
  const all = <T>(sql: string, ...args: (string | number | null)[]) => db.prepare(sql).all(...args) as unknown as T[];

  // ---------- The model and the limits ----------

  // Read once, at start: a value that is not a JSON object stops the app there (see llmOptions).
  const extra = llmOptions(app.secrets.find("ASSISTANT_LLM_OPTIONS") || app.env.ASSISTANT_LLM_OPTIONS);
  /**
   * The model for a version's settings: the provider when the key is set;
   * the preview model on a local run or in the editor's preview (test data,
   * no key); otherwise none, and visitors get the contact details.
   */
  const modelFor = (config: AssistantConfig): { model: Model | null; mode: "provider" | "preview" | "none" } => {
    const key = app.secrets.find(LLM_KEY_SECRET);
    if (key) {
      // The address and the model's name may also come as secrets of the same names: a hosting platform
      // sets secrets, not plain variables, and where the key is sent is the key holder's to say.
      const setting = (name: string) => app.secrets.find(name) || app.env[name];
      return { mode: "provider", model: openaiModel({ url: setting("ASSISTANT_LLM_URL") || DEFAULT_LLM_URL, key, model: config.model || setting("ASSISTANT_LLM_MODEL") || DEFAULT_LLM_MODEL, fetch: fetcher, extra }) };
    }
    if (app.env.KAMUBASE_DEV_SEED) return { mode: "preview", model: previewModel((lang) => assistantTexts(lang).fixed.noAnswer) };
    return { mode: "none", model: null };
  };

  const monthUsage = () =>
    (one("SELECT answers, input_tokens, output_tokens, cost_micros FROM assistant_usage WHERE month = ?", month()) as { answers: number; input_tokens: number; output_tokens: number; cost_micros: number } | undefined) ?? {
      answers: 0,
      input_tokens: 0,
      output_tokens: 0,
      cost_micros: 0,
    };
  /** Which monthly limit is reached, if any. Read from the live settings: a draft cannot raise its own limit. */
  /** What a day's spending is so far, in millionths: of one visitor (their hashed address), or of everyone. */
  const daySpent = (who: string) => (one("SELECT cost_micros FROM assistant_spend WHERE day = ? AND client = ?", dayOf(new Date()), who) as { cost_micros: number } | undefined)?.cost_micros ?? 0;
  /**
   * Which limit of the whole assistant is reached, if any; with `client`, also that visitor's own day.
   * Read from the live settings: a draft cannot raise its own limit.
   */
  const limitReached = (client?: string | null): "LIMIT_MONTH" | "LIMIT_BUDGET" | "LIMIT_DAY" | "LIMIT_VISITOR" | null => {
    const { limits } = store.live().config;
    const used = monthUsage();
    if (limits.monthlyAnswers > 0 && used.answers >= limits.monthlyAnswers) return "LIMIT_MONTH";
    if (limits.monthlyBudget > 0 && used.cost_micros >= limits.monthlyBudget * 1_000_000) return "LIMIT_BUDGET";
    if (limits.dailyBudget > 0 && daySpent(EVERYONE) >= limits.dailyBudget * 1_000_000) return "LIMIT_DAY";
    if (client && limits.visitorDailyBudget > 0 && daySpent(client) >= limits.visitorDailyBudget * 1_000_000) return "LIMIT_VISITOR";
    return null;
  };
  /**
   * Counts a turn's tokens: into the month (at the owner's prices, which may be none) and into the day's
   * spending of everyone and of this visitor (at the owner's prices, or assumed ones while none are set:
   * a daily budget must be able to stop something). Kept in the database, so a restart forgets nothing.
   */
  const countUsage = (usage: { input: number; output: number }, client: string | null): number => {
    const { limits } = store.live().config;
    const cost = Math.round(usage.input * limits.inputPrice + usage.output * limits.outputPrice);
    addUsage(usage.input, usage.output, cost);
    const priced = limits.inputPrice > 0 || limits.outputPrice > 0;
    const spent = priced ? cost : Math.round(usage.input * ASSUMED_PRICES.input + usage.output * ASSUMED_PRICES.output);
    for (const who of client ? [EVERYONE, client] : [EVERYONE]) {
      run("INSERT INTO assistant_spend (day, client, cost_micros) VALUES (?, ?, ?) ON CONFLICT (day, client) DO UPDATE SET cost_micros = cost_micros + excluded.cost_micros", dayOf(new Date()), who, spent);
    }
    return cost;
  };
  const addUsage = (input: number, output: number, cost: number) => {
    run(
      `INSERT INTO assistant_usage (month, answers, input_tokens, output_tokens, cost_micros) VALUES (?, 1, ?, ?, ?)
       ON CONFLICT (month) DO UPDATE SET answers = answers + 1, input_tokens = input_tokens + excluded.input_tokens, output_tokens = output_tokens + excluded.output_tokens, cost_micros = cost_micros + excluded.cost_micros`,
      month(),
      input,
      output,
      cost,
    );
  };

  // ---------- Answering ----------

  /** The conversations being answered right now, each with when that stops counting (a turn that never ended must not lock a conversation). */
  const answering = new Map<string, number>();
  const ANSWERING_MS = 3 * 60_000;

  /**
   * Takes a question into a conversation (a new one without an id, or with
   * one that is not known) and checks it; `run` then makes the answer,
   * passing each piece to `emit`. The checks throw a 400 in the
   * conversation's language before anything is streamed.
   */
  const open = (input: { conversation: string | null; question: unknown; lang: Lang | null; page: unknown; preview: boolean; version: Version; visitor?: Visitor | null; /** The visitor's hashed address, for their daily budget. */ client?: string | null }) => {
    const { version } = input;
    const visitor = input.visitor ?? null;
    const config = version.config;
    // A conversation that holds a signed-in visitor's records is continued only by that visitor: after a
    // sign-out, or by someone else at the same browser, the question starts a new conversation instead.
    const found = input.conversation
      ? (one("SELECT id, lang, user_id FROM assistant_conversations WHERE id = ? AND preview = ? AND (preview = 0 OR version_id = ?)", input.conversation, input.preview ? 1 : 0, version.id) as { id: string; lang: Lang; user_id: string | null } | undefined)
      : undefined;
    const existing = found && (found.user_id === null || found.user_id === visitor?.id) ? found : undefined;
    const wanted = existing?.lang ?? input.lang;
    let lang: Lang = wanted && config.languages.includes(wanted) ? wanted : config.languages[0]!;
    const said = assistantTexts(lang).errors;
    const question = typeof input.question === "string" ? input.question.trim() : "";
    if (question === "") throw new HTTPException(400, { message: said.empty });
    if (question.length > MAX_QUESTION_CHARS) throw new HTTPException(400, { message: said.tooLong(MAX_QUESTION_CHARS) });
    // With several languages allowed, a visitor who writes in another of them is answered in it. Decided here, by code.
    if (config.languages.length > 1) {
      const written = languageOf(question).lang;
      if (written && written !== "other" && written !== lang && config.languages.includes(written)) lang = written;
    }
    let id: string;
    if (existing) {
      id = existing.id;
      // One question at a time: a second one before the first is answered would be answered without it.
      if ((answering.get(id) ?? 0) > Date.now()) throw new HTTPException(409, { message: said.busy });
      if ((one("SELECT count(*) AS n FROM assistant_messages WHERE conversation_id = ?", id) as { n: number }).n >= MAX_CONVERSATION_MESSAGES) throw new HTTPException(400, { message: said.full });
      run("UPDATE assistant_conversations SET lang = ?, last_at = ? WHERE id = ?", lang, now(), id);
    } else {
      id = randomToken(18);
      const page = typeof input.page === "string" && input.page.startsWith("/") ? input.page.slice(0, 300) : "";
      run("INSERT INTO assistant_conversations (id, version_id, lang, page, preview) VALUES (?, ?, ?, ?, ?)", id, version.id, lang, page, input.preview ? 1 : 0);
    }
    // From here on the conversation may hold the visitor's own records: it is theirs, and goes with their account.
    if (visitor) run("UPDATE assistant_conversations SET user_id = ? WHERE id = ?", visitor.id, id);
    const history = all<{ role: "visitor" | "assistant"; body: string }>("SELECT role, body FROM assistant_messages WHERE conversation_id = ? ORDER BY id", id);
    run("INSERT INTO assistant_messages (conversation_id, role, body) VALUES (?, 'visitor', ?)", id, question);

    answering.set(id, Date.now() + ANSWERING_MS);
    const answer = async (emit: (event: TurnEvent) => void, signal?: AbortSignal): Promise<Answer> => {
      try {
        return await answerNow(emit, signal);
      } finally {
        answering.delete(id);
      }
    };
    const answerNow = async (emit: (event: TurnEvent) => void, signal?: AbortSignal): Promise<Answer> => {
      const started = Date.now();
      // The confirm buttons this turn showed: withdrawn if the turn then fails, so no button outlives an answer that never came.
      const shownPending: string[] = [];
      const fixed = assistantTexts(lang).fixed;
      const { model } = modelFor(config);
      const client = input.client ?? null;
      const limit = limitReached(client);
      // The app's own tools: a read runs for the signed-in visitor; a change only gets as far as the button.
      const json = (value: unknown) => JSON.stringify(value);
      const hook: VisitorTools | undefined = visitorTools.length
        ? {
            specs: visitorSpecs,
            open: visitorTools.filter((t) => t.kind === "open").map((t) => t.name),
            signedIn: visitor !== null,
            call: async (name, raw) => {
              const tool = visitorTools.find((t) => t.name === name)!;
              // For anyone: it is handed no visitor, signed in or not.
              if (tool.kind === "open") {
                try {
                  return json({ code: "OK", result: await tool.run(visitorToolInput(tool, raw), { lang, db }) });
                } catch (err) {
                  if (err instanceof VisitorToolError) return json({ code: "REFUSED", message: err.message });
                  console.error(`assistant: the tool ${name} failed:`, err instanceof Error ? err.message : err);
                  return json({ code: "ERROR", note: "The tool failed. Say that this could not be worked out right now and offer a way to reach the staff." });
                }
              }
              if (!visitor) {
                emit({ t: "signin", d: null });
                return json({ code: "SIGN_IN_REQUIRED", note: "A sign-in button is now shown under your answer. Tell the visitor to sign in with it; their question is then asked again by itself. Do not ask for their email yourself." });
              }
              const ctx = { visitor, lang, db };
              try {
                const args = visitorToolInput(tool, raw);
                if (tool.kind === "read") return json({ code: "OK", result: await tool.run(args, ctx) });
                const text = String(await tool.confirm(args, ctx)).slice(0, 500);
                const pending = randomToken(18);
                run("INSERT INTO assistant_pending (id, conversation_id, user_id, tool, input, text, lang) VALUES (?, ?, ?, ?, ?, ?, ?)", pending, id, visitor.id, tool.name, json(args), text, lang);
                shownPending.push(pending);
                emit({ t: "confirm", d: { id: pending, text } });
                return json({ code: "CONFIRMATION_SHOWN", note: "Nothing has been changed yet. The visitor now sees a button with what will be done. Tell them to press it to confirm. Do not say it is done." });
              } catch (err) {
                if (err instanceof VisitorToolError) return json({ code: "REFUSED", message: err.message });
                console.error(`assistant: the visitor tool ${name} failed:`, err instanceof Error ? err.message : err);
                return json({ code: "ERROR", note: "The tool failed. Say that this could not be checked right now and offer a way to reach the staff." });
              }
            },
          }
        : undefined;
      let result: Awaited<ReturnType<typeof runTurn>>;
      if (!model || limit) {
        // No error for the visitor: a fixed text and the ways to reach the staff.
        emit({ t: "replace", d: fixed.unavailable });
        emit({ t: "handoff", d: { text: "", email: config.handoff.email, phone: config.handoff.phone, url: config.handoff.url } });
        result = { text: fixed.unavailable, outcome: "fallback", reason: limit ?? "NO_KEY", sources: [], actions: [], searches: [], tools: [], usage: { input: 0, output: 0 }, firstMs: null };
      } else {
        const usage = { input: 0, output: 0 };
        try {
          result = await runTurn({ config, history, question, lang, model, search: (query) => store.search(version.id, query), visitorTools: hook, fixed, emit, signal, today: now().slice(0, 10), usage });
        } catch (err) {
          // The visitor left mid-answer: nothing to store, but what the model was asked for is still paid for.
          countUsage(usage, client);
          for (const pending of shownPending) run("DELETE FROM assistant_pending WHERE id = ?", pending);
          throw err;
        }
      }
      const cost = model && !limit ? countUsage(result.usage, client) : 0;
      if (result.outcome === "fallback") for (const pending of shownPending) run("DELETE FROM assistant_pending WHERE id = ?", pending);
      const messageId = Number(
        run(
          `INSERT INTO assistant_messages (conversation_id, role, body, outcome, reason, sources, actions, searches, tools, model, input_tokens, output_tokens, cost_micros, first_ms, total_ms)
           VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          id,
          result.text,
          result.outcome,
          result.reason,
          JSON.stringify(result.sources),
          JSON.stringify(result.actions),
          JSON.stringify(result.searches),
          JSON.stringify(result.tools),
          model?.name ?? null,
          result.usage.input,
          result.usage.output,
          cost,
          result.firstMs,
          Date.now() - started,
        ).lastInsertRowid,
      );
      run("UPDATE assistant_conversations SET last_at = ? WHERE id = ?", now(), id);
      // A preview's missing answers are the draft's business (its tests), not the owner's list.
      if (result.outcome === "unanswered" && !input.preview) run("INSERT INTO assistant_unanswered (message_id, question, lang) VALUES (?, ?, ?)", messageId, question, lang);
      return { conversation: id, lang, id: messageId, text: result.text, outcome: result.outcome, reason: result.reason, sources: result.sources, actions: result.actions };
    };
    return { conversation: id, lang, answer };
  };

  /** One question against a version in a conversation of its own, left out of the figures: the agents' try and the tests. */
  const ask = (version: Version, question: string, lang: Lang | null, signal?: AbortSignal): Promise<Answer> =>
    open({ conversation: null, question, lang, page: "", preview: true, version }).answer(() => {}, signal);

  // ---------- Contact requests and clicks ----------

  const contact = async (input: { conversation: unknown; name: unknown; email: unknown; message: unknown; page: unknown; lang: Lang | null }): Promise<number> => {
    const config = store.live().config;
    const lang = input.lang && config.languages.includes(input.lang) ? input.lang : config.languages[0]!;
    const said = assistantTexts(lang).errors;
    if (!config.handoff.form) throw new HTTPException(400, { message: said.noContact });
    const email = typeof input.email === "string" ? input.email.trim() : "";
    if (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HTTPException(400, { message: said.email });
    const message = typeof input.message === "string" ? input.message.trim() : "";
    if (message === "" || message.length > MAX_CONTACT_CHARS) throw new HTTPException(400, { message: said.message(MAX_CONTACT_CHARS) });
    const name = typeof input.name === "string" ? input.name.trim().slice(0, 100) : "";
    const page = typeof input.page === "string" && input.page.startsWith("/") ? input.page.slice(0, 300) : "";
    const conversation = typeof input.conversation === "string" && one("SELECT 1 FROM assistant_conversations WHERE id = ?", input.conversation) ? input.conversation : null;
    const id = Number(run("INSERT INTO assistant_contacts (conversation_id, name, email, message, page, lang) VALUES (?, ?, ?, ?, ?, ?)", conversation, name, email, message, page, lang).lastInsertRowid);
    if (config.handoff.email) {
      // To the business, in the instance's language; the visitor's words as written.
      const t = assistantTexts(app.site.lang).contactMail(app.site.name);
      const text = [t.intro, "", message, "", `${t.from}: ${name ? `${name} <${email}>` : email}`, ...(page ? [`${t.page}: ${page}`] : []), "", t.reply, "", t.open, `${app.config.baseUrl.replace(/\/+$/, "")}/admin/assistant/contacts`, ""].join("\n");
      await app
        .sendEmail({ to: config.handoff.email, subject: t.subject, text, replyTo: email })
        .then(() => run("UPDATE assistant_contacts SET mailed_at = ? WHERE id = ?", now(), id))
        .catch((err) => console.error("assistant: the contact notice could not be sent:", err instanceof Error ? err.message : err));
    }
    return id;
  };

  // ---------- A change the visitor confirms ----------

  /**
   * The visitor pressed the button under a change (or its cancel): the tool
   * runs now, once, for the visitor who was shown it. What they are told is
   * stored as an answer of the conversation.
   */
  const settlePending = async (input: { id: unknown; conversation: unknown; cancel: boolean; visitor: Visitor }): Promise<{ text: string; done: boolean }> => {
    const row = typeof input.id === "string" && typeof input.conversation === "string"
      ? (one("SELECT id, tool, input, lang, created_at, done_at FROM assistant_pending WHERE id = ? AND conversation_id = ? AND user_id = ?", input.id, input.conversation, input.visitor.id) as
          | { id: string; tool: string; input: string; lang: Lang; created_at: string; done_at: string | null }
          | undefined)
      : undefined;
    if (!row) throw new HTTPException(404, { message: assistantTexts(app.site.lang).pending.gone });
    const said = assistantTexts(row.lang).pending;
    const tool = visitorTools.find((t) => t.name === row.tool);
    const fresh = Date.now() - Date.parse(row.created_at) < PENDING_MINUTES * 60_000;
    // Spent before anything runs, so two presses cannot run it twice.
    const claimed = run("UPDATE assistant_pending SET done_at = ? WHERE id = ? AND done_at IS NULL", now(), row.id).changes > 0;
    if (!claimed || !fresh || !tool || tool.kind !== "change") throw new HTTPException(409, { message: said.gone });
    if (input.cancel) return { text: said.cancelled, done: false };
    let text: string;
    let code = "DONE";
    try {
      text = String((await tool.run(JSON.parse(row.input) as Record<string, unknown>, { visitor: input.visitor, lang: row.lang, db })).message).slice(0, 1000);
    } catch (err) {
      code = err instanceof VisitorToolError ? "REFUSED" : "ERROR";
      if (code === "ERROR") console.error(`assistant: the visitor tool ${row.tool} failed:`, err instanceof Error ? err.message : err);
      text = err instanceof VisitorToolError ? err.message : said.failed;
    }
    run("INSERT INTO assistant_messages (conversation_id, role, body, outcome, tools) VALUES (?, 'assistant', ?, 'answered', ?)", input.conversation as string, text, JSON.stringify([{ name: row.tool, code }]));
    run("UPDATE assistant_conversations SET last_at = ? WHERE id = ?", now(), input.conversation as string);
    return { text, done: code === "DONE" };
  };

  /** The visitor's word on an answer of their own conversation: good or bad. The last one stands. */
  const feedback = (conversation: unknown, message: unknown, value: unknown): boolean => {
    if (typeof conversation !== "string" || typeof message !== "number" || (value !== "good" && value !== "bad")) return false;
    return run("UPDATE assistant_messages SET feedback = ?, feedback_at = ? WHERE id = ? AND conversation_id = ? AND role = 'assistant'", value, now(), message, conversation).changes > 0;
  };

  const click = (conversation: unknown, action: unknown) => {
    if (typeof action !== "string" || !store.live().config.actions.some((a) => a.id === action)) return false;
    const known = typeof conversation === "string" && one("SELECT 1 FROM assistant_conversations WHERE id = ? AND preview = 0", conversation) ? conversation : null;
    run("INSERT INTO assistant_clicks (conversation_id, action) VALUES (?, ?)", known, action);
    return true;
  };

  const handleContact = (id: number): boolean => run("UPDATE assistant_contacts SET status = 'handled', handled_at = ? WHERE id = ? AND status = 'new'", now(), id).changes > 0;
  const resolveUnanswered = (id: number, note = ""): boolean => run("UPDATE assistant_unanswered SET resolved_at = ?, resolved_note = ? WHERE id = ? AND resolved_at IS NULL", now(), note.slice(0, 300), id).changes > 0;

  // ---------- Saved tests and the publish gate ----------

  type StoredTest = Omit<TestRow, "must_include" | "must_not_include"> & { must_include: string; must_not_include: string };
  const toTest = (r: StoredTest): TestRow => ({ ...r, must_include: JSON.parse(r.must_include) as string[], must_not_include: JSON.parse(r.must_not_include) as string[] });
  const tests = (): TestRow[] => all<StoredTest>("SELECT id, question, lang, expect, must_include, must_not_include, note FROM assistant_tests ORDER BY id").map(toTest);

  const putTest = (input: { id?: number; question: string; lang?: string; expect?: string; must_include?: string[]; must_not_include?: string[]; note?: string }): number => {
    const bad = (message: string): never => {
      throw new HTTPException(400, { message });
    };
    const question = input.question.trim();
    if (question === "" || question.length > MAX_QUESTION_CHARS) bad(`question must be 1-${MAX_QUESTION_CHARS} characters`);
    const lang = asLang(input.lang ?? store.live().config.languages[0]) ?? bad(`lang must be one of ${LANGS.join(", ")}`);
    const expect = input.expect ?? "answer";
    if (expect !== "answer" && expect !== "no_answer") bad("expect must be answer or no_answer");
    const list = (v: string[] | undefined, name: string) => {
      const items = (v ?? []).map((s) => s.trim()).filter((s) => s !== "");
      if (items.length > 10 || items.some((s) => s.length > 200)) bad(`${name} takes at most 10 texts of at most 200 characters`);
      return JSON.stringify(items);
    };
    const include = list(input.must_include, "must_include");
    const exclude = list(input.must_not_include, "must_not_include");
    if (expect === "answer" && include === "[]") bad("A test that expects an answer needs at least one fact in must_include");
    const note = (input.note ?? "").trim().slice(0, 300);
    if (input.id !== undefined) {
      if (run("UPDATE assistant_tests SET question = ?, lang = ?, expect = ?, must_include = ?, must_not_include = ?, note = ?, updated_at = ? WHERE id = ?", question, lang, expect, include, exclude, note, now(), input.id).changes === 0) throw new HTTPException(404, { message: "No such test" });
      return input.id;
    }
    if ((one("SELECT count(*) AS n FROM assistant_tests") as { n: number }).n >= MAX_TESTS) bad(`At most ${MAX_TESTS} tests`);
    return Number(run("INSERT INTO assistant_tests (question, lang, expect, must_include, must_not_include, note) VALUES (?, ?, ?, ?, ?, ?)", question, lang, expect, include, exclude, note).lastInsertRowid);
  };
  const deleteTest = (id: number): boolean => run("DELETE FROM assistant_tests WHERE id = ?", id).changes > 0;

  const judge = (test: TestRow, answer: Answer): TestResult => {
    const problems: string[] = [];
    const text = comparable(answer.text);
    if (answer.outcome === "fallback") problems.push(`no answer was made (${answer.reason ?? "fallback"})`);
    else if (test.expect === "answer" && answer.outcome !== "answered" && answer.outcome !== "handoff") problems.push(`expected an answer from the content, got ${answer.outcome}`);
    else if (test.expect === "no_answer" && answer.outcome === "answered") problems.push("expected the assistant to say it does not know, but it answered");
    for (const fact of test.must_include) if (!text.includes(comparable(fact))) problems.push(`missing: ${fact}`);
    for (const fact of test.must_not_include) if (text.includes(comparable(fact))) problems.push(`must not say: ${fact}`);
    return { test: test.id, question: test.question, ok: problems.length === 0, outcome: answer.outcome, answer: answer.text, problems };
  };

  /**
   * Runs the saved tests against a version: each question in a
   * conversation of its own, the answer checked for its required facts. A
   * run of every test is recorded (the publish gate reads it); a run of
   * some (`only`) is not.
   */
  const runTests = async (version: Version, only?: readonly number[], signal?: AbortSignal) => {
    const chosen = tests().filter((t) => !only || only.includes(t.id));
    const started = now();
    const results: TestResult[] = new Array(chosen.length);
    let next = 0;
    const worker = async () => {
      while (next < chosen.length && !signal?.aborted) {
        const i = next++;
        const test = chosen[i]!;
        results[i] = judge(test, await ask(version, test.question, test.lang, signal));
      }
    };
    await Promise.all(Array.from({ length: Math.min(TEST_CONCURRENCY, chosen.length) }, worker));
    const passed = results.filter((r) => r.ok).length;
    const failed = results.length - passed;
    const recorded = !only && !signal?.aborted;
    if (recorded) {
      run("INSERT INTO assistant_test_runs (version_id, started_at, ended_at, passed, failed, results) VALUES (?, ?, ?, ?, ?, ?)", version.id, started, now(), passed, failed, JSON.stringify(results));
      run("DELETE FROM assistant_test_runs WHERE version_id = ? AND id NOT IN (SELECT id FROM assistant_test_runs WHERE version_id = ? ORDER BY id DESC LIMIT 20)", version.id, version.id);
    }
    return { version: version.id, tests: results.length, passed, failed, recorded, results };
  };

  const lastRun = (versionId: number) => one("SELECT id, started_at, ended_at, passed, failed FROM assistant_test_runs WHERE version_id = ? ORDER BY id DESC LIMIT 1", versionId) as { id: number; started_at: string; ended_at: string; passed: number; failed: number } | undefined;

  /** Why the draft cannot be published now, or null. With saved tests: a full run since the draft's last change, with no failure. */
  const publishBlocked = (draft: Version): string | null => {
    const count = (one("SELECT count(*) AS n FROM assistant_tests") as { n: number }).n;
    if (count === 0) return null;
    const last = lastRun(draft.id);
    if (!last || last.started_at < draft.changed_at) return "The draft changed since its tests last ran (or they never ran). Run the tests on the draft first.";
    // A test added or changed after the run was not in it.
    if (one("SELECT 1 AS x FROM assistant_tests WHERE updated_at > ? LIMIT 1", last.started_at)) return "A test was added or changed since the tests last ran. Run the tests on the draft again.";
    if (last.failed > 0) return `${last.failed} of ${last.passed + last.failed} tests failed on the draft. Fix the content or the tests and run them again.`;
    return null;
  };

  const publish = (by: string): Version => {
    const blocked = publishBlocked(store.requireDraft());
    if (blocked) throw new HTTPException(409, { message: blocked });
    return store.publish(by);
  };

  // ---------- Figures ----------

  // ---------- Reading the answers: what went wrong, and why ----------

  const ANSWERS = "SELECT count(*) AS n FROM assistant_messages m JOIN assistant_conversations c ON c.id = m.conversation_id WHERE m.role = 'assistant' AND c.preview = 0";
  const ANSWER_FILTERS = {
    unreviewed: "m.review IS NULL",
    poor: "m.review = 'poor'",
    bad_feedback: "m.feedback = 'bad'",
    all: "1",
  } as const;
  type AnswerFilter = keyof typeof ANSWER_FILTERS;

  /**
   * Visitors' answers with their questions, newest first: what was asked,
   * what was answered, what the answer searched for and found, what the
   * visitor said of it, and what a reader found.
   */
  const answers = (options: { show?: AnswerFilter; outcome?: Outcome; before?: number; limit?: number } = {}) => {
    const limit = options.limit ?? 25;
    const rows = all<{ id: number; sources: string; searches: string; tools: string }>(
      `SELECT m.id, m.conversation_id AS conversation, c.page, c.lang, m.created_at,
              (SELECT q.body FROM assistant_messages q WHERE q.conversation_id = m.conversation_id AND q.role = 'visitor' AND q.id < m.id ORDER BY q.id DESC LIMIT 1) AS question,
              m.body AS answer, m.outcome, m.reason, m.sources, m.searches, m.tools, m.feedback, m.review, m.review_note, m.reviewed_at, m.reviewed_by
         FROM assistant_messages m JOIN assistant_conversations c ON c.id = m.conversation_id
        WHERE m.role = 'assistant' AND c.preview = 0 AND ${ANSWER_FILTERS[options.show ?? "unreviewed"]}
          AND (? IS NULL OR m.outcome = ?) AND (? IS NULL OR m.id < ?)
        ORDER BY m.id DESC LIMIT ?`,
      options.outcome ?? null,
      options.outcome ?? null,
      options.before ?? null,
      options.before ?? null,
      limit + 1,
    );
    return { answers: rows.slice(0, limit).map((r) => ({ ...r, sources: JSON.parse(r.sources) as unknown, searches: JSON.parse(r.searches) as unknown, tools: JSON.parse(r.tools) as unknown })), more: rows.length > limit };
  };

  /** Records what a reader found in answers: ok, or poor with what was wrong. Answers how many were marked. */
  const reviewAnswers = (ids: readonly number[], verdict: "ok" | "poor", note: string, by: string): number => {
    let marked = 0;
    for (const id of new Set(ids)) marked += Number(run("UPDATE assistant_messages SET review = ?, review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ? AND role = 'assistant'", verdict, note || null, now(), by, id).changes);
    return marked;
  };

  const stats = (days = 30) => {
    const since = daysAgo(days);
    const n = (sql: string, ...args: (string | number)[]) => (one(sql, ...args) as { n: number }).n;
    const outcomes = Object.fromEntries(
      all<{ outcome: string; n: number }>(
        "SELECT m.outcome, count(*) AS n FROM assistant_messages m JOIN assistant_conversations c ON c.id = m.conversation_id WHERE m.role = 'assistant' AND c.preview = 0 AND m.created_at >= ? GROUP BY m.outcome",
        since,
      ).map((r) => [r.outcome, r.n]),
    ) as Partial<Record<Outcome, number>>;
    const speeds = all<{ first_ms: number }>(
      "SELECT m.first_ms FROM assistant_messages m JOIN assistant_conversations c ON c.id = m.conversation_id WHERE m.role = 'assistant' AND c.preview = 0 AND m.first_ms IS NOT NULL AND m.created_at >= ? ORDER BY m.first_ms LIMIT 20000",
      since,
    );
    const used = monthUsage();
    const { limits } = store.live().config;
    return {
      days,
      conversations: n("SELECT count(*) AS n FROM assistant_conversations WHERE preview = 0 AND created_at >= ?", since),
      answers: Object.values(outcomes).reduce((a, b) => a + (b ?? 0), 0),
      outcomes,
      unanswered_open: n("SELECT count(*) AS n FROM assistant_unanswered WHERE resolved_at IS NULL"),
      contacts: n("SELECT count(*) AS n FROM assistant_contacts WHERE created_at >= ?", since),
      contacts_new: n("SELECT count(*) AS n FROM assistant_contacts WHERE status = 'new'"),
      clicks: all<{ action: string; n: number }>("SELECT action, count(*) AS n FROM assistant_clicks WHERE created_at >= ? GROUP BY action ORDER BY n DESC", since),
      first_text_ms_median: speeds.length ? speeds[Math.floor(speeds.length / 2)]!.first_ms : null,
      feedback: { good: n(`${ANSWERS} AND m.feedback = 'good' AND m.created_at >= ?`, since), bad: n(`${ANSWERS} AND m.feedback = 'bad' AND m.created_at >= ?`, since) },
      review: {
        // Not bound to the period: what is waiting is waiting.
        unreviewed: n(`${ANSWERS} AND m.review IS NULL`),
        ok: n(`${ANSWERS} AND m.review = 'ok' AND m.created_at >= ?`, since),
        poor: n(`${ANSWERS} AND m.review = 'poor' AND m.created_at >= ?`, since),
      },
      month: {
        month: month(),
        answers: used.answers,
        input_tokens: used.input_tokens,
        output_tokens: used.output_tokens,
        cost: Math.round(used.cost_micros / 10_000) / 100,
        answers_limit: limits.monthlyAnswers,
        budget: limits.monthlyBudget,
        limit_reached: limitReached(),
      },
    };
  };

  // ---------- Cleanup and the weekly mail ----------

  /** Deletes what has passed its time: conversations and handled contact requests after the retention period, previews after a day, old clicks. */
  const cleanup = () => {
    const { retentionDays } = store.live().config;
    const conversations = run("DELETE FROM assistant_conversations WHERE (preview = 0 AND last_at < ?) OR (preview = 1 AND last_at < ?)", daysAgo(retentionDays), daysAgo(1)).changes;
    const contacts = run("DELETE FROM assistant_contacts WHERE status = 'handled' AND created_at < ?", daysAgo(retentionDays)).changes;
    run("DELETE FROM assistant_clicks WHERE created_at < ?", daysAgo(400));
    run("DELETE FROM assistant_pending WHERE created_at < ?", daysAgo(1));
    run("DELETE FROM assistant_spend WHERE day < ?", dayOf(new Date(Date.now() - 7 * 86_400_000)));
    return { conversations: Number(conversations), contacts: Number(contacts) };
  };

  /** The week's unanswered questions, failed pages and waiting contact requests, mailed to the holders of `role`. */
  const sendReport = async (role: string): Promise<number> => {
    const questions = all<{ question: string }>("SELECT question FROM assistant_unanswered WHERE resolved_at IS NULL AND created_at >= ? ORDER BY id DESC LIMIT 30", daysAgo(7));
    const failed = store.pages().filter((p) => p.status === "failed");
    const waiting = (one("SELECT count(*) AS n FROM assistant_contacts WHERE status = 'new'") as { n: number }).n;
    if (questions.length + failed.length + waiting === 0) return 0;
    const holders = app.roles.holders(role);
    for (const holder of holders) {
      const t = assistantTexts(app.userLang(holder.email)).report(app.site.name, questions.length);
      const lines = [
        ...(questions.length ? [t.intro, "", ...questions.map((q) => `- ${q.question.replace(/\s+/g, " ").slice(0, 200)}`)] : [t.none]),
        ...(failed.length ? ["", t.failed, "", ...failed.map((p) => `- ${p.url} (${p.error})`)] : []),
        ...(waiting ? ["", t.contacts(waiting)] : []),
        "",
        t.open,
        `${app.config.baseUrl.replace(/\/+$/, "")}/admin/assistant`,
        "",
      ];
      await app.sendEmail({ to: holder.email, subject: t.subject, text: lines.join("\n") });
    }
    return holders.length;
  };

  const greeting = (config: AssistantConfig, lang: Lang) => pick(config.greeting, lang);

  return { store, crawler, modelFor, monthUsage, limitReached, visitorTools, open, ask, contact, settlePending, click, feedback, answers, reviewAnswers, handleContact, resolveUnanswered, tests, putTest, deleteTest, runTests, lastRun, publishBlocked, publish, stats, cleanup, sendReport, greeting };
}
